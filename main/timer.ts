/**
 * The focus timer, kept by the main process.
 *
 * It used to live in one renderer, ticking 30 times a second: the whole page
 * re-rendered that often, a notch on another display showed a different
 * timer, and a restart (or an update installing itself) lost the session.
 * Here it is one deadline, saved in the store, shared by every notch, and it
 * survives a restart. The renderers only redraw once a second.
 *
 * A finished session is logged here too, once, so two displays do not log it twice.
 */
import { BrowserWindow, ipcMain } from 'electron'
import { readStore, writeStore } from './store'
import { announceStore } from './ipc/store'
import { notifyIfHidden } from './notify'

export interface TimerState {
  /** When a running session ends (ms since the epoch); null when not running. */
  deadline: number | null
  /** Time left while paused. */
  remainingMs: number
  durationMs: number
  finished: boolean
}

const IDLE: TimerState = { deadline: null, remainingMs: 0, durationMs: 0, finished: false }
let state: TimerState = IDLE
let ending: ReturnType<typeof setTimeout> | undefined

/** Kept no longer than the desk shows (useFocusLog). */
const KEEP_DAYS = 90

export const timerRunning = () => state.deadline !== null

const save = () => writeStore({ ...readStore(), timer: state })

const broadcast = () => {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send('timer:state', state)
}

const set = (next: TimerState) => {
  state = next
  save()
  arm()
  broadcast()
}

const logSession = (durationMs: number) => {
  const minutes = Math.round(durationMs / 60000)
  const cutoff = Date.now() - KEEP_DAYS * 86400000
  const prev = (readStore().focusLog ?? []) as { at: number; minutes: number }[]
  const next = [...prev.filter((s) => s.at > cutoff), { at: Date.now(), minutes }]
  writeStore({ ...readStore(), focusLog: next })
  announceStore('focusLog', next)
}

/** Wakes at the deadline. setTimeout caps near 24 days; a longer wait re-arms. */
const arm = () => {
  clearTimeout(ending)
  if (state.deadline === null) return
  const left = state.deadline - Date.now()
  if (left > 2 ** 31 - 1) {
    ending = setTimeout(arm, 2 ** 31 - 1)
    return
  }
  ending = setTimeout(finish, Math.max(0, left))
}

const finish = () => {
  if (state.deadline === null) return
  // A timer paused by sleep can fire early; check the clock.
  if (state.deadline > Date.now() + 50) return arm()
  const duration = state.durationMs
  set({ deadline: null, remainingMs: 0, durationMs: duration, finished: true })
  logSession(duration)
  notifyIfHidden('Focus session done', `${Math.max(1, Math.round(duration / 60000))} minutes of focus. Time for a break.`)
}

export function startTimer() {
  const saved = readStore().timer as Partial<TimerState> | undefined
  if (saved && typeof saved === 'object') {
    state = {
      deadline: typeof saved.deadline === 'number' ? saved.deadline : null,
      remainingMs: Number(saved.remainingMs) || 0,
      durationMs: Number(saved.durationMs) || 0,
      // A Done card is news only when it happens, not at the next launch.
      finished: false,
    }
    // It ran out while the app was closed: it still counts, quietly.
    if (state.deadline !== null && state.deadline <= Date.now()) {
      logSession(state.durationMs)
      state = IDLE
      save()
    }
  }
  arm()

  ipcMain.handle('timer:get', () => state)
  ipcMain.handle('timer:start', (_e, seconds: number) => {
    const ms = Math.round(Number(seconds) * 1000)
    if (!(ms > 0)) return state
    // Resuming a paused session keeps its full length, so the ring stays right.
    const resuming = state.deadline === null && state.remainingMs > 0 && !state.finished && Math.abs(state.remainingMs - ms) < 1000
    set({ deadline: Date.now() + ms, remainingMs: ms, durationMs: resuming ? state.durationMs : ms, finished: false })
    return state
  })
  ipcMain.handle('timer:add', (_e, seconds: number) => {
    const ms = Math.round(Number(seconds) * 1000)
    if (!Number.isFinite(ms)) return state
    const base = state.deadline ?? Date.now() + (state.finished ? 0 : state.remainingMs)
    const deadline = base + ms
    set({ deadline, remainingMs: Math.max(0, deadline - Date.now()), durationMs: state.durationMs + ms, finished: false })
    return state
  })
  ipcMain.handle('timer:stop', () => {
    if (state.deadline === null) return state
    set({ ...state, deadline: null, remainingMs: Math.max(0, state.deadline - Date.now()) })
    return state
  })
  ipcMain.handle('timer:reset', () => {
    set(IDLE)
    return state
  })
}

export function stopTimer() {
  clearTimeout(ending)
}
