/**
 * Feature: the last five things copied, to copy again or drag out.
 *
 * Kept in memory only: nothing copied is written to the store, and pictures
 * get a temporary PNG (so they can be dragged into an app) that is deleted
 * when they fall off the list and when the app starts or quits. Anything a
 * password manager marks as private (the formats Windows' own clipboard
 * history respects) is skipped.
 */
import { app, BrowserWindow, clipboard, ipcMain, nativeImage } from 'electron'
import { randomUUID, createHash } from 'crypto'
import fs from 'fs'
import path from 'path'
import { win32 } from '../native'

export interface ClipItem {
  id: string
  kind: 'text' | 'image'
  /** The text, cut to a length worth showing; the whole text is kept apart. */
  text?: string
  /** A small preview of a picture, as a data URL. */
  preview?: string
  /** The picture as a PNG on disk, for dragging out. */
  file?: string
  at: number
}

/** David asked for the last five. */
export const KEEP = 5
const POLL_MS = 800
/** Longer text is still copied back whole, but not held past this. */
const MAX_TEXT = 100_000

let items: (ClipItem & { full?: string; hash: string })[] = []
let poll: ReturnType<typeof setInterval> | null = null
let lastSeq = -1
let lastSignature = ''
/** The sequence number right after we put something back: not a new copy. */
let ownSeq = -1

const dir = () => path.join(app.getPath('temp'), 'desknotch-clipboard')

const clearFiles = () => {
  try {
    fs.rmSync(dir(), { recursive: true, force: true })
  } catch {}
}

const publicList = (): ClipItem[] => items.map(({ id, kind, text, preview, file, at }) => ({ id, kind, text, preview, file, at }))

const broadcast = () => {
  const list = publicList()
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send('clipboard:changed', list)
}

const isPrivate = () => {
  const native = win32()
  try {
    if (native) return native.clipboardIsPrivate()
  } catch {}
  try {
    return clipboard.has('ExcludeClipboardContentFromMonitorProcessing') || clipboard.has('Clipboard Viewer Ignore')
  } catch {
    return false
  }
}

const add = (item: ClipItem & { full?: string; hash: string }) => {
  // Copied again: it moves to the top rather than showing twice.
  const again = items.find((i) => i.hash === item.hash)
  if (again) {
    items = [{ ...again, at: item.at }, ...items.filter((i) => i !== again)]
    if (item.file && item.file !== again.file) fs.rm(item.file, { force: true }, () => {})
  } else {
    items = [item, ...items]
  }
  for (const old of items.slice(KEEP)) if (old.file) fs.rm(old.file, { force: true }, () => {})
  items = items.slice(0, KEEP)
  broadcast()
}

const read = () => {
  if (isPrivate()) return
  const formats = clipboard.availableFormats()
  const hasImage = formats.some((f) => f.startsWith('image/'))
  const text = clipboard.readText()
  // A picture copied from a browser also carries text (its address): the picture wins.
  if (hasImage) {
    const image = clipboard.readImage()
    if (!image.isEmpty()) {
      const png = image.toPNG()
      const hash = createHash('sha1').update(png).digest('hex')
      if (items.some((i) => i.hash === hash)) return add({ ...items.find((i) => i.hash === hash)!, at: Date.now() })
      fs.mkdirSync(dir(), { recursive: true })
      const id = randomUUID()
      const file = path.join(dir(), `copied-${id.slice(0, 8)}.png`)
      fs.writeFileSync(file, png)
      const { width, height } = image.getSize()
      const scale = 96 / Math.max(1, Math.min(width, height))
      const preview = (scale < 1 ? image.resize({ width: Math.round(width * scale), height: Math.round(height * scale) }) : image).toDataURL()
      return add({ id, kind: 'image', preview, file, at: Date.now(), hash })
    }
  }
  if (!text || !text.trim()) return
  const full = text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text
  const hash = createHash('sha1').update(full).digest('hex')
  add({ id: randomUUID(), kind: 'text', text: full.slice(0, 400), full, at: Date.now(), hash })
}

/** Has anything been copied since the last look? The cheap way when koffi loaded. */
const changed = () => {
  const native = win32()
  if (native) {
    try {
      const seq = native.clipboardSequence()
      if (seq === lastSeq) return false
      lastSeq = seq
      return seq !== ownSeq
    } catch {}
  }
  // Without it: what is there now, compared by its formats and a short look at the text.
  const formats = clipboard.availableFormats().join(',')
  const text = clipboard.readText()
  const image = formats.includes('image/') ? clipboard.readImage().getSize() : null
  const signature = `${formats}|${text.length}|${text.slice(0, 200)}|${image ? `${image.width}x${image.height}` : ''}`
  if (signature === lastSignature) return false
  lastSignature = signature
  return true
}

const tick = () => {
  try {
    if (changed()) read()
  } catch (error) {
    console.warn('[clipboard] read failed:', (error as Error).message)
  }
}

export function startClipboard() {
  if (poll) return
  // What is on the clipboard at start is not a new copy.
  changed()
  poll = setInterval(tick, POLL_MS)
}

export function stopClipboard() {
  if (poll) clearInterval(poll)
  poll = null
  items = []
  lastSeq = -1
  lastSignature = ''
  clearFiles()
  broadcast()
}

export function registerClipboardIpc() {
  clearFiles()
  ipcMain.handle('clipboard:list', () => publicList())
  ipcMain.handle('clipboard:copy', (_event, id: unknown) => {
    const item = items.find((i) => i.id === id)
    if (!item) return false
    if (item.kind === 'image' && item.file) clipboard.writeImage(nativeImage.createFromPath(item.file))
    else clipboard.writeText(item.full ?? item.text ?? '')
    // Putting it back is not a new copy, but it moves to the top.
    const native = win32()
    try {
      if (native) ownSeq = lastSeq = native.clipboardSequence()
      else changed()
    } catch {}
    items = [{ ...item, at: Date.now() }, ...items.filter((i) => i !== item)]
    broadcast()
    return true
  })
  ipcMain.handle('clipboard:remove', (_event, id: unknown) => {
    const item = items.find((i) => i.id === id)
    if (item?.file) fs.rm(item.file, { force: true }, () => {})
    items = items.filter((i) => i.id !== id)
    broadcast()
  })
  ipcMain.handle('clipboard:clear', () => {
    items = []
    clearFiles()
    broadcast()
  })
}

export const clipboardCleanup = clearFiles
