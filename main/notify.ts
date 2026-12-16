/**
 * A Windows notification, only when the notch cannot say it itself: every
 * notch is hidden (a fullscreen video or game). When a notch is on screen,
 * it opens on the moment instead, and a toast as well would say it twice.
 */
import { Notification } from 'electron'
import { notchWindows } from './display'

export function notifyIfHidden(title: string, body: string) {
  const anyShown = notchWindows().some(([, window]) => window.isVisible())
  if (anyShown || !Notification.isSupported()) return
  new Notification({ title, body, silent: false }).show()
}
