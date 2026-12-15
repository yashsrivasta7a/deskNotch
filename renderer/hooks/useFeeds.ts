import { useEffect, useState } from 'react'

/** Mirrors FeedsState in main/features/feeds.ts. */
export interface Weather {
  place: string
  temperature: number
  unit: 'C' | 'F'
  code: number
  isDay: boolean
}

export interface NextEvent {
  title: string
  start: number
  end: number | null
  allDay: boolean
}

export interface FeedsState {
  weather: Weather | null
  weatherError: string | null
  next: NextEvent | null
  calendarError: string | null
}

const EMPTY: FeedsState = { weather: null, weatherError: null, next: null, calendarError: null }

/** The weather and the next calendar event, as main fetches them (both off until set up). */
export function useFeeds(): FeedsState {
  const [state, setState] = useState<FeedsState>(EMPTY)
  useEffect(() => {
    window.bridge
      ?.invoke<FeedsState>('feeds:get')
      .then((s) => s && setState(s))
      .catch(() => {})
    return window.bridge?.on<FeedsState>('feeds:state', (s) => setState(s ?? EMPTY))
  }, [])
  return state
}
