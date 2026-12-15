/** Generic get/set over the persisted store. */
import { BrowserWindow, ipcMain } from 'electron'
import { readStore, writeStore, type StoreShape } from '../store'
import { syncNotchWindows } from '../display'
import { checkAndApplyFullscreenState } from '../fullscreen'
import { applyContentProtection } from './system'
import { remindersChanged } from '../reminders'
import { settingsChanged } from '../features'

/** What a notch may read and save. The timer is the main process's own (timer.ts). */
const KEYS = new Set<keyof StoreShape>(['todos', 'settings', 'photo', 'shelf', 'pins', 'focusLog', 'reminders', 'aiConsent'])
const READ_ONLY = new Set<keyof StoreShape>(['timer'])

/** A value of the right kind for its key, so a bad save cannot break the next launch. */
const valid = (key: keyof StoreShape, value: unknown) => {
  switch (key) {
    case 'settings':
      return typeof value === 'object' && value !== null && !Array.isArray(value)
    case 'photo':
      return value === null || (typeof value === 'string' && value.startsWith('data:image/'))
    case 'aiConsent':
      return value === null || typeof value === 'boolean'
    case 'shelf':
    case 'pins':
      return Array.isArray(value) && value.every((item) => typeof item === 'string')
    default:
      return Array.isArray(value)
  }
}

/** Settings that change which windows exist, the fullscreen watcher, or screen-capture protection. */
const WINDOW_KEYS = ['selectedDisplayId']
const WATCH_KEYS = ['hideOnFullscreen', 'tuckForBrowsers', 'shrinkOverApps', 'shrinkApps']
const PROTECT_KEYS = ['hideInScreenshots', 'notchStyle']
const changed = (before: Record<string, unknown>, after: Record<string, unknown>, keys: string[]) =>
  keys.some((key) => JSON.stringify(before?.[key]) !== JSON.stringify(after?.[key]))

/** Tells every notch but `except` that `key` changed, so a notch on another
 *  display shows the same tasks, settings and shelf, and its next save does
 *  not put back what it had. */
export const announceStore = (key: keyof StoreShape, value: unknown, except?: Electron.WebContents) => {
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.webContents !== except) window.webContents.send('store:changed', key, value)
  }
}

export function registerStoreIpc() {
  ipcMain.handle('store:get', (_event, key: keyof StoreShape) => (KEYS.has(key) || READ_ONLY.has(key) ? readStore()[key] : undefined))

  ipcMain.handle('store:set', (event, key: keyof StoreShape, value: unknown) => {
    if (!KEYS.has(key) || !valid(key, value)) return false
    const before = readStore()[key]
    // A notch that took an announced value saves it straight back; stopping
    // here is what keeps that from echoing between windows forever.
    if (JSON.stringify(before) === JSON.stringify(value)) return true
    writeStore({ ...readStore(), [key]: value } as StoreShape)
    announceStore(key, value, event.sender)
    if (key === 'settings') {
      // Only the work a change calls for: every settings save used to rebuild
      // the windows' layout and restart checks, even for a colour.
      const was = (before ?? {}) as Record<string, unknown>
      const now = value as Record<string, unknown>
      if (changed(was, now, WINDOW_KEYS)) syncNotchWindows()
      if (changed(was, now, WATCH_KEYS)) checkAndApplyFullscreenState()
      if (changed(was, now, PROTECT_KEYS)) applyContentProtection()
      settingsChanged(was, now)
    }
    if (key === 'reminders') remindersChanged()
    return true
  })
}
