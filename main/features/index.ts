/**
 * The optional features, switched by Settings: the global shortcut, the
 * downloads catcher, clipboard history, weather and the next event, and the
 * quick controls. Each starts and stops with its setting, so one that is off
 * costs nothing.
 */
import { applyShortcut, registerShortcutIpc, stopShortcut } from './shortcut'
import { startDownloadWatch, stopDownloadWatch } from './downloads'
import { registerClipboardIpc, startClipboard, stopClipboard, clipboardCleanup } from './clipboard'
import { applyFeeds, registerFeedsIpc, stopFeeds } from './feeds'
import { registerControlsIpc, stopControls } from './controls'

type Settings = Record<string, unknown>

const on = (settings: Settings, key: string) => settings[key] !== false

function apply(settings: Settings) {
  applyShortcut(settings)
  if (on(settings, 'catchDownloads')) startDownloadWatch()
  else stopDownloadWatch()
  if (on(settings, 'clipboardHistory')) startClipboard()
  else stopClipboard()
  applyFeeds(settings)
}

/** Handlers first, then whatever the saved settings switch on. */
export function startFeatures(settings: Settings) {
  registerShortcutIpc()
  registerClipboardIpc()
  registerFeedsIpc()
  registerControlsIpc()
  apply(settings ?? {})
}

/** Settings were saved: start or stop what changed. */
export function settingsChanged(_was: Settings, now: Settings) {
  apply(now ?? {})
}

export function stopFeatures() {
  stopShortcut()
  stopDownloadWatch()
  stopClipboard()
  clipboardCleanup()
  stopFeeds()
  stopControls()
}
