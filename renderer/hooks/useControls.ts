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
 * Volume, mute, output, microphone and brightness. Read when the view opens
 * (the main process starts its helper only then); a change shows at once and
 * is sent on, at most every 80ms while a slider is dragged.
 */
export function useControls() {
  const [state, setState] = useState<Controls | null>(null)
  const [loading, setLoading] = useState(true)
  const pending = useRef<Partial<Record<Key, unknown>>>({})
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    let alive = true
    void window.bridge
      ?.invoke<Controls | null>('controls:get')
      .then((s) => alive && setState(s))
      .then(() => window.bridge?.invoke<Controls | null>('controls:devices'))
      .then((s) => alive && s && setState(s))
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

  return { state, loading, set }
}
