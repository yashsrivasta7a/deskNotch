import React, { useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { CalendarClock, Check, ChevronsUpDown, Maximize2, Plus } from 'lucide-react'
import { MediaControls } from '../notch/MediaControls'
import { ScrollingText } from '../notch/ScrollingText'
import { Tile, TileLabel } from '../ui/tile'
import { QuickAdd } from './QuickAdd'
import { useNow } from '../../hooks/useNow'
import { useMediaSessions, type NowPlaying } from '../../hooks/useNowPlaying'
import type { TaskStore } from '../../hooks/useTasks'
import type { FeedsState } from '../../hooks/useFeeds'
import { city, degrees, describeWeather, whenIs } from '../../lib/weather'

const spring = { type: 'spring' as const, stiffness: 380, damping: 32 }

export const MEDIA_WIDTH = 328
export const TIME_WIDTH = 160
export const TASK_WIDTH = 200
export const TODAY_WIDTH = 184

/** Now playing: the art fills the tile's height, the words and controls beside it.
 *  `tint` is the art's own colour, so the card glows with the cover. */
/** A player's id as a name people know: "Spotify", "Chrome", "Edge"… */
const playerName = (id: string) => {
  const lower = id.toLowerCase()
  const known: [string, string][] = [
    ['spotify', 'Spotify'], ['chrome', 'Chrome'], ['msedge', 'Edge'], ['firefox', 'Firefox'], ['brave', 'Brave'],
    ['opera', 'Opera'], ['vlc', 'VLC'], ['zune', 'Media Player'], ['music', 'Music'], ['applemusic', 'Apple Music'],
  ]
  const hit = known.find(([key]) => lower.includes(key))
  if (hit) return hit[1]
  const bare = id.split('!')[0].replace(/\.exe$/i, '').split('.').pop() ?? id
  return bare.charAt(0).toUpperCase() + bare.slice(1)
}

/** Three bars that dance while music plays and lie flat when paused. */
const Bars: React.FC<{ playing: boolean; color: string }> = ({ playing, color }) => (
  <span className="flex h-[9px] items-end gap-[2px]">
    {[0.9, 1.3, 1.05].map((d, i) => (
      <motion.span
        key={i}
        className="w-[2px] rounded-full"
        style={{ background: color }}
        animate={playing ? { height: ['35%', '100%', '50%', '35%'] } : { height: '30%' }}
        transition={playing ? { duration: d, repeat: Infinity, ease: 'easeInOut', delay: i * 0.12 } : { duration: 0.3 }}
      />
    ))}
  </span>
)

const mmss = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rest = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`
}

/** Where the track is now: players report their position now and then, so count on while it plays. */
const usePosition = (media: NowPlaying) => {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!media.isPlaying) return
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [media.isPlaying, media.positionAt])
  const since = media.isPlaying && media.positionAt ? Math.max(0, now - media.positionAt) / 1000 : 0
  return Math.min(media.duration, media.position + since)
}

/**
 * The track's progress, and a way to move in it: press or drag anywhere on
 * the line. Players that do not allow seeking simply stay where they are.
 */
const SeekBar: React.FC<{ media: NowPlaying; color: string }> = ({ media, color }) => {
  const position = usePosition(media)
  const track = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState<number | null>(null)
  const [hovered, setHovered] = useState(false)
  // Where the user sent the track, held until the player reports it (or gives
  // up): otherwise the dot falls back to the old spot for a moment.
  const [sent, setSent] = useState<{ seconds: number; at: number } | null>(null)

  useEffect(() => {
    if (sent && Math.abs(media.position - sent.seconds) < 3) setSent(null)
  }, [media.position, media.positionAt, sent])
  useEffect(() => {
    if (!sent) return
    const id = setTimeout(() => setSent(null), 2000)
    return () => clearTimeout(id)
  }, [sent])

  const seek = (seconds: number) => {
    const to = Math.max(0, Math.min(media.duration, seconds))
    setSent({ seconds: to, at: Date.now() })
    void window.bridge?.invoke('media:control', media.sourceAppId, 'seek', to)
  }

  const at = (clientX: number) => {
    const box = track.current?.getBoundingClientRect()
    if (!box || !box.width) return 0
    return Math.min(1, Math.max(0, (clientX - box.left) / box.width))
  }
  const heldAt = sent ? Math.min(media.duration, sent.seconds + (media.isPlaying ? (Date.now() - sent.at) / 1000 : 0)) : null
  const shown = dragging ?? (media.duration ? (heldAt ?? position) / media.duration : 0)
  // Both times as wide as the longest they can read, so the gaps either side match.
  const timeWidth = { width: `${mmss(media.duration).length}ch` }

  return (
    <div className="flex items-center gap-2" onClick={(event) => event.stopPropagation()}>
      <span style={timeWidth} className="shrink-0 text-[9.5px] font-semibold tabular-nums leading-none text-white/40">
        {mmss(shown * media.duration)}
      </span>
      <div
        ref={track}
        role="slider"
        aria-label="Seek"
        aria-valuemin={0}
        aria-valuemax={Math.round(media.duration)}
        aria-valuenow={Math.round(shown * media.duration)}
        tabIndex={0}
        className="relative flex h-3 flex-1 cursor-pointer items-center"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        onPointerDown={(event) => {
          event.stopPropagation()
          event.currentTarget.setPointerCapture(event.pointerId)
          setDragging(at(event.clientX))
        }}
        onPointerMove={(event) => {
          if (dragging !== null) setDragging(at(event.clientX))
        }}
        onPointerUp={(event) => {
          if (dragging === null) return
          const fraction = at(event.clientX)
          setDragging(null)
          seek(fraction * media.duration)
        }}
        onPointerCancel={() => setDragging(null)}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          event.preventDefault()
          const step = event.key === 'ArrowLeft' ? -5 : 5
          seek((heldAt ?? position) + step)
        }}
      >
        <div className="h-[3px] w-full overflow-hidden rounded-full bg-white/[0.12]">
          <div className="h-full rounded-full" style={{ width: `${shown * 100}%`, background: color }} />
        </div>
        <motion.span
          className="absolute h-[9px] w-[9px] -translate-x-1/2 rounded-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.25)]"
          style={{ left: `${shown * 100}%` }}
          initial={false}
          animate={{ scale: hovered || dragging !== null ? 1 : 0, opacity: hovered || dragging !== null ? 1 : 0 }}
          transition={spring}
        />
      </div>
      <span style={timeWidth} className="shrink-0 text-right text-[9.5px] font-semibold tabular-nums leading-none text-white/40">
        {mmss(media.duration)}
      </span>
    </div>
  )
}

export const MediaTile: React.FC<{ media: NowPlaying; tint: string }> = ({ media, tint }) => {
  const { sessions } = useMediaSessions()
  // More than one player open: the source name picks which one the card follows.
  const others = sessions.length > 1
  const nextPlayer = () => {
    const i = sessions.findIndex((s) => s.sourceAppId === media.sourceAppId)
    const next = sessions[(i + 1) % sessions.length]
    if (next) void window.bridge?.invoke('smtc:select', next.sourceAppId)
  }
  const control = (action: 'previous' | 'play-pause' | 'next') => void window.bridge?.invoke('media:control', media.sourceAppId, action)
  const source = media.isPlaying ? playerName(media.sourceAppId) : `Paused · ${playerName(media.sourceAppId)}`

  return (
  <Tile
    width={MEDIA_WIDTH}
    tinted
    glow={`radial-gradient(70% 150% at 14% 50%, rgba(${tint}, 0.4), rgba(${tint}, 0.08) 55%, transparent 78%)`}
  >
    <div className="flex h-full items-stretch gap-3.5">
      {/* The art is the way in: tap it and the player comes forward, maximised. */}
      <motion.button
        type="button"
        aria-label="Open the player"
        title="Open the player"
        onClick={(event) => {
          event.stopPropagation()
          void window.bridge?.invoke('media:focus', media.sourceAppId)
        }}
        whileTap={{ scale: 0.95 }}
        className="group relative aspect-square h-full shrink-0 overflow-hidden rounded-[12px] bg-white/[0.06]"
        animate={{ scale: media.isPlaying ? 1 : 0.94, opacity: media.isPlaying ? 1 : 0.7 }}
        transition={spring}
      >
        {media.thumbnailUrl && (
          <img src={media.thumbnailUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
        )}
        <div className="absolute inset-0 rounded-[12px] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)]" />
        <div className="absolute inset-0 grid place-items-center bg-black/50 opacity-0 transition-opacity group-hover:opacity-100">
          <Maximize2 size={16} strokeWidth={2} className="text-white" />
        </div>
      </motion.button>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="min-w-0">
          {/* Where it is playing, and that it is: the source, with the bars. */}
          <div className="mb-1 flex items-center gap-1.5">
            <Bars playing={media.isPlaying} color={`rgb(${tint})`} />
            {others ? (
              <button
                type="button"
                title={`${sessions.length} players open. Switch player`}
                aria-label="Switch player"
                onClick={(event) => {
                  event.stopPropagation()
                  nextPlayer()
                }}
                className="flex min-w-0 items-center gap-1 text-white/40 transition-colors hover:text-white/80"
              >
                <span className="truncate text-[9.5px] font-bold uppercase leading-none tracking-[0.12em]">{source}</span>
                <ChevronsUpDown size={10} strokeWidth={2.2} className="shrink-0" />
              </button>
            ) : (
              <span className="truncate text-[9.5px] font-bold uppercase leading-none tracking-[0.12em] text-white/40">{source}</span>
            )}
          </div>
          <ScrollingText className="text-[17px] font-semibold leading-tight tracking-[-0.01em] text-white">
            {media.title}
          </ScrollingText>
          <span className="mt-0.5 block truncate text-[13px] leading-tight text-white/50">{media.artist}</span>
        </div>
        {/* The bar and the buttons sit together at the foot, with room between them. */}
        <div className="mt-auto">
          {media.duration > 0 && <SeekBar media={media} color={`rgb(${tint})`} />}
          {/* Left, in line with the words; the buttons' own padding is pulled back so the first icon lines up. */}
          <div className="mt-1.5 -ml-[7px] flex justify-start">
            <MediaControls
              isPlaying={media.isPlaying}
              onPrevious={() => control('previous')}
              onPlayPause={() => control('play-pause')}
              onNext={() => control('next')}
            />
          </div>
        </div>
      </div>
    </div>
  </Tile>
  )
}

const partOfDay = (now: Date) => {
  const hour = now.getHours()
  return hour < 5 ? 'night' : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'night'
}

/** The time, when there is no music to lead with. */
export const TimeTile: React.FC = () => {
  const now = useNow()

  return (
    <Tile width={TIME_WIDTH}>
      {/* Stacked and centred: a clock is read, not scanned. */}
      <div className="flex h-full flex-col justify-center">
        <TileLabel>{`${now.toLocaleDateString(undefined, { weekday: 'long' })} ${partOfDay(now)}`}</TileLabel>
        <span className="mt-2 block text-[32px] font-semibold leading-none tracking-[-0.04em] text-white">
          {now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: true })}
        </span>
        <span className="mt-2 block text-[11.5px] font-medium leading-none text-white/50">
          {now.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}
        </span>
      </div>
    </Tile>
  )
}

/**
 * Today: the weather where you are and what is next on your calendar. Both
 * are set up in Settings, Extras; until then the card says so.
 */
export const TodayTile: React.FC<{ feeds: FeedsState; calendarOn: boolean; onSetUp: () => void }> = ({ feeds, calendarOn, onSetUp }) => {
  useNow()
  const { weather, next } = feeds
  const look = weather ? describeWeather(weather) : null

  if (!weather && !next)
    return (
      <Tile width={TODAY_WIDTH} onClick={onSetUp} label="Set up weather and calendar">
        <div className="flex h-full flex-col justify-center gap-2">
          <TileLabel>Today</TileLabel>
          <span className="text-[12px] leading-snug text-white/55">
            {feeds.weatherError || feeds.calendarError ? "Couldn't load your weather or calendar." : 'Add your city and calendar to see them here.'}
          </span>
          <span className="text-[11px] font-medium text-white/40">Open settings</span>
        </div>
      </Tile>
    )

  return (
    <Tile width={TODAY_WIDTH}>
      <div className="flex h-full flex-col justify-between">
        {weather && look ? (
          <div>
            <TileLabel>{city(weather)}</TileLabel>
            <div className="mt-2 flex items-center gap-2">
              <look.Icon size={20} strokeWidth={2} className="shrink-0 text-white/70" />
              <span className="text-[28px] font-semibold leading-none tracking-[-0.04em] text-white tabular-nums">{degrees(weather)}</span>
            </div>
            <span className="mt-1.5 block text-[11px] font-medium leading-none text-white/45">{look.label}</span>
          </div>
        ) : (
          <TileLabel>Today</TileLabel>
        )}
        {next ? (
          <div className="min-w-0">
            <div className="flex items-center gap-1 text-[10.5px] font-semibold leading-none text-white/45">
              <CalendarClock size={10} strokeWidth={2.2} className="shrink-0" />
              <span className="tabular-nums">{whenIs(next)}</span>
            </div>
            <span className="mt-1 block truncate text-[12.5px] font-medium leading-tight text-white/85" dir="auto" title={next.title}>
              {next.title}
            </span>
          </div>
        ) : calendarOn ? (
          <span className="text-[11px] text-white/35">{feeds.calendarError ? "Couldn't load your calendar" : 'Nothing coming up'}</span>
        ) : null}
      </div>
    </Tile>
  )
}

/** How many open tasks the card lists before it says "N more". */
const SHOWN = 3

/**
 * Tasks, the way the Reminders widget does it: a coloured title and a count,
 * then the next few as rows with a round checkbox. Ticking one fills the
 * circle, strikes the text, and lets the row slide away a beat later, so the
 * list settles rather than jumps.
 */
export const TaskTile: React.FC<{ tasks: TaskStore; accent: string }> = ({ tasks, accent }) => {
  const open = tasks.tasks.filter((task) => !task.done)
  const [adding, setAdding] = useState(false)
  const [ticked, setTicked] = useState<string[]>([])

  const tick = (id: string) => {
    if (ticked.includes(id)) return
    setTicked((t) => [...t, id])
    setTimeout(() => {
      tasks.toggle(id)
      setTicked((t) => t.filter((x) => x !== id))
    }, 420)
  }

  return (
    <Tile width={TASK_WIDTH}>
      <div className="flex h-full flex-col">
        <div className="mb-2 flex items-center justify-between">
          <span className="flex items-baseline gap-1.5 leading-none">
            <span className="text-[12px] font-semibold" style={{ color: accent }}>
              {adding ? 'New task' : 'Tasks'}
            </span>
            {!adding && open.length > 0 && (
              <span className="text-[12px] font-semibold tabular-nums text-white/30">{open.length}</span>
            )}
          </span>
          {!adding && (
            <motion.button
              type="button"
              aria-label="Add a task"
              whileTap={{ scale: 0.88 }}
              onClick={(event) => {
                event.stopPropagation()
                setAdding(true)
              }}
              className="-mr-1 grid h-[20px] w-[20px] place-items-center rounded-full text-white/40 transition-colors hover:bg-white/[0.1] hover:text-white"
            >
              <Plus size={12} strokeWidth={2.4} />
            </motion.button>
          )}
        </div>

        {adding ? (
          <QuickAdd tasks={tasks} onDone={() => setAdding(false)} className="mt-1" />
        ) : open.length === 0 ? (
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className="flex flex-1 flex-col items-center justify-center gap-1.5 pb-2"
          >
            <span className="grid h-[26px] w-[26px] place-items-center rounded-full" style={{ background: accent }}>
              {tasks.tasks.length === 0 ? <Plus size={14} strokeWidth={3} className="text-black" /> : <Check size={14} strokeWidth={3} className="text-black" />}
            </span>
            <span className="text-[12.5px] font-medium text-white/80">{tasks.tasks.length === 0 ? 'No tasks yet' : 'All done'}</span>
          </motion.div>
        ) : (
          <div className="-mr-1 flex min-h-0 flex-1 flex-col overflow-y-auto pr-1 [scrollbar-width:none]">
            <AnimatePresence initial={false}>
              {open.slice(0, SHOWN).map((task) => {
                const done = ticked.includes(task.id)
                return (
                  <motion.button
                    key={task.id}
                    type="button"
                    layout
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, x: 12, transition: { duration: 0.18 } }}
                    transition={spring}
                    onClick={(event) => {
                      event.stopPropagation()
                      tick(task.id)
                    }}
                    className="group/row flex min-h-[24px] min-w-0 shrink-0 items-start gap-2 py-[4px] text-left"
                  >
                    <span
                      className={`mt-[-1px] grid h-[15px] w-[15px] shrink-0 place-items-center rounded-full border-[1.5px] transition-colors duration-150 ${
                        done ? '' : 'border-white/30 group-hover/row:border-white/60'
                      }`}
                      style={done ? { borderColor: accent, background: accent } : undefined}
                    >
                      {done && (
                        <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 600, damping: 20 }}>
                          <Check size={9} strokeWidth={3.4} className="text-black" />
                        </motion.span>
                      )}
                    </span>
                    {/* Long tasks wrap as a paragraph; ticked, the text is struck through on every line. */}
                    <span
                      className={`min-w-0 break-words text-[12.5px] leading-snug transition-colors duration-200 ${
                        done ? 'text-white/35 line-through decoration-white/45' : 'text-white/85'
                      }`}
                    >
                      {task.label}
                    </span>
                  </motion.button>
                )
              })}
            </AnimatePresence>
            {open.length > SHOWN && (
              <span className="mt-0.5 pl-[23px] text-[11px] font-medium text-white/30">{open.length - SHOWN} more</span>
            )}
          </div>
        )}
      </div>
    </Tile>
  )
}
