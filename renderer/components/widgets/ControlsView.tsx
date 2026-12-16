import React, { useRef, useState } from 'react'
import { motion } from 'motion/react'
import { Check, Headphones, Mic, MicOff, SlidersHorizontal, Sun, Volume1, Volume2, VolumeX } from 'lucide-react'
import { AloneContext, FlatContext, Tile, TileLabel, TILE, TILE_GAP } from '../ui/tile'
import { CHROME_X } from '../notch/NotchChassis'
import type { Controls } from '../../hooks/useControls'

const SOUND_WIDTH = 210
const OUTPUT_WIDTH = 210
const MIC_WIDTH = 112
const LIGHT_WIDTH = 170
/** The notch's narrowest content: one card alone fills it, padded like every view. */
const EMPTY_WIDTH = 320 - CHROME_X

export const CONTROLS_HEIGHT = TILE

/** The notch's width for what the view shows: brightness only where the screen offers it. */
export const controlsWidth = (state: Controls | null) => {
  if (!state || state.volume === null) return CHROME_X + EMPTY_WIDTH
  const widths = [SOUND_WIDTH, OUTPUT_WIDTH, state.micMuted !== null && MIC_WIDTH, state.brightness !== null && LIGHT_WIDTH].filter(
    (w): w is number => typeof w === 'number',
  )
  return CHROME_X + widths.reduce((a, b) => a + b, 0) + (widths.length - 1) * TILE_GAP
}

const spring = { type: 'spring' as const, stiffness: 420, damping: 26 }

/** A level from 0 to 1: press or drag anywhere on it, or use the arrow keys. */
const Level: React.FC<{ value: number; accent: string; label: string; dim?: boolean; onChange: (value: number, done: boolean) => void }> = ({
  value,
  accent,
  label,
  dim,
  onChange,
}) => {
  const track = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState(false)
  const at = (clientX: number) => {
    const box = track.current?.getBoundingClientRect()
    if (!box || !box.width) return value
    return Math.min(1, Math.max(0, (clientX - box.left) / box.width))
  }

  return (
    <div
      ref={track}
      role="slider"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      tabIndex={0}
      className="relative flex h-5 w-full cursor-pointer items-center outline-none"
      onPointerDown={(event) => {
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        setDragging(true)
        onChange(at(event.clientX), false)
      }}
      onPointerMove={(event) => dragging && onChange(at(event.clientX), false)}
      onPointerUp={(event) => {
        if (!dragging) return
        setDragging(false)
        onChange(at(event.clientX), true)
      }}
      onPointerCancel={() => setDragging(false)}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        onChange(Math.min(1, Math.max(0, value + (event.key === 'ArrowLeft' ? -0.05 : 0.05))), true)
      }}
      onClick={(event) => event.stopPropagation()}
    >
      <div className="h-[6px] w-full overflow-hidden rounded-full bg-white/[0.12]">
        <div className="h-full rounded-full transition-[width] duration-75" style={{ width: `${value * 100}%`, background: dim ? 'rgba(255,255,255,0.35)' : accent }} />
      </div>
      <motion.span
        className="absolute h-[14px] w-[14px] -translate-x-1/2 rounded-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.25),0_2px_6px_rgba(0,0,0,0.4)]"
        style={{ left: `${value * 100}%` }}
        animate={{ scale: dragging ? 1.15 : 1 }}
        transition={spring}
      />
    </div>
  )
}

const IconButton: React.FC<{ label: string; on?: boolean; accent: string; onClick: () => void; children: React.ReactNode }> = ({
  label,
  on,
  accent,
  onClick,
  children,
}) => (
  <motion.button
    type="button"
    aria-label={label}
    aria-pressed={on}
    title={label}
    whileTap={{ scale: 0.9 }}
    onClick={(event) => {
      event.stopPropagation()
      onClick()
    }}
    className={`grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full transition-colors ${on ? 'text-black' : 'bg-white/[0.06] text-white/60 hover:bg-white/[0.12] hover:text-white'}`}
    style={on ? { background: accent } : undefined}
  >
    {children}
  </motion.button>
)

/**
 * Quick controls: the sound and where it plays, the microphone, and the
 * screen's brightness, as the glance's cards. Each change acts at once.
 */
export const ControlsView: React.FC<{
  state: Controls | null
  loading: boolean
  accent: string
  onSet: (what: 'volume' | 'mute' | 'micMuted' | 'output' | 'brightness', value: unknown, now?: boolean) => void
}> = ({ state, loading, accent, onSet }) => {
  if (!state || state.volume === null)
    return (
      // Alone, the card drops its frame and becomes the notch, as in the glance:
      // a framed card floating in the middle sat off the notch's padding.
      <AloneContext.Provider value={true}>
      <div className="flex h-full" onClick={(event) => event.stopPropagation()}>
        <Tile width={EMPTY_WIDTH}>
          <div className="flex h-full flex-col justify-center gap-2">
            <SlidersHorizontal size={18} strokeWidth={2} className="text-white/35" />
            <TileLabel>Controls</TileLabel>
            <span className="text-[12px] leading-snug text-white/55">{loading ? 'Reading your sound and screen…' : 'Windows did not share its sound controls just now.'}</span>
          </div>
        </Tile>
      </div>
      </AloneContext.Provider>
    )

  const volume = state.volume
  const muted = Boolean(state.muted)
  const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2

  return (
    <FlatContext.Provider value={true}>
    <div className="flex h-full items-start" style={{ gap: TILE_GAP }} onClick={(event) => event.stopPropagation()}>
      <Tile width={SOUND_WIDTH}>
        <div className="flex h-full flex-col justify-between">
          <div className="flex items-center justify-between">
            <TileLabel>Sound</TileLabel>
            <span className="text-[10.5px] font-semibold tabular-nums leading-none text-white/50">{muted ? 'Muted' : `${Math.round(volume * 100)}%`}</span>
          </div>
          <span className="text-[30px] font-semibold leading-none tracking-[-0.04em] text-white tabular-nums">
            {Math.round(volume * 100)}
          </span>
          <div className="flex items-center gap-2.5">
            <IconButton label={muted ? 'Unmute' : 'Mute'} on={muted} accent={accent} onClick={() => onSet('mute', !muted, true)}>
              <VolumeIcon size={12} strokeWidth={2.2} />
            </IconButton>
            <Level
              value={volume}
              accent={accent}
              label="Volume"
              dim={muted}
              onChange={(v, done) => {
                if (muted && v > 0) onSet('mute', false, true)
                onSet('volume', v, done)
              }}
            />
          </div>
        </div>
      </Tile>

      <Tile width={OUTPUT_WIDTH}>
        <div className="flex h-full flex-col">
          <TileLabel>Plays on</TileLabel>
          <div className="mt-2 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto pr-0.5">
            {state.outputs.length === 0 && <span className="text-[11.5px] text-white/45">Only one output</span>}
            {state.outputs.map((output) => {
              const active = output.id === state.outputId
              return (
                <button
                  key={output.id}
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation()
                    if (!active) onSet('output', output.id, true)
                  }}
                  className={`flex h-[26px] shrink-0 items-center gap-2 rounded-full px-2.5 text-left text-[11px] font-medium transition-colors ${
                    active ? 'bg-white/[0.1] text-white' : 'text-white/55 hover:bg-white/[0.06] hover:text-white'
                  }`}
                >
                  <Headphones size={11} strokeWidth={2.2} className="shrink-0" style={active ? { color: accent } : undefined} />
                  <span className="min-w-0 flex-1 truncate">{output.name}</span>
                  {active && <Check size={11} strokeWidth={2.6} className="shrink-0" style={{ color: accent }} />}
                </button>
              )
            })}
          </div>
        </div>
      </Tile>

      {state.micMuted !== null && (
        <Tile width={MIC_WIDTH} onClick={() => onSet('micMuted', !state.micMuted, true)} label={state.micMuted ? 'Unmute microphone' : 'Mute microphone'}>
          <div className="flex h-full flex-col justify-between">
            <TileLabel>Microphone</TileLabel>
            <motion.div
              className={`grid h-11 w-11 place-items-center rounded-full ${state.micMuted ? 'text-white' : 'text-black'}`}
              style={{ background: state.micMuted ? '#FF453A' : accent }}
              animate={{ scale: 1 }}
              whileTap={{ scale: 0.9 }}
            >
              {state.micMuted ? <MicOff size={18} strokeWidth={2.2} /> : <Mic size={18} strokeWidth={2.2} />}
            </motion.div>
            <span className="text-[11.5px] font-medium leading-none text-white/60">{state.micMuted ? 'Muted' : 'On'}</span>
          </div>
        </Tile>
      )}

      {state.brightness !== null && (
        <Tile width={LIGHT_WIDTH}>
          <div className="flex h-full flex-col justify-between">
            <div className="flex items-center justify-between">
              <TileLabel>Brightness</TileLabel>
              <Sun size={12} strokeWidth={2.2} className="text-white/45" />
            </div>
            <span className="text-[30px] font-semibold leading-none tracking-[-0.04em] text-white tabular-nums">{state.brightness}</span>
            <Level value={state.brightness / 100} accent={accent} label="Brightness" onChange={(v, done) => onSet('brightness', Math.round(v * 100), done)} />
          </div>
        </Tile>
      )}
    </div>
    </FlatContext.Provider>
  )
}
