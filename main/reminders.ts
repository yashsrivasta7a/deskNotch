/**
 * Reminders, watched from the main process as well as the notch.
 *
 * The notch opens on a reminder when it comes due (useReminders). When every
 * notch is hidden behind a fullscreen app, nobody would see that, so a
 * Windows notification says it instead. Each reminder rings once per time it
 * is set for, so a snoozed one rings again.
 */
import { readStore } from './store'
import { notifyIfHidden } from './notify'

type Reminder = { id: string; at: number; message: string }

let wake: ReturnType<typeof setTimeout> | undefined
const rung = new Set<string>()
const started = Date.now()

const list = () => ((readStore().reminders ?? []) as Reminder[]).filter((r) => r && typeof r.at === 'number')

const check = () => {
  clearTimeout(wake)
  const now = Date.now()
  for (const r of list()) {
    const key = `${r.id}@${r.at}`
    if (r.at > now || rung.has(key)) continue
    rung.add(key)
    // One that came due while the app was closed waits on the notch instead.
    if (r.at < started) continue
    notifyIfHidden('Reminder', r.message || 'Your reminder is due')
  }
  const next = Math.min(...list().map((r) => r.at).filter((at) => at > now))
  if (Number.isFinite(next)) wake = setTimeout(check, Math.min(next - now + 50, 2 ** 31 - 1))
}

/** Call when the list changes. */
export const remindersChanged = () => check()

export function startReminders() {
  check()
}

export function stopReminders() {
  clearTimeout(wake)
}
