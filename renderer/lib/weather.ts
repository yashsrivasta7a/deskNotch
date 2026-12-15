import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, Moon, Sun, type LucideIcon } from 'lucide-react'
import type { NextEvent, Weather } from '../hooks/useFeeds'

/** The WMO weather code (Open-Meteo) as a word and an icon. */
export const describeWeather = (weather: Weather): { label: string; Icon: LucideIcon } => {
  const c = weather.code
  if (c === 0) return { label: 'Clear', Icon: weather.isDay ? Sun : Moon }
  if (c <= 2) return { label: 'Partly cloudy', Icon: weather.isDay ? CloudSun : CloudMoon }
  if (c === 3) return { label: 'Cloudy', Icon: Cloud }
  if (c === 45 || c === 48) return { label: 'Fog', Icon: CloudFog }
  if (c >= 51 && c <= 57) return { label: 'Drizzle', Icon: CloudDrizzle }
  if ((c >= 61 && c <= 67) || (c >= 80 && c <= 82)) return { label: 'Rain', Icon: CloudRain }
  if ((c >= 71 && c <= 77) || c === 85 || c === 86) return { label: 'Snow', Icon: CloudSnow }
  if (c >= 95) return { label: 'Storm', Icon: CloudLightning }
  return { label: 'Cloudy', Icon: Cloud }
}

export const degrees = (weather: Weather) => `${Math.round(weather.temperature)}°`

/** The city alone: "Cairo, Egypt" reads as "Cairo" on a small card. */
export const city = (weather: Weather) => weather.place.split(',')[0]

/** When the next event is, the way a person says it: "Now", "In 25 min", "3:30 PM", "Tomorrow 9:00 AM". */
export const whenIs = (event: NextEvent, now = Date.now()) => {
  if (event.start <= now) return 'Now'
  const minutes = Math.round((event.start - now) / 60000)
  if (minutes < 60) return `In ${Math.max(1, minutes)} min`
  const start = new Date(event.start)
  const today = new Date(now)
  const tomorrow = new Date(now)
  tomorrow.setDate(today.getDate() + 1)
  const clock = start.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: true })
  if (start.toDateString() === today.toDateString()) return event.allDay ? 'Today' : clock
  if (start.toDateString() === tomorrow.toDateString()) return event.allDay ? 'Tomorrow' : `Tomorrow ${clock}`
  return start.toLocaleDateString(undefined, { weekday: 'short' }) + (event.allDay ? '' : ` ${clock}`)
}
