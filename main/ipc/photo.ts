/** The user's chosen photo: picking it, and keeping it. */
import { dialog, ipcMain, nativeImage } from 'electron'
import fs from 'fs'
import path from 'path'
import { readStore, writeStore } from '../store'
import { announceStore } from './store'

/** The photo is shown at 64px at most; 256 keeps it sharp on a 4K screen. */
const SIDE = 256

/** A small square-ish PNG of the image, or null if it is not an image Electron can read.
 *  An animated GIF is kept as it is (if it is not huge), since resizing would freeze it. */
const shrink = (dataUrl: string): string | null => {
  if (dataUrl.startsWith('data:image/gif')) return dataUrl.length < 3_000_000 ? dataUrl : null
  const image = nativeImage.createFromDataURL(dataUrl)
  if (image.isEmpty()) return null
  const { width, height } = image.getSize()
  if (Math.max(width, height) <= SIDE) return dataUrl
  const scale = SIDE / Math.min(width, height)
  return image.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'best' }).toDataURL()
}

export function registerPhotoIpc() {
  // A photo picked before this version was stored at full size (megabytes,
  // read on every launch and sent to every notch): shrink it once.
  const old = readStore().photo
  if (typeof old === 'string' && old.length > 400_000) {
    const small = shrink(old)
    if (small && small.length < old.length) writeStore({ ...readStore(), photo: small })
  }

  /** Opens a picker and returns the chosen image as a data URL, or null if the
   *  dialog was dismissed. Reading happens here because the renderer has no
   *  filesystem access. */
  ipcMain.handle('photo:pick', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }],
    })

    const filePath = result.filePaths[0]
    if (result.canceled || !filePath) return null

    try {
      const extension = path.extname(filePath).slice(1).toLowerCase()
      const mime = extension === 'jpg' ? 'jpeg' : extension
      const data = fs.readFileSync(filePath).toString('base64')
      const dataUrl = shrink(`data:image/${mime};base64,${data}`)
      if (!dataUrl) return null

      writeStore({ ...readStore(), photo: dataUrl })
      announceStore('photo', dataUrl)
      return dataUrl
    } catch (error) {
      console.error('[photo] could not read image:', error)
      return null
    }
  })
}
