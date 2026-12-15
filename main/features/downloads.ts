/**
 * Feature: a download, as it finishes. Browsers write to a temporary name
 * (.crdownload, .part) and rename it when done, so the finished name
 * appearing in the Downloads folder is the moment. The notch opens on it,
 * like a screenshot: drag it out, open it, show it in its folder, or keep it
 * on the Shelf.
 */
import { app, BrowserWindow } from 'electron'
import fs from 'fs'
import path from 'path'

/** Names that are not finished downloads: browsers' partial files, and Windows' own. */
const PARTIAL = /\.(crdownload|part|partial|download|tmp|temp|opdownload)$|^~\$|^\.|^desktop\.ini$|^thumbs\.db$/i

let watcher: fs.FSWatcher | null = null
const known = new Set<string>()
/** Names being checked now: a growing file fires many events, one check is enough. */
const checking = new Set<string>()

/** True once the file has stopped growing and is not empty. Firefox first
 *  makes an empty file with the final name and renames its .part over it at
 *  the end: that empty file is not the download. */
const settled = async (file: string) => {
  let last = -1
  for (let i = 0; i < 20; i++) {
    const size = await fs.promises.stat(file).then((s) => (s.isFile() ? s.size : -2), () => -1)
    if (size === -2) return false
    if (size > 0 && size === last) return true
    last = size
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  return false
}

export function startDownloadWatch() {
  if (watcher) return
  const dir = app.getPath('downloads')
  try {
    // What is already there is not news.
    for (const name of fs.readdirSync(dir)) known.add(name.toLowerCase())
    watcher = fs.watch(dir, async (_event, name) => {
      if (!name) return
      const base = name.toString()
      if (PARTIAL.test(base)) return
      if (known.has(base.toLowerCase())) {
        if (!fs.existsSync(path.join(dir, base))) known.delete(base.toLowerCase())
        return
      }
      const key = base.toLowerCase()
      const file = path.join(dir, base)
      // Gone (deleted, or renamed away): the same name downloaded again is news.
      if (!fs.existsSync(file)) return void known.delete(key)
      if (checking.has(key)) return
      // Finished just now: a rename of an old file in the folder is not a download.
      const modified = await fs.promises.stat(file).then((s) => s.mtimeMs, () => 0)
      if (Date.now() - modified > 120_000) return void known.add(key)
      checking.add(key)
      try {
        // Not settled (empty, or still growing): left unknown, so its next change is looked at again.
        if (!(await settled(file))) return
      } finally {
        checking.delete(key)
      }
      known.add(key)
      for (const window of BrowserWindow.getAllWindows()) window.webContents.send('download:new', file)
    })
  } catch (error) {
    console.warn('[downloads] cannot watch', dir, (error as Error).message)
  }
}

export function stopDownloadWatch() {
  watcher?.close()
  watcher = null
  known.clear()
  checking.clear()
}
