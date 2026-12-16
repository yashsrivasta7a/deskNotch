import { BrowserWindow, ipcMain, nativeImage } from 'electron'
import path from 'path'
import { Worker } from 'worker_threads'

export interface NowPlaying {
  sourceAppId: string
  title: string
  artist: string
  album: string
  isPlaying: boolean
  /** Seconds, as of `positionAt`. Players report it now and then, not every
   *  second, so the renderer counts on from there while playing. */
  position: number
  /** When `position` was true (ms since the epoch). */
  positionAt: number
  duration: number
  /** Album art as a data URL, or null when the player publishes none. */
  thumbnailUrl: string | null
}

/** One player with a media session, for the player picker. */
export interface SessionSummary {
  sourceAppId: string
  title: string
  isPlaying: boolean
}

type WorkerMessage = {
  type: string
  requestId?: number
  result?: unknown
  error?: string
  sourceAppId?: string
  [key: string]: unknown
}

let worker: Worker | null = null
let stopped = false
let restartDelay = 1000
let nextRequestId = 1
const pending = new Map<number, { resolve: (message: WorkerMessage) => void; reject: (error: Error) => void }>()

/** Every session Windows knows of, by app id. */
const sessions = new Map<string, NowPlaying>()
/** The one Windows calls current. */
let currentId: string | null = null
/** The one the user picked in the notch; wins while it still exists. */
let selectedId: string | null = null
let lastPushed = ''
let lastList = ''

const PLAYBACK_STATUS_PLAYING = 4

/** Album art is never shown larger than this, so bigger art is shrunk to it,
 *  once per track: players can hand over a 4K cover, which took ~140ms to
 *  decode every time a card holding it appeared, stalling the notch's spring. */
const ART = 256
const artCache = new Map<string, string>()
const smallArt = (url: string | null) => {
  if (!url) return null
  const known = artCache.get(url)
  if (known) return known
  const image = nativeImage.createFromDataURL(url)
  const { width, height } = image.getSize()
  const to =
    Math.min(width, height) <= ART
      ? url
      : `data:image/jpeg;base64,${(width > height ? image.resize({ height: ART }) : image.resize({ width: ART })).toJPEG(88).toString('base64')}`
  // A few players' covers at most; drop the oldest beyond that.
  if (artCache.size >= 8) artCache.delete(artCache.keys().next().value as string)
  artCache.set(url, to)
  return to
}

const toNowPlaying = (session: any): NowPlaying | null => {
  if (!session?.sourceAppId) return null
  return {
    sourceAppId: session.sourceAppId,
    title: session.media?.title ?? '',
    artist: session.media?.artist ?? '',
    album: session.media?.albumTitle ?? '',
    isPlaying: session.playback?.playbackStatus === PLAYBACK_STATUS_PLAYING,
    position: session.timeline?.position ?? 0,
    positionAt: Date.now(),
    duration: session.timeline?.duration ?? 0,
    thumbnailUrl: smallArt(session.media?.thumbnailUrl ?? null),
  }
}

/** Where a session's position is now, counting on from its last report while playing. */
const positionNow = (s: NowPlaying) =>
  s.isPlaying ? Math.min(s.duration || Infinity, s.position + (Date.now() - s.positionAt) / 1000) : s.position

const request = (type: string, args?: unknown[]): Promise<unknown> => {
  if (!worker) return Promise.resolve(null)
  const requestId = nextRequestId++
  return new Promise((resolve, reject) => {
    pending.set(requestId, {
      resolve: (message) => (message.error ? reject(new Error(message.error)) : resolve(message.result)),
      reject,
    })
    worker!.postMessage({ type, requestId, args })
  })
}

/** The session the notch shows: the picked one, else Windows' current one, else any playing one. */
export const shownSession = (): NowPlaying | null =>
  (selectedId && sessions.get(selectedId)) ||
  (currentId && sessions.get(currentId)) ||
  [...sessions.values()].find((s) => s.isPlaying) ||
  null

const summaries = (): SessionSummary[] =>
  [...sessions.values()].map((s) => ({ sourceAppId: s.sourceAppId, title: s.title, isPlaying: s.isPlaying }))

const send = (channel: string, value: unknown) => {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(channel, value)
}

/** Tells the notches, only when what they show actually changed. */
const push = () => {
  const shown = shownSession()
  const key = JSON.stringify(shown)
  if (key !== lastPushed) {
    lastPushed = key
    send('smtc:now-playing', shown)
  }
  const list = { sessions: summaries(), selected: shown?.sourceAppId ?? null }
  const listKey = JSON.stringify(list)
  if (listKey !== lastList) {
    lastList = listKey
    send('smtc:sessions', list)
  }
}

/** Reads everything again: at start, and after the worker comes back. */
const reload = async () => {
  try {
    const all = (await request('getMediaSessions')) as unknown[] | null
    const current = toNowPlaying(await request('getCurrentMediaSession'))
    sessions.clear()
    for (const raw of all ?? []) {
      const s = toNowPlaying(raw)
      if (s) sessions.set(s.sourceAppId, s)
    }
    if (current) sessions.set(current.sourceAppId, current)
    currentId = current?.sourceAppId ?? null
    push()
  } catch (error) {
    console.error('[smtc] reload failed:', error)
  }
}

/** A change event, applied in place: no round trip back to the worker. */
const apply = (message: WorkerMessage) => {
  const id = message.sourceAppId
  switch (message.type) {
    case 'current-session-changed':
      currentId = id ?? null
      break
    case 'session-added': {
      const s = toNowPlaying(message.media)
      if (s) sessions.set(s.sourceAppId, s)
      break
    }
    case 'session-removed':
      if (id) sessions.delete(id)
      if (id === selectedId) selectedId = null
      if (id === currentId) currentId = null
      break
    case 'session-media-changed': {
      const s = id ? sessions.get(id) : undefined
      const media = message.media as { title?: string; artist?: string; albumTitle?: string; thumbnailUrl?: string | null } | undefined
      if (!id || !s || !media) return void reload()
      sessions.set(id, {
        ...s,
        title: media.title ?? '',
        artist: media.artist ?? '',
        album: media.albumTitle ?? '',
        thumbnailUrl: smallArt(media.thumbnailUrl ?? null),
      })
      break
    }
    case 'session-playback-changed': {
      const s = id ? sessions.get(id) : undefined
      const playback = message.playback as { playbackStatus?: number } | undefined
      if (!id || !s || !playback) return void reload()
      // Freeze the position where it got to, then count on from there if playing.
      sessions.set(id, { ...s, position: positionNow(s), positionAt: Date.now(), isPlaying: playback.playbackStatus === PLAYBACK_STATUS_PLAYING })
      break
    }
    case 'session-timeline-changed': {
      const s = id ? sessions.get(id) : undefined
      const timeline = message.timeline as { position?: number; duration?: number } | undefined
      if (!id || !s || !timeline) return void reload()
      sessions.set(id, { ...s, position: timeline.position ?? 0, duration: timeline.duration ?? s.duration, positionAt: Date.now() })
      break
    }
    default:
      return
  }
  push()
}

const spawnWorker = () => {
  // Resolves to app/ at runtime, where the worker is copied alongside main.js.
  // import.meta.dirname rather than __dirname: the bundle is an ES module.
  const w = new Worker(path.join(import.meta.dirname, 'smtc-worker.js'))
  worker = w

  w.on('message', (message: WorkerMessage) => {
    if (message.type === 'response' && message.requestId !== undefined) {
      const waiter = pending.get(message.requestId)
      if (waiter) {
        pending.delete(message.requestId)
        waiter.resolve(message)
      }
      return
    }
    restartDelay = 1000
    apply(message)
  })

  w.on('error', (error) => {
    console.error('[smtc] worker error:', error)
  })

  // A crashed worker used to leave "now playing" dead until the next launch.
  // Now anything waiting on it is told, and it comes back, waiting longer each time.
  w.on('exit', (code) => {
    if (worker === w) worker = null
    for (const [, waiter] of pending) waiter.reject(new Error('smtc worker exited'))
    pending.clear()
    if (stopped) return
    console.error(`[smtc] worker exited with code ${code}; restarting in ${restartDelay}ms`)
    setTimeout(() => {
      if (stopped) return
      spawnWorker()
      void reload()
    }, restartDelay)
    restartDelay = Math.min(restartDelay * 2, 60_000)
  })
}

export function startSmtc() {
  stopped = false
  spawnWorker()

  // The renderer asks once on mount; after that it listens.
  ipcMain.handle('smtc:get', () => shownSession())
  ipcMain.handle('smtc:sessions', () => ({ sessions: summaries(), selected: shownSession()?.sourceAppId ?? null }))
  ipcMain.handle('smtc:select', (_event, id: unknown) => {
    selectedId = typeof id === 'string' && sessions.has(id) ? id : null
    push()
    return shownSession()
  })

  void reload()
}

export function stopSmtc() {
  stopped = true
  void worker?.terminate()
  worker = null
  pending.clear()
}
