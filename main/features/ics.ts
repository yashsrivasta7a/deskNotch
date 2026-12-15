/**
 * Reads a calendar's iCal (.ics) text into the events of a time window,
 * repeating events included. No Electron here, so it can be tested on its own.
 *
 * Repeats cover what calendar apps write for everyday meetings: DAILY,
 * WEEKLY (BYDAY), MONTHLY (BYMONTHDAY, or BYDAY like 1MO or -1FR) and YEARLY,
 * with INTERVAL, COUNT, UNTIL, EXDATE, and a moved or cancelled single
 * occurrence (RECURRENCE-ID). Rarer parts (BYSETPOS, BYWEEKNO, BYHOUR…) are
 * ignored, which can show such an event on more days than it really has.
 */

export interface NextEvent {
  title: string
  /** ms since the epoch. */
  start: number
  end: number | null
  allDay: boolean
}

/** Windows time zone names, which Outlook writes in TZID, to the IANA names Intl knows. */
const WINDOWS_ZONES: Record<string, string> = {
  'Dateline Standard Time': 'Etc/GMT+12',
  'Hawaiian Standard Time': 'Pacific/Honolulu',
  'Alaskan Standard Time': 'America/Anchorage',
  'Pacific Standard Time': 'America/Los_Angeles',
  'US Mountain Standard Time': 'America/Phoenix',
  'Mountain Standard Time': 'America/Denver',
  'Central Standard Time': 'America/Chicago',
  'Central America Standard Time': 'America/Guatemala',
  'Canada Central Standard Time': 'America/Regina',
  'Central Standard Time (Mexico)': 'America/Mexico_City',
  'Eastern Standard Time': 'America/New_York',
  'US Eastern Standard Time': 'America/Indiana/Indianapolis',
  'SA Pacific Standard Time': 'America/Bogota',
  'Atlantic Standard Time': 'America/Halifax',
  'SA Western Standard Time': 'America/La_Paz',
  'Newfoundland Standard Time': 'America/St_Johns',
  'E. South America Standard Time': 'America/Sao_Paulo',
  'Argentina Standard Time': 'America/Buenos_Aires',
  'UTC': 'Etc/UTC',
  'Coordinated Universal Time': 'Etc/UTC',
  'GMT Standard Time': 'Europe/London',
  'Greenwich Standard Time': 'Atlantic/Reykjavik',
  'W. Europe Standard Time': 'Europe/Berlin',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Romance Standard Time': 'Europe/Paris',
  'Central European Standard Time': 'Europe/Warsaw',
  'W. Central Africa Standard Time': 'Africa/Lagos',
  'GTB Standard Time': 'Europe/Bucharest',
  'E. Europe Standard Time': 'Europe/Chisinau',
  'FLE Standard Time': 'Europe/Kiev',
  'Egypt Standard Time': 'Africa/Cairo',
  'Israel Standard Time': 'Asia/Jerusalem',
  'Jordan Standard Time': 'Asia/Amman',
  'Middle East Standard Time': 'Asia/Beirut',
  'Syria Standard Time': 'Asia/Damascus',
  'South Africa Standard Time': 'Africa/Johannesburg',
  'Libya Standard Time': 'Africa/Tripoli',
  'Turkey Standard Time': 'Europe/Istanbul',
  'Arab Standard Time': 'Asia/Riyadh',
  'Arabic Standard Time': 'Asia/Baghdad',
  'E. Africa Standard Time': 'Africa/Nairobi',
  'Russian Standard Time': 'Europe/Moscow',
  'Iran Standard Time': 'Asia/Tehran',
  'Arabian Standard Time': 'Asia/Dubai',
  'Afghanistan Standard Time': 'Asia/Kabul',
  'Pakistan Standard Time': 'Asia/Karachi',
  'India Standard Time': 'Asia/Kolkata',
  'Nepal Standard Time': 'Asia/Kathmandu',
  'Bangladesh Standard Time': 'Asia/Dhaka',
  'SE Asia Standard Time': 'Asia/Bangkok',
  'China Standard Time': 'Asia/Shanghai',
  'Singapore Standard Time': 'Asia/Singapore',
  'Taipei Standard Time': 'Asia/Taipei',
  'W. Australia Standard Time': 'Australia/Perth',
  'Tokyo Standard Time': 'Asia/Tokyo',
  'Korea Standard Time': 'Asia/Seoul',
  'AUS Central Standard Time': 'Australia/Darwin',
  'Cen. Australia Standard Time': 'Australia/Adelaide',
  'AUS Eastern Standard Time': 'Australia/Sydney',
  'E. Australia Standard Time': 'Australia/Brisbane',
  'New Zealand Standard Time': 'Pacific/Auckland',
}

/** The offset of a time zone at a moment, in minutes, by the system's own zone data. */
const zoneOffset = (zone: string, at: number) => {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: WINDOWS_ZONES[zone] ?? zone,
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

/** A time as written: the wall-clock fields, and what they are relative to. */
interface Stamp {
  /** The wall-clock time with its fields read as if UTC, for calendar arithmetic. */
  wall: number
  kind: 'utc' | 'zone' | 'local' | 'date'
  zone?: string
}

/** The moment a written time means. */
const moment = (s: Stamp): number => {
  if (s.kind === 'utc') return s.wall
  const d = new Date(s.wall)
  if (s.kind === 'zone' && s.zone) {
    // Twice, so a time just past a clock change settles on the right offset.
    let offset = zoneOffset(s.zone, s.wall)
    if (offset !== null) {
      const again = zoneOffset(s.zone, s.wall - offset * 60000)
      if (again !== null) offset = again
      return s.wall - offset * 60000
    }
  }
  return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()).getTime()
}

const parseStamp = (params: string, value: string): Stamp | null => {
  const date = value.match(/^(\d{4})(\d{2})(\d{2})$/)
  if (date || /VALUE=DATE(?!-)/i.test(params)) {
    const d = date ?? value.match(/^(\d{4})(\d{2})(\d{2})/)
    if (!d) return null
    return { wall: Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3])), kind: 'date' }
  }
  const t = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/)
  if (!t) return null
  const [y, mo, d, h, mi, s] = t.slice(1, 7).map(Number)
  const wall = Date.UTC(y, mo - 1, d, h, mi, s)
  if (t[7]) return { wall, kind: 'utc' }
  const zone = params.match(/TZID=([^;:]+)/i)?.[1]?.replace(/^"|"$/g, '')
  return zone ? { wall, kind: 'zone', zone } : { wall, kind: 'local' }
}

/** A moment for a stamp; dates are midnight here. */
const at = (s: Stamp) => (s.kind === 'date' ? moment({ ...s, kind: 'local' }) : moment(s))

const unfold = (text: string) => text.replace(/\r?\n[ \t]/g, '')
const unescape = (value: string) => value.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1')

const DAY = 86_400_000
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
/** Days walked at most for one repeating event: about 30 years of a daily one. */
const MAX_DAYS = 11_000

interface Rule {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'
  interval: number
  count: number | null
  until: number | null
  byDay: { n: number; day: number }[]
  byMonthDay: number[]
  byMonth: number[]
}

const parseRule = (value: string): Rule | null => {
  const parts = Object.fromEntries(value.split(';').map((p) => p.split('=') as [string, string]).map(([k, v]) => [k.toUpperCase(), v ?? '']))
  const freq = parts.FREQ?.toUpperCase()
  if (freq !== 'DAILY' && freq !== 'WEEKLY' && freq !== 'MONTHLY' && freq !== 'YEARLY') return null
  const until = parts.UNTIL ? parseStamp('', parts.UNTIL) : null
  const list = (v?: string) => (v ? v.split(',').map(Number).filter((n) => Number.isInteger(n) && n !== 0) : [])
  return {
    freq,
    interval: Math.max(1, Number(parts.INTERVAL) || 1),
    count: parts.COUNT ? Math.max(0, Number(parts.COUNT) || 0) : null,
    until: until ? at(until) : null,
    byDay: (parts.BYDAY ? parts.BYDAY.split(',') : [])
      .map((d) => d.trim().toUpperCase().match(/^([+-]?\d+)?([A-Z]{2})$/))
      .filter((m): m is RegExpMatchArray => Boolean(m) && WEEKDAYS.includes(m![2]))
      .map((m) => ({ n: Number(m[1] ?? 0), day: WEEKDAYS.indexOf(m[2]) })),
    byMonthDay: list(parts.BYMONTHDAY),
    byMonth: list(parts.BYMONTH),
  }
}

/** Whether a calendar day (UTC midnight of its wall date) is one the rule lands on. */
const lands = (rule: Rule, first: Date, day: Date) => {
  const weekday = day.getUTCDay()
  const months = (day.getUTCFullYear() - first.getUTCFullYear()) * 12 + day.getUTCMonth() - first.getUTCMonth()
  if (rule.byMonth.length && !rule.byMonth.includes(day.getUTCMonth() + 1)) return false
  switch (rule.freq) {
    case 'DAILY': {
      const days = Math.round((day.getTime() - first.getTime()) / DAY)
      return days % rule.interval === 0 && (!rule.byDay.length || rule.byDay.some((d) => d.day === weekday))
    }
    case 'WEEKLY': {
      // Weeks counted from the Monday of the first one (WKST=MO, the default).
      const monday = (d: Date) => d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY
      const weeks = Math.round((monday(day) - monday(first)) / (7 * DAY))
      const days = rule.byDay.length ? rule.byDay.map((d) => d.day) : [first.getUTCDay()]
      return weeks % rule.interval === 0 && days.includes(weekday)
    }
    case 'MONTHLY':
    case 'YEARLY': {
      if (rule.freq === 'MONTHLY' ? months % rule.interval !== 0 : (day.getUTCFullYear() - first.getUTCFullYear()) % rule.interval !== 0) return false
      if (rule.freq === 'YEARLY' && !rule.byMonth.length && day.getUTCMonth() !== first.getUTCMonth()) return false
      const date = day.getUTCDate()
      const length = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)).getUTCDate()
      if (rule.byMonthDay.length) return rule.byMonthDay.some((n) => (n > 0 ? n : length + n + 1) === date)
      if (rule.byDay.length)
        return rule.byDay.some((d) => {
          if (d.day !== weekday) return false
          if (!d.n) return true
          const nth = d.n > 0 ? Math.ceil(date / 7) : -Math.ceil((length - date + 1) / 7)
          return nth === d.n
        })
      return date === first.getUTCDate()
    }
  }
}

interface Raw {
  uid: string
  title: string
  start: Stamp
  end: Stamp | null
  rule: Rule | null
  exdates: Set<number>
  recurrenceId: number | null
  cancelled: boolean
}

/**
 * The events between `from` and `to` (ms), sorted by start: single events,
 * and each occurrence of a repeating one.
 */
export const parseIcs = (text: string, from: number, to: number): NextEvent[] => {
  const raws: Raw[] = []
  for (const block of unfold(text).split(/BEGIN:VEVENT/).slice(1)) {
    const body = block.split(/END:VEVENT/)[0]
    const raw: Partial<Raw> & { exdates: Set<number> } = { uid: '', title: '', end: null, rule: null, exdates: new Set(), recurrenceId: null, cancelled: false }
    for (const line of body.split(/\r?\n/)) {
      const colon = line.indexOf(':')
      if (colon < 0) continue
      const [name, ...rest] = line.slice(0, colon).split(';')
      const params = rest.join(';')
      const value = line.slice(colon + 1).trim()
      switch (name.toUpperCase()) {
        case 'UID':
          raw.uid = value
          break
        case 'SUMMARY':
          raw.title = unescape(value)
          break
        case 'DTSTART':
          raw.start = parseStamp(params, value) ?? undefined
          break
        case 'DTEND':
          raw.end = parseStamp(params, value)
          break
        case 'STATUS':
          raw.cancelled = value.toUpperCase() === 'CANCELLED'
          break
        case 'RRULE':
          raw.rule = parseRule(value)
          break
        case 'EXDATE':
          for (const v of value.split(',')) {
            const s = parseStamp(params, v.trim())
            if (s) raw.exdates.add(at(s))
          }
          break
        case 'RECURRENCE-ID': {
          const s = parseStamp(params, value)
          if (s) raw.recurrenceId = at(s)
          break
        }
      }
    }
    if (raw.start) raws.push(raw as Raw)
  }

  // A moved or cancelled occurrence replaces the one its series would make.
  const replaced = new Set(raws.filter((r) => r.recurrenceId !== null).map((r) => `${r.uid}@${r.recurrenceId}`))

  const out: NextEvent[] = []
  const add = (r: Raw, startAt: number, endAt: number | null) => {
    const end = endAt ?? (r.start.kind === 'date' ? startAt + DAY : null)
    if ((end ?? startAt) < from || startAt > to) return
    out.push({ title: r.title || 'Event', start: startAt, end: endAt, allDay: r.start.kind === 'date' })
  }

  for (const r of raws) {
    if (r.cancelled) continue
    const startAt = at(r.start)
    const endAt = r.end ? at(r.end) : null
    if (!r.rule || r.recurrenceId !== null) {
      add(r, startAt, endAt)
      continue
    }
    // Each occurrence keeps the first one's wall-clock time and length, so a
    // 9:00 meeting stays at 9:00 across a clock change.
    const duration = r.end ? r.end.wall - r.start.wall : null
    const first = new Date(r.start.wall - (r.start.wall % DAY))
    const timeOfDay = r.start.wall - first.getTime()
    let made = 0
    // Without a COUNT nothing before the window needs walking: start a few days before it.
    const skip = r.rule.count === null ? Math.max(0, Math.floor((from - first.getTime()) / DAY) - 3) : 0
    for (let i = skip; i < skip + MAX_DAYS; i++) {
      const day = new Date(first.getTime() + i * DAY)
      if (!lands(r.rule, first, day)) continue
      const wall = day.getTime() + timeOfDay
      // A wall-clock time is within 14 hours of its moment: far from the window, no zone lookup is needed.
      if (r.rule.until !== null && wall - DAY > r.rule.until) break
      if (wall - DAY > to) break
      made++
      if (r.rule.count !== null && made > r.rule.count) break
      if (wall + DAY + (duration ?? DAY) < from) continue
      const occurrence = at({ ...r.start, wall })
      if (r.rule.until !== null && occurrence > r.rule.until) break
      if (r.exdates.has(occurrence) || replaced.has(`${r.uid}@${occurrence}`)) continue
      add(r, occurrence, duration === null ? null : at({ ...r.start, wall: wall + duration }))
    }
  }
  return out.sort((a, b) => a.start - b.start)
}
