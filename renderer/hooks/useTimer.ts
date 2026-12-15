import { useEffect, useState } from 'react'

export interface Timer {
  remaining: number
  remainingMs: number
  /** The full length of the current run, so progress can be drawn. */
  durationMs: number
  isRunning: boolean
  finished: boolean
  start: (seconds: number) => void
  add: (seconds: number) => void
  stop: () => void
  reset: () => void
}

/** Mirrors TimerState in main/timer.ts. */
interface TimerState {
  deadline: number | null
  remainingMs: number
  durationMs: number
  finished: boolean
}

const IDLE: TimerState = { deadline: null, remainingMs: 0, durationMs: 0, finished: false }

/**
 * The focus timer. The main process keeps it (main/timer.ts), so every notch
 * shows the same session and it survives a restart; this only draws it, once
 * a second, on the second, instead of 30 times a second.
 */
export function useTimer(): Timer {
  const [state, setState] = useState<TimerState>(IDLE)
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    window.bridge
      ?.invoke<TimerState>('timer:get')
      .then((s) => s && setState(s))
      .catch(() => {})
    return window.bridge?.on<TimerState>('timer:state', (s) => {
      setState(s)
      setNow(Date.now())
    })
  }, [])

  // Redraw as each second of the countdown turns over, and stop when it is not running.
  useEffect(() => {
    if (state.deadline === null) return
    let id: ReturnType<typeof setTimeout>
    const tick = () => {
      const t = Date.now()
      setNow(t)
      const left = (state.deadline as number) - t
      if (left <= 0) return
      id = setTimeout(tick, (left % 1000) + 15)
    }
    tick()
    return () => clearTimeout(id)
  }, [state.deadline])

  const remainingMs = state.deadline !== null ? Math.max(0, state.deadline - now) : state.remainingMs
  const call = (channel: string, seconds?: number) =>
    void window.bridge
      ?.invoke<TimerState>(channel, seconds)
      .then((s) => {
        if (!s) return
        setState(s)
        setNow(Date.now())
      })
      .catch(() => {})

  return {
    remaining: Math.ceil(remainingMs / 1000),
    remainingMs,
    durationMs: state.durationMs,
    // Still running for the last instant before main says it finished.
    isRunning: state.deadline !== null,
    finished: state.finished,
    start: (seconds) => {
      if (seconds > 0) call('timer:start', seconds)
    },
    add: (seconds) => call('timer:add', seconds),
    stop: () => call('timer:stop'),
    reset: () => call('timer:reset'),
  }
}
