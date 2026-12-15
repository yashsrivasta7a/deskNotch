import React, { useEffect, useRef, useState } from 'react'

/**
 * What a surface shows through under the Glass style: a live view of the
 * screen behind, blurred. Used by the notch, the tabs dock and the apps tray,
 * so they read as one material. The window is excluded from capture (see
 * `glass:protect` in main/ipc/system.ts), so the capture shows what is
 * underneath. One capture is shared by every surface, and runs while this
 * style is on. It is taken at a third of the screen's size and 10 fps: under
 * a 16px blur nobody can tell, and it costs a fraction of full size at 15.
 * It pauses while the notch is hidden (a fullscreen app in front).
 *
 * Each layer is sized to the whole display and shifted by its surface's own
 * position, so every surface acts as a window onto the right part of the
 * screen, even while it springs between sizes.
 */

// ── One shared capture ──────────────────────────────────────────────────────

let users = 0
let pending: Promise<MediaStream | null> | null = null
let shared: MediaStream | null = null

const acquire = () => {
  users++
  if (users === 1) void window.bridge?.invoke('glass:protect', true)
  pending ??= (async () => {
    const id = await window.bridge?.invoke<string | null>('glass:source')
    if (!id) return null
    try {
      shared = await navigator.mediaDevices.getUserMedia({
        audio: false,
        // Chromium's desktop-capture constraints, which Electron accepts.
        video: {
          mandatory: {
            chromeMediaSource: 'desktop',
            chromeMediaSourceId: id,
            maxFrameRate: 10,
            maxWidth: Math.round((window.screen.width * window.devicePixelRatio) / 3),
            maxHeight: Math.round((window.screen.height * window.devicePixelRatio) / 3),
          },
        } as unknown as MediaTrackConstraints,
      })
      pauseWhileHidden()
      return shared
    } catch {
      return null
    }
  })()
  return pending
}

/** A hidden window has nothing to show through: stop taking frames until it is back. */
const onVisibility = () => shared?.getVideoTracks().forEach((t) => (t.enabled = document.visibilityState === 'visible'))
const pauseWhileHidden = () => {
  document.removeEventListener('visibilitychange', onVisibility)
  document.addEventListener('visibilitychange', onVisibility)
  onVisibility()
}

const release = () => {
  users = Math.max(0, users - 1)
  if (users > 0) return
  void window.bridge?.invoke('glass:protect', false)
  const stream = shared
  pending = null
  shared = null
  document.removeEventListener('visibilitychange', onVisibility)
  stream?.getTracks().forEach((t) => t.stop())
}

// ── The layer ───────────────────────────────────────────────────────────────

export const Backdrop: React.FC<{ kind: 'glass'; host: React.RefObject<HTMLElement | null> }> = ({ kind, host }) => {
  const layer = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [live, setLive] = useState(false)

  // Join the shared capture while mounted.
  useEffect(() => {
    let cancelled = false
    void acquire().then((stream) => {
      if (cancelled || !stream || !video.current) return
      video.current.srcObject = stream
      void video.current.play()
    })
    return () => {
      cancelled = true
      setLive(false)
      release()
    }
  }, [kind])

  // Keep the layer aligned with the surface's place on screen while it
  // animates. Small surfaces (the closed bar, the dock) blur less, so what is
  // behind them stays recognisable instead of smearing into one colour.
  // It follows frame by frame only while the surface moves or resizes, then
  // rests, rather than waking 60 times a second all day.
  useEffect(() => {
    let frame = 0
    let still = 0
    let small: boolean | null = null
    let last = ''
    const follow = () => {
      frame = 0
      const box = host.current?.getBoundingClientRect()
      if (box && layer.current) {
        const key = `${box.left},${box.top},${box.width},${box.height}`
        still = key === last ? still + 1 : 0
        if (key !== last) {
          last = key
          layer.current.style.transform = `translate(${-box.left}px, ${-box.top}px)`
          layer.current.style.width = `${window.screen.width}px`
          layer.current.style.height = `${window.screen.height}px`
        }
        const isSmall = Math.min(box.width, box.height) < 60
        if (isSmall !== small && video.current) {
          small = isSmall
          // Dimmed a touch rather than brightened: a brighter copy of the
          // background is exactly what made the notch vanish into it.
          video.current.style.filter = isSmall ? 'blur(8px) saturate(1.5) brightness(0.85)' : 'blur(16px) saturate(1.6) brightness(0.85)'
        }
      }
      // Half a second without a change: rest until something moves again.
      if (still < 30) frame = requestAnimationFrame(follow)
    }
    const kick = () => {
      still = 0
      if (!frame) frame = requestAnimationFrame(follow)
    }
    follow()
    const observer = new ResizeObserver(kick)
    if (host.current) observer.observe(host.current)
    window.addEventListener('resize', kick)
    // A slow check as well, for a move that resizes nothing (the notch sliding along the top).
    const slow = setInterval(kick, 1000)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', kick)
      clearInterval(slow)
    }
  }, [host])

  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden" style={{ borderRadius: 'inherit' }}>
      <div ref={layer} className="absolute left-0 top-0 origin-top-left">
        <video
          ref={video}
          muted
          playsInline
          onPlaying={() => setLive(true)}
          className="absolute inset-0 h-full w-full object-fill transition-opacity duration-300"
          style={{ opacity: live ? 1 : 0 }}
        />
      </div>
      {/* A smoked tint, so the glass reads as a surface over anything and its
          text stays legible, darker toward the bottom where most text sits. */}
      <div className="absolute inset-0" style={{ background: 'linear-gradient(180deg, rgba(8, 8, 12, 0.34) 0%, rgba(8, 8, 12, 0.5) 100%)' }} />
      {/* A hairline catching the light on the sides and bottom, where the glass
          ends; none on top, which meets the screen's edge. */}
      <div
        className="absolute inset-0"
        style={{
          borderRadius: 'inherit',
          boxShadow: 'inset 1px 0 0 rgba(255,255,255,0.16), inset -1px 0 0 rgba(255,255,255,0.16), inset 0 -1px 0 rgba(255,255,255,0.2)',
        }}
      />
    </div>
  )
}
