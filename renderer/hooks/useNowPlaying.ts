import { useEffect, useState } from 'react'

/** Mirrors NowPlaying in main/smtc.ts. */
export interface NowPlaying {
  sourceAppId: string
  title: string
  artist: string
  album: string
  isPlaying: boolean
  /** Seconds, as of `positionAt` (ms since the epoch). */
  position: number
  positionAt: number
  duration: number
  thumbnailUrl: string | null
}

/**
 * Current track, or null when nothing is playing.
 *
 * Two ways in, because a push alone is not enough: the main process already
 * knows the track before this component mounts, and it will not send again
 * until something changes. So ask once, then listen.
 */
export function useNowPlaying(): NowPlaying | null {
  const [nowPlaying, setNowPlaying] = useState<NowPlaying | null>(null)

  useEffect(() => {
    // 1. Whatever is playing right now.
    window.bridge
      ?.invoke<NowPlaying | null>('smtc:get')
      .then(setNowPlaying)
      .catch(() => setNowPlaying(null))

    // 2. Every change from here on. `on` returns its own unsubscribe.
    const unsubscribe = window.bridge?.on<NowPlaying | null>(
      'smtc:now-playing',
      setNowPlaying
    )

    return unsubscribe
  }, [])

  return nowPlaying
}

/** A player that has a session open, for picking which one the card shows. */
export interface MediaSession {
  sourceAppId: string
  title: string
  isPlaying: boolean
}

interface Sessions {
  sessions: MediaSession[]
  selected: string | null
}

/** Every player with a session, and which one the notch follows. */
export function useMediaSessions(): Sessions {
  const [sessions, setSessions] = useState<Sessions>({ sessions: [], selected: null })

  useEffect(() => {
    window.bridge
      ?.invoke<Sessions>('smtc:sessions')
      .then((s) => s && setSessions(s))
      .catch(() => {})
    return window.bridge?.on<Sessions>('smtc:sessions', setSessions)
  }, [])

  return sessions
}
