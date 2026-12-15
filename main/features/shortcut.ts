/**
 * Feature: a keyboard shortcut that opens the notch (and keeps it open, so it
 * can be typed in) or closes it. It acts on the notch of the display the
 * mouse is on. Alt+Shift+N unless changed in settings.
 */
import { globalShortcut, ipcMain, screen } from 'electron'
import { notchWindows } from '../display'

export const DEFAULT_SHORTCUT = 'Alt+Shift+N'
let registered: string | null = null

const toggle = () => {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const windows = notchWindows()
  const target = windows.find(([id]) => id === String(display.id))?.[1] ?? windows[0]?.[1]
  if (!target) return
  // Hidden behind a fullscreen app: asked for, so it comes out anyway.
  if (!target.isVisible()) target.showInactive()
  target.webContents.send('notch:toggle')
}

/** Registers the shortcut the settings ask for; returns whether Windows gave it to us. */
export function applyShortcut(settings: Record<string, unknown>): boolean {
  const wanted = settings.shortcutOn === false ? null : typeof settings.shortcut === 'string' && settings.shortcut ? settings.shortcut : DEFAULT_SHORTCUT
  if (wanted === registered) return registered !== null
  if (registered) globalShortcut.unregister(registered)
  registered = null
  if (!wanted) return false
  try {
    // False when another app already owns the keys.
    if (globalShortcut.register(wanted, toggle)) registered = wanted
  } catch (error) {
    console.warn('[shortcut] cannot register', wanted, (error as Error).message)
  }
  return registered !== null
}

export const shortcutTaken = () => registered

export function stopShortcut() {
  if (registered) globalShortcut.unregister(registered)
  registered = null
}

/** Which keys are ours right now (null: off, or another app owns them), for Settings. */
export function registerShortcutIpc() {
  ipcMain.handle('shortcut:status', () => registered)
}
