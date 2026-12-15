import React, { useState } from 'react'
import { motion } from 'motion/react'
import { Check, FolderOpen, Inbox } from 'lucide-react'
import { dragFile, openFile, revealFile, type FileItem } from '../../hooks/useFiles'

/** The download card's content height; the notch's size for it follows. */
export const DOWNLOAD_HEIGHT = 96
export const DOWNLOAD_WIDTH = 420

const spring = { type: 'spring' as const, stiffness: 420, damping: 26 }

/** Puts a file on the Shelf from outside it: the Shelf reads its list when shown. */
const keepOnShelf = async (file: string) => {
  const paths = ((await window.bridge?.invoke<string[]>('store:get', 'shelf')) ?? []).filter((p) => p !== file)
  await window.bridge?.invoke('store:set', 'shelf', [...paths, file])
}

const extension = (name: string) => (name.includes('.') ? name.split('.').pop()!.toUpperCase().slice(0, 5) : 'FILE')

/**
 * A download, just finished: the same moment as a screenshot (CaptureView).
 * Drag it straight where it goes, open it, show it in its folder, or keep it
 * on the Shelf. Dealt with, it calls `onDone` and the notch folds away.
 */
export const DownloadView: React.FC<{ item: FileItem; accent: string; onDone: () => void }> = ({ item, accent, onDone }) => {
  const [kept, setKept] = useState(false)
  const picture = item.thumb ?? item.icon

  return (
    <div className="flex h-full items-center gap-4" onClick={(event) => event.stopPropagation()}>
      <motion.div
        initial={{ scale: 0.7, y: -10, opacity: 0 }}
        animate={{ scale: 1, y: 0, opacity: 1 }}
        transition={spring}
        draggable
        onDragStart={(event) => {
          event.preventDefault()
          void dragFile(item.path, (event.target as HTMLElement).closest('main')).then((out) => out && onDone())
        }}
        onClick={() => {
          openFile(item.path)
          onDone()
        }}
        title="Click to open, or drag it into an app"
        className="relative grid shrink-0 cursor-grab place-items-center overflow-hidden rounded-[12px] bg-white/[0.06] shadow-[0_0_0_1px_rgba(255,255,255,0.16),0_10px_24px_-10px_rgba(0,0,0,0.9)] active:cursor-grabbing"
        style={{ height: DOWNLOAD_HEIGHT, width: item.thumb ? undefined : DOWNLOAD_HEIGHT }}
      >
        {item.thumb ? (
          <img src={item.thumb} alt="" draggable={false} className="h-full w-auto max-w-[160px] object-cover" />
        ) : (
          <div className="flex flex-col items-center gap-1.5">
            {picture && <img src={picture} alt="" draggable={false} className="h-9 w-9 object-contain" />}
            <span className="text-[8.5px] font-bold uppercase tracking-[0.12em] text-white/45">{extension(item.name)}</span>
          </div>
        )}
      </motion.div>

      <motion.div
        className="flex min-w-0 flex-1 flex-col"
        initial={{ opacity: 0, x: -6 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ delay: 0.1, duration: 0.2 }}
      >
        <span className="block text-[8.5px] font-bold uppercase leading-none tracking-[0.12em] text-white/35">Downloaded</span>
        <span className="mt-1.5 min-w-0 truncate text-[13px] font-semibold text-white" title={item.name}>
          {item.name}
        </span>
        <span className="mt-0.5 truncate text-[11px] text-white/45">{kept ? 'Saved. Find it anytime on the Shelf' : 'Drag it where it goes, or save it for later'}</span>
        <div className="mt-2.5 flex gap-1.5">
          <motion.button
            type="button"
            whileTap={{ scale: 0.94 }}
            onClick={() => {
              if (kept) return
              setKept(true)
              void keepOnShelf(item.path).then(() => setTimeout(onDone, 650))
            }}
            className="flex h-[26px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[11px] font-medium transition-colors"
            style={kept ? { background: accent, color: '#000' } : { background: 'rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.85)' }}
          >
            {kept ? <Check size={12} strokeWidth={2.6} /> : <Inbox size={12} strokeWidth={2.2} />}
            {kept ? 'Saved' : 'Save to Shelf'}
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.94 }}
            onClick={() => {
              openFile(item.path)
              onDone()
            }}
            className="h-[26px] shrink-0 whitespace-nowrap rounded-full bg-white/[0.06] px-3 text-[11px] font-medium text-white/60 transition-colors hover:bg-white/[0.12] hover:text-white"
          >
            Open
          </motion.button>
          <motion.button
            type="button"
            aria-label="Show in folder"
            title="Show in folder"
            whileTap={{ scale: 0.9 }}
            onClick={() => {
              revealFile(item.path)
              onDone()
            }}
            className="grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full bg-white/[0.06] text-white/50 transition-colors hover:bg-white/[0.12] hover:text-white"
          >
            <FolderOpen size={12} strokeWidth={2.2} />
          </motion.button>
        </div>
      </motion.div>
    </div>
  )
}
