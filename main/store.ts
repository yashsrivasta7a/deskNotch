/**
 * The app's persisted state: one JSON file in userData.
 *
 * Only the reading and writing lives here. Features that happen to persist
 * something import `readStore`/`writeStore` rather than adding themselves to
 * this file.
 */
import { app } from 'electron'
import { randomUUID } from 'crypto'
import fs from 'fs'
import path from 'path'

export interface StoreShape {
  todos: unknown[]
  settings: Record<string, unknown>
  /** The user's chosen photo, held as a data URL so the renderer can show it
   *  without filesystem access and it survives the original file moving. */
  photo: string | null
  /** File paths pinned to the shelf (dropped or saved captures). */
  shelf: string[]
  /** File paths the user has explicitly pinned in the desk. */
  pins: string[]
  /** Completed focus-timer sessions, kept for up to 90 days. */
  focusLog: unknown[]
  /** Reminders set from the companion: { id, at, message }. */
  reminders: unknown[]
  /** Whether the user let deskNotch read Claude Code's and Codex's logins to
   *  fetch plan limits (ipc/limits.ts). null: not asked yet. */
  aiConsent: boolean | null
  /** The focus timer (timer.ts): a deadline that survives a restart. */
  timer: unknown
}

const defaults: StoreShape = { todos: [], settings: {}, photo: null, shelf: [], pins: [], focusLog: [], reminders: [], aiConsent: null, timer: null }

/** A first launch starts with a short list that shows what the card does, instead of an empty one. */
const welcomeTasks = () =>
  ['Tap this circle to tick it off', 'Add your own with +', 'Drop a file on the notch to park it'].map((label) => ({
    id: randomUUID(),
    label,
    done: false,
  }))

let cache: StoreShape | null = null
/** The main file could not be read at launch: it must not be copied over the good backup. */
let mainBroken = false

const file = () => path.join(app.getPath('userData'), 'desknotch-store.json')
const backup = () => `${file()}.bak`

const parse = (at: string): StoreShape => ({ ...defaults, ...JSON.parse(fs.readFileSync(at, 'utf8')) })

export const readStore = (): StoreShape => {
  if (cache) return cache

  let loaded: StoreShape
  try {
    loaded = parse(file())
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT'
    try {
      // Corrupt (a crash mid-write, a full disk): the last good copy, if there is one.
      loaded = parse(backup())
      mainBroken = !missing
      console.warn('[store] main file unreadable, restored from backup')
    } catch {
      // Nothing to restore: start clean rather than failing to launch. Only a
      // missing file is a first launch; a corrupt one has no business re-seeding.
      loaded = { ...defaults, ...(missing ? { todos: welcomeTasks() } : {}) }
    }
  }

  cache = loaded
  return loaded
}

let pending: ReturnType<typeof setTimeout> | undefined
/** A burst of saves (typing a task, dragging a slider) is one write. */
const DEBOUNCE_MS = 400

/** Writes to a temporary file and renames it over the real one, so a crash
 *  mid-write leaves the old file whole instead of half a file. The previous
 *  version is kept as a backup. */
const flush = () => {
  clearTimeout(pending)
  pending = undefined
  if (!cache) return
  const target = file()
  const temp = `${target}.tmp`
  try {
    fs.writeFileSync(temp, JSON.stringify(cache), 'utf8')
    if (!mainBroken) {
      try {
        fs.copyFileSync(target, backup())
      } catch {}
    }
    fs.renameSync(temp, target)
    mainBroken = false
  } catch (error) {
    console.error('[store] write failed:', error)
  }
}

/** Updates the store at once in memory; the disk follows a moment later. */
export const writeStore = (data: StoreShape) => {
  cache = data
  clearTimeout(pending)
  pending = setTimeout(flush, DEBOUNCE_MS)
}

/** Writes anything still waiting. Called on quit. */
export const flushStore = () => {
  if (pending) flush()
}
