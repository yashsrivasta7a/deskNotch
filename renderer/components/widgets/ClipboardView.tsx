import React, { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { Check, ClipboardList, Copy, Trash2, X } from 'lucide-react'
import { AloneContext, FlatContext, Tile, TileLabel, TILE, TILE_GAP } from '../ui/tile'
import { CHROME_X } from '../notch/NotchChassis'
import { dragFile } from '../../hooks/useFiles'
import type { ClipItem } from '../../hooks/useClipboard'

/** One copied thing per card, the glance's cards in miniature. */
const CLIP_WIDTH = 150
/** The clear-all button at the row's end. */
const CLEAR = 28
/** The notch is never narrower than this; a row shorter than it widens its cards to fill it. */
const MIN_NOTCH = 320
const EMPTY_WIDTH = MIN_NOTCH - CHROME_X

export const CLIPBOARD_HEIGHT = TILE
/** Each card's width: one alone stretches to the notch's padding instead of leaving a gap at the end. */
const clipWidth = (count: number) => Math.max(CLIP_WIDTH, Math.floor((EMPTY_WIDTH - TILE_GAP - CLEAR - (count - 1) * TILE_GAP) / Math.max(1, count)))
export const clipboardWidth = (count: number) =>
  count === 0 ? CHROME_X + EMPTY_WIDTH : CHROME_X + count * clipWidth(count) + (count - 1) * TILE_GAP + TILE_GAP + CLEAR

const spring = { type: 'spring' as const, stiffness: 420, damping: 26 }

const ago = (at: number) => {
  const s = Math.round((Date.now() - at) / 1000)
  if (s < 60) return 'Just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  return `${h} h ago`
}

const Clip: React.FC<{ item: ClipItem; width: number; accent: string; onCopy: () => Promise<boolean | undefined> | undefined; onRemove: () => void }> = ({
  item,
  width,
  accent,
  onCopy,
  onRemove,
}) => {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    if (await onCopy()) {
      setCopied(true)
      setTimeout(() => setCopied(false), 1200)
    }
  }

  return (
    <div className="group relative">
      <Tile width={width} onClick={() => void copy()} label="Copy again">
        <div
          className="flex h-full flex-col"
          draggable={item.kind === 'image' && Boolean(item.file)}
          onDragStart={(event) => {
            if (!item.file) return
            event.preventDefault()
            void dragFile(item.file, (event.target as HTMLElement).closest('main'))
          }}
        >
          <div className="flex items-center justify-between">
            <TileLabel>{item.kind === 'image' ? `Picture · ${ago(item.at)}` : ago(item.at)}</TileLabel>
          </div>
          <div className="mt-2 min-h-0 flex-1 overflow-hidden">
            {item.kind === 'image' && item.preview ? (
              <img src={item.preview} alt="" draggable={false} className="h-full w-full rounded-[10px] object-cover shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)]" />
            ) : (
              <p className="line-clamp-5 whitespace-pre-wrap break-words text-[11.5px] leading-snug text-white/80" dir="auto">
                {item.text}
              </p>
            )}
          </div>
          <div className="mt-1.5 flex items-center gap-1 text-[10.5px] font-medium">
            <AnimatePresence mode="wait" initial={false}>
              {copied ? (
                <motion.span key="done" className="flex items-center gap-1" style={{ color: accent }} initial={{ opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
                  <Check size={11} strokeWidth={2.6} />
                  Copied
                </motion.span>
              ) : (
                <motion.span key="copy" className="flex items-center gap-1 text-white/35 group-hover:text-white/70" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                  <Copy size={10} strokeWidth={2.2} />
                  {item.kind === 'image' ? 'Copy or drag' : 'Copy again'}
                </motion.span>
              )}
            </AnimatePresence>
          </div>
        </div>
      </Tile>
      <button
        type="button"
        aria-label="Remove from history"
        title="Remove"
        onClick={(event) => {
          event.stopPropagation()
          onRemove()
        }}
        className="absolute right-2.5 top-2.5 grid h-[18px] w-[18px] place-items-center rounded-full bg-white/[0.08] text-white/50 opacity-0 transition-opacity hover:bg-[#FF453A]/20 hover:text-[#FF453A] group-hover:opacity-100"
      >
        <X size={10} strokeWidth={2.6} />
      </button>
    </div>
  )
}

/**
 * The last five things copied, newest first. Click one to put it back on the
 * clipboard; drag a picture straight into an app. Nothing here is saved: it
 * is gone when the app quits.
 */
export const ClipboardView: React.FC<{
  items: ClipItem[]
  accent: string
  onCopy: (id: string) => Promise<boolean | undefined> | undefined
  onRemove: (id: string) => void
  onClear: () => void
}> = ({ items, accent, onCopy, onRemove, onClear }) => {
  if (!items.length)
    return (
      // Alone, the card drops its frame and becomes the notch, as in the glance.
      <AloneContext.Provider value={true}>
      <div className="flex h-full" onClick={(event) => event.stopPropagation()}>
        <Tile width={EMPTY_WIDTH}>
          <div className="flex h-full flex-col justify-center gap-2">
            <ClipboardList size={18} strokeWidth={2} className="text-white/35" />
            <TileLabel>Clipboard</TileLabel>
            <span className="text-[12px] leading-snug text-white/55">The last 5 things you copy show up here, ready to copy again.</span>
          </div>
        </Tile>
      </div>
      </AloneContext.Provider>
    )

  return (
    <FlatContext.Provider value={true}>
    <div className="flex h-full items-start" style={{ gap: TILE_GAP }} onClick={(event) => event.stopPropagation()}>
      <AnimatePresence initial={false}>
        {items.map((item) => (
          <motion.div key={item.id} layout initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={spring}>
            <Clip item={item} width={clipWidth(items.length)} accent={accent} onCopy={() => onCopy(item.id)} onRemove={() => onRemove(item.id)} />
          </motion.div>
        ))}
      </AnimatePresence>
      <motion.button
        type="button"
        aria-label="Clear clipboard history"
        title="Clear all"
        whileTap={{ scale: 0.9 }}
        onClick={onClear}
        className="grid h-[28px] w-[28px] shrink-0 place-items-center self-center rounded-full bg-white/[0.06] text-white/50 transition-colors hover:bg-[#FF453A]/20 hover:text-[#FF453A]"
      >
        <Trash2 size={12} strokeWidth={2.2} />
      </motion.button>
    </div>
    </FlatContext.Provider>
  )
}
