/**
 * Feature: the weather where you are, and your next calendar event, for the
 * closed bar and the Time card.
 *
 * - Weather: Open-Meteo (free, no key). The city typed in settings is looked
 *   up once, then the current temperature is fetched every 30 minutes.
 * - Next event: a calendar's private iCal (.ics) address, pasted in settings
 *   (Google Calendar and Outlook both offer one), read every 15 minutes.
 *   Single events only: repeating events (RRULE) are not expanded.
 *
 * Nothing is fetched unless switched on. Each request goes straight from this
 * PC to Open-Meteo or to the calendar's own server.
 */
import { BrowserWindow, ipcMain, net } from 'electron'

export interface Weather {
  /** The place as Open-Meteo names it: "Cairo, Egypt". */
  place: string
  temperature: number
  unit: 'C' | 'F'
  /** WMO weather code, for the icon. */
  code: number
  isDay: boolean
}

export interface NextEvent {
  title: string
  /** ms since the epoch. */
  start: number
  end: number | null
  allDay: boolean
}

export interface FeedsState {
  weather: Weather | null
  weatherError: string | null
  next: NextEvent | null
  calendarError: string | null
}

let state: FeedsState = { weather: null, weatherError: null, next: null, calendarError: null }
let weatherTimer: ReturnType<typeof setInterval> | undefined
let calendarTimer: ReturnType<typeof setInterval> | undefined
let place: { query: string; lat: number; lon: number; name: string } | null = null
let config = { weatherOn: false, city: '', unit: 'C' as 'C' | 'F', calendarOn: false, calendarUrl: '' }
let events: NextEvent[] = []

const broadcast = () => {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send('feeds:state', state)
}
const set = (patch: Partial<FeedsState>) => {
  state = { ...state, ...patch }
  broadcast()
}

const getJson = async (url: string) => {
  const response = await net.fetch(url, { headers: { Accept: 'application/json' } })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

const refreshWeather = async () => {
  const city = config.city.trim()
  if (!config.weatherOn || !city) return set({ weather: null, weatherError: null })
  try {
    if (!place || place.query !== city) {
      const found = await getJson(`https://geocoding-api.open-meteo.com/v1/search?count=1&format=json&name=${encodeURIComponent(city)}`)
      const hit = found?.results?.[0]
      if (!hit) return set({ weather: null, weatherError: `Could not find "${city}"` })
      place = { query: city, lat: hit.latitude, lon: hit.longitude, name: [hit.name, hit.country].filter(Boolean).join(', ') }
    }
    const unit = config.unit
    const data = await getJson(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&current=temperature_2m,weather_code,is_day${unit === 'F' ? '&temperature_unit=fahrenheit' : ''}`,
    )
    const current = data?.current
    if (!current) throw new Error('no reading')
    set({
      weather: { place: place.name, temperature: Math.round(current.temperature_2m), unit, code: Number(current.weather_code) || 0, isDay: current.is_day !== 0 },
      weatherError: null,
    })
  } catch (error) {
    // Offline for a moment: keep the last reading rather than blanking it.
    set({ weatherError: (error as Error).message })
  }
}

/* ---------- iCal ---------- */

/** Joins folded lines (a line starting with a space continues the one before). */
const unfold = (text: string) => text.replace(/\r?\n[ \t]/g, '')

const unescape = (value: string) => value.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1')

/** The offset of a time zone at a moment, in minutes, by the system's own zone data. */
const zoneOffset = (zone: string, at: number) => {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(at))
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
    return Math.round((asUtc - at) / 60000)
  } catch {
    return null
  }
}

/** DTSTART's value and parameters → a moment. Floating times are local. */
const parseDate = (params: string, value: string): { at: number; allDay: boolean } | null => {
  const date = value.match(/^(\d{4})(\d{2})(\d{2})$/)
  if (date || /VALUE=DATE(?!-)/i.test(params)) {
    const d = date ?? value.match(/^(\d{4})(\d{2})(\d{2})/)
    if (!d) return null
    return { at: new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3])).getTime(), allDay: true }
  }
  const t = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/)
  if (!t) return null
  const [y, mo, d, h, mi, s] = t.slice(1, 7).map(Number)
  if (t[7]) return { at: Date.UTC(y, mo - 1, d, h, mi, s), allDay: false }
  const zone = params.match(/TZID=([^;:]+)/i)?.[1]?.replace(/^"|"$/g, '')
  if (zone) {
    const guess = Date.UTC(y, mo - 1, d, h, mi, s)
    const offset = zoneOffset(zone, guess)
    if (offset !== null) return { at: guess - offset * 60000, allDay: false }
  }
  return { at: new Date(y, mo - 1, d, h, mi, s).getTime(), allDay: false }
}

export const parseIcs = (text: string): NextEvent[] => {
  const out: NextEvent[] = []
  for (const block of unfold(text).split(/BEGIN:VEVENT/).slice(1)) {
    const body = block.split(/END:VEVENT/)[0]
    let title = ''
    let start: { at: number; allDay: boolean } | null = null
    let end: { at: number; allDay: boolean } | null = null
    let cancelled = false
    let repeats = false
    for (const line of body.split(/\r?\n/)) {
      const colon = line.indexOf(':')
      if (colon < 0) continue
      const head = line.slice(0, colon)
      const value = line.slice(colon + 1).trim()
      const [name, ...rest] = head.split(';')
      const params = rest.join(';')
      switch (name.toUpperCase()) {
        case 'SUMMARY':
          title = unescape(value)
          break
        case 'DTSTART':
          start = parseDate(params, value)
          break
        case 'DTEND':
          end = parseDate(params, value)
          break
        case 'STATUS':
          cancelled = value.toUpperCase() === 'CANCELLED'
          break
        case 'RRULE':
          repeats = true
          break
      }
    }
    // A repeating event's first date is long past; without expanding it, it would never show.
    if (!start || cancelled || repeats) continue
    out.push({ title: title || 'Event', start: start.at, end: end?.at ?? null, allDay: start.allDay })
  }
  return out.sort((a, b) => a.start - b.start)
}

/** The event under way or the next one today or tomorrow (all-day ones only if nothing timed is on). */
const pickNext = () => {
  const now = Date.now()
  const horizon = now + 36 * 3600_000
  const timed = events.find((e) => !e.allDay && (e.end ?? e.start + 3600_000) > now && e.start < horizon)
  const allDay = events.find((e) => e.allDay && e.start <= now && (e.end ?? e.start + 86400_000) > now)
  const next = timed ?? allDay ?? null
  if (JSON.stringify(next) !== JSON.stringify(state.next)) set({ next })
}

const refreshCalendar = async () => {
  let url = config.calendarUrl.trim()
  if (!config.calendarOn || !url) {
    events = []
    return set({ next: null, calendarError: null })
  }
  // Calendar apps hand out webcal:// links; they are https underneath.
  url = url.replace(/^webcals?:\/\//i, 'https://')
  if (!/^https:\/\//i.test(url)) return set({ next: null, calendarError: 'Use the https:// iCal address' })
  try {
    const response = await net.fetch(url)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    events = parseIcs(await response.text())
    set({ calendarError: null })
    pickNext()
  } catch (error) {
    set({ calendarError: (error as Error).message })
  }
}

let picker: ReturnType<typeof setInterval> | undefined

export function applyFeeds(settings: Record<string, unknown>) {
  const next = {
    weatherOn: settings.weatherOn === true,
    city: typeof settings.weatherCity === 'string' ? settings.weatherCity : '',
    unit: (settings.weatherUnit === 'F' ? 'F' : 'C') as 'C' | 'F',
    calendarOn: settings.calendarOn === true,
    calendarUrl: typeof settings.calendarUrl === 'string' ? settings.calendarUrl : '',
  }
  const weatherChanged = next.weatherOn !== config.weatherOn || next.city !== config.city || next.unit !== config.unit
  const calendarChanged = next.calendarOn !== config.calendarOn || next.calendarUrl !== config.calendarUrl
  config = next

  if (weatherChanged) {
    clearInterval(weatherTimer)
    void refreshWeather()
    if (config.weatherOn) weatherTimer = setInterval(() => void refreshWeather(), 30 * 60_000)
  }
  if (calendarChanged) {
    clearInterval(calendarTimer)
    clearInterval(picker)
    void refreshCalendar()
    if (config.calendarOn) {
      calendarTimer = setInterval(() => void refreshCalendar(), 15 * 60_000)
      // The next event moves on as time passes, between fetches.
      picker = setInterval(pickNext, 60_000)
    }
  }
}

export function registerFeedsIpc() {
  ipcMain.handle('feeds:get', () => state)
  ipcMain.handle('feeds:refresh', () => {
    void refreshWeather()
    void refreshCalendar()
  })
}

export function stopFeeds() {
  clearInterval(weatherTimer)
  clearInterval(calendarTimer)
  clearInterval(picker)
}
