import { useEffect, useRef, useState } from 'react'

/** Mirrors Controls in main/features/controls.ts. */
export interface Controls {
  volume: number | null
  muted: boolean | null
  micMuted: boolean | null
  outputId: string | null
  outputs: { id: string; name: string }[]
  brightness: number | null
}

type Key = 'volume' | 'mute' | 'micMuted' | 'output' | 'brightness'

/**
 * The last state read, kept across openings (and launches): the view opens on
 * it at once, at its full size, while a fresh reading comes in behind. It
 * used to start empty each time, so the notch first sized itself for a
 * "Reading…" card, then jumped to the full row once the reading came back.
 */
const KEY = 'desknotch:controls'
let remembered: Controls | null = (() => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    return saved && typeof saved === 'object' && Array.isArray(saved.outputs) ? (saved as Controls) : null
  } catch {
    return null
  }
})()
const remember = (state: Controls | null) => {
  if (!state || state.volume === null) return
  remembered = state
  try {
    localStorage.setItem(KEY, JSON.stringify(state))
  } catch {}
}

/** What the view will show when it opens, for sizing the notch before it mounts. */
export const lastControls = () => remembered

/**
 * Volume, mute, output, microphone and brightness. Read when the view opens
 * (the main process starts its helper only then); a change shows at once and
 * is sent on, at most every 80ms while a slider is dragged.
 */
export function useControls() {
  const [state, setState] = useState<Controls | null>(remembered)
  const [loading, setLoading] = useState(true)
  const pending = useRef<Partial<Record<Key, unknown>>>({})
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    let alive = true
    // A reading never replaces what a moving slider says, nor a good state with an empty one.
    const take = (s: Controls | null | undefined) => {
      if (!alive || !s || s.volume === null || Object.keys(pending.current).length) return
      setState((prev) => ({ ...s, outputs: s.outputs.length || !prev ? s.outputs : prev.outputs }))
    }
    void window.bridge
      ?.invoke<Controls | null>('controls:get')
      .then((s) => {
        if (s && s.volume !== null) take(s)
        else if (alive && !remembered) setState(s ?? null)
      })
      .then(() => window.bridge?.invoke<Controls | null>('controls:devices'))
      .then(take)
      .catch(() => {})
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
      clearTimeout(timer.current)
    }
  }, [])

  const flush = () => {
    const batch = pending.current
    pending.current = {}
    for (const [what, value] of Object.entries(batch)) {
      void window.bridge?.invoke<Controls | null>('controls:set', what, value).then((s) => {
        // A slider still moving keeps what the hand says, not what came back.
        if (s && !Object.keys(pending.current).length) setState((prev) => (prev ? { ...s, outputs: s.outputs.length ? s.outputs : prev.outputs } : s))
      })
    }
  }

  const set = (what: Key, value: unknown, now = false) => {
    setState((prev) => {
      if (!prev) return prev
      if (what === 'mute') return { ...prev, muted: Boolean(value) }
      if (what === 'output') return { ...prev, outputId: String(value) }
      return { ...prev, [what]: value }
    })
    pending.current[what] = value
    if (now) {
      clearTimeout(timer.current)
      timer.current = undefined
      flush()
    } else if (!timer.current) {
      timer.current = setTimeout(() => {
        timer.current = undefined
        flush()
      }, 80)
    }
  }

  useEffect(() => remember(state), [state])

  return { state, loading, set }
}
