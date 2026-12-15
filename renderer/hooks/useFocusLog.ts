import { useEffect, useState } from 'react'
import { onStoreChange } from '../lib/store'

/** One finished session. */
interface Session {
  /** When it ended, ms since the epoch. */
  at: number
  minutes: number
}

const KEY = 'focusLog'

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()

/**
 * Every focus session that ran to the end, kept on disk, and what the desk
 * makes of it: the tally for today and minutes per day of this week. The main
 * process logs each session as it ends (main/timer.ts), once for all displays.
 */
export function useFocusLog() {
  const [log, setLog] = useState<Session[]>([])

  useEffect(() => {
    window.bridge
      ?.invoke<Session[]>('store:get', KEY)
      .then((stored) => setLog(stored ?? []))
      .catch(() => setLog([]))
  }, [])

  useEffect(() => onStoreChange<Session[]>(KEY, setLog), [])

  const now = new Date()
  const today = log.filter((s) => sameDay(new Date(s.at), now))

  // This week, Monday first.
  const monday = new Date(now)
  monday.setHours(0, 0, 0, 0)
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7))
  const week = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(monday)
    day.setDate(monday.getDate() + i)
    return log.filter((s) => sameDay(new Date(s.at), day)).reduce((sum, s) => sum + s.minutes, 0)
  })

  return {
    today: { sessions: today.length, minutes: today.reduce((sum, s) => sum + s.minutes, 0) },
    week,
    weekday: (now.getDay() + 6) % 7,
  }
}
