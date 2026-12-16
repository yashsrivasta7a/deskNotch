/**
 * Feature: the weather where you are, and your next calendar event, for the
 * closed bar and the Time card.
 *
 * - Weather: Open-Meteo (free, no key). The city typed in settings is looked
 *   up once, then the current temperature is fetched every 30 minutes.
 * - Next event: a calendar's private iCal (.ics) address, pasted in settings
 *   (Google Calendar and Outlook both offer one), read every 15 minutes.
 *   Repeating events are expanded for the days around now (see ics.ts).
 *
 * Nothing is fetched unless switched on. Each request goes straight from this
 * PC to Open-Meteo or to the calendar's own server.
 */
import { BrowserWindow, ipcMain, net } from 'electron'
import { parseIcs, type NextEvent } from './ics'

export interface Weather {
  /** The place as Open-Meteo names it: "Cairo, Egypt". */
  place: string
  temperature: number
  unit: 'C' | 'F'
  /** WMO weather code, for the icon. */
  code: number
  isDay: boolean
}

export type { NextEvent }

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
let calendarText = ''
let expandedAt = 0
/** Each fetch's number: an answer is used only if it is the newest and its feature is still on. */
let weatherAsk = 0
let calendarAsk = 0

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
  const ask = ++weatherAsk
  const city = config.city.trim()
  if (!config.weatherOn || !city) return set({ weather: null, weatherError: null })
  // A slower earlier answer, or one that comes back after the switch-off, is dropped.
  const current = () => ask === weatherAsk && config.weatherOn
  try {
    if (!place || place.query !== city) {
      const found = await getJson(`https://geocoding-api.open-meteo.com/v1/search?count=1&format=json&name=${encodeURIComponent(city)}`)
      if (!current()) return
      const hit = found?.results?.[0]
      if (!hit) return set({ weather: null, weatherError: `Could not find "${city}"` })
      place = { query: city, lat: hit.latitude, lon: hit.longitude, name: [hit.name, hit.country].filter(Boolean).join(', ') }
    }
    const unit = config.unit
    const data = await getJson(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&current=temperature_2m,weather_code,is_day${unit === 'F' ? '&temperature_unit=fahrenheit' : ''}`,
    )
    if (!current()) return
    const now = data?.current
    if (!now) throw new Error('no reading')
    set({
      weather: { place: place.name, temperature: Math.round(now.temperature_2m), unit, code: Number(now.weather_code) || 0, isDay: now.is_day !== 0 },
      weatherError: null,
    })
  } catch (error) {
    // Offline for a moment: keep the last reading rather than blanking it.
    if (current()) set({ weatherError: (error as Error).message })
  }
}

/** The event under way or the next one today or tomorrow (all-day ones only if nothing timed is on). */
const pickNext = () => {
  const now = Date.now()
  // Repeating events are expanded for the days around now; once an hour the window moves on.
  if (calendarText && now - expandedAt > 3600_000) {
    events = parseIcs(calendarText, now - 2 * 86400_000, now + 3 * 86400_000)
    expandedAt = now
  }
  const horizon = now + 36 * 3600_000
  const timed = events.find((e) => !e.allDay && (e.end ?? e.start + 3600_000) > now && e.start < horizon)
  const allDay = events.find((e) => e.allDay && e.start <= now && (e.end ?? e.start + 86400_000) > now)
  const next = timed ?? allDay ?? null
  if (JSON.stringify(next) !== JSON.stringify(state.next)) set({ next })
}

const refreshCalendar = async () => {
  const ask = ++calendarAsk
  let url = config.calendarUrl.trim()
  if (!config.calendarOn || !url) {
    events = []
    calendarText = ''
    expandedAt = 0
    return set({ next: null, calendarError: null })
  }
  // Calendar apps hand out webcal:// links; they are https underneath.
  url = url.replace(/^webcals?:\/\//i, 'https://')
  if (!/^https:\/\//i.test(url)) return set({ next: null, calendarError: 'Use the https:// iCal address' })
  try {
    const response = await net.fetch(url)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const text = await response.text()
    if (ask !== calendarAsk || !config.calendarOn) return
    calendarText = text
    expandedAt = 0
    set({ calendarError: null })
    pickNext()
  } catch (error) {
    if (ask === calendarAsk && config.calendarOn) set({ calendarError: (error as Error).message })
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
