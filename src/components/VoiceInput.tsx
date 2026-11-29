import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useThemeToggle } from '../hooks/useThemeToggle'
import { useVoiceState, voice, voiceLevel, type VoiceAnchor, type VoicePhase } from '../lib/voice'
import { place } from './voicePlacement'

/*
 * The voice input indicator: a compact pill right beside the microphone button that started
 * it. Inside, a small Gemini-style aurora (flowing, blurred colour waves that swell with your
 * voice), the words as they're recognised, and Done / Cancel. Colours follow the theme:
 * luminous light on dark, airy pastels on light.
 */

/** Wave colours (hue stops), back to front. */
const PALETTES = {
  dark: [
    ['#1f6bff', '#7b5cff'],
    ['#8e5cff', '#ff5ca8'],
    ['#00c2ff', '#4f7bff'],
    ['#ff7a59', '#ffb347'],
  ],
  light: [
    ['#5b8cff', '#a07bff'],
    ['#b47bff', '#ff7cb8'],
    ['#4fc8ff', '#7a9dff'],
    ['#ff9a7a', '#ffc46b'],
  ],
}


export function VoiceInput() {
  const state = useVoiceState()
  const { isDark } = useThemeToggle()
  if (!state) return null
  return <Pill phase={state.phase} text={state.text} error={state.error} label={state.label} anchor={state.anchor} dark={isDark} />
}

function Pill({
  phase,
  text,
  error,
  label,
  anchor,
  dark,
}: {
  phase: VoicePhase
  text: string
  error: string | null
  label: string
  anchor: VoiceAnchor | null
  dark: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  // Escape cancels, Enter finishes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') voice.cancel()
      else if (e.key === 'Enter') voice.stop()
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // Placed beside the button; re-placed as it grows with the words, and on resize.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => setPos(place(anchor, el.offsetWidth, el.offsetHeight))
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [anchor, text, error, phase])

  const listening = phase === 'listening' || phase === 'starting'
  const message = phase === 'error' ? error : text || (phase === 'starting' ? 'Starting…' : 'Listening…')
  return (
    <div
      ref={ref}
      data-cf-ui
      role="status"
      aria-live="polite"
      aria-label={label ? `Voice input: ${label}` : 'Voice input'}
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
      className="fixed z-40 flex w-[min(17.5rem,calc(100vw-1rem))] items-center gap-2 rounded-full py-1.5 pr-1.5 pl-1.5
        bg-[var(--color-panel)] text-[var(--color-text-1)] shadow-[var(--shadow-3)] animate-[cf-voice-in_300ms_var(--m3-emph-decel)_both]"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <Aurora dark={dark} phase={phase} />
      <p
        className={`min-w-0 flex-1 text-[13px] leading-tight ${text || phase === 'error' ? '' : 'text-[var(--color-text-3)]'}
          ${phase === 'error' ? 'line-clamp-2 text-[var(--color-warn)]' : 'line-clamp-2'}`}
        dir="auto"
      >
        {/* The newest words matter most: long dictation shows its end. */}
        {message && message.length > 90 && phase !== 'error' ? `…${message.slice(-88)}` : message}
      </p>
      {phase === 'error' ? (
        <RoundButton label="Try again" accent onClick={() => voice.retry()}>
          <path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5" />
        </RoundButton>
      ) : (
        <RoundButton label="Done" accent disabled={!listening || phase === 'starting'} onClick={() => voice.stop()}>
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </RoundButton>
      )}
      <RoundButton label="Cancel" onClick={() => voice.cancel()}>
        <path d="M6 6l12 12M18 6L6 18" />
      </RoundButton>
    </div>
  )
}

function RoundButton({
  label,
  accent = false,
  disabled = false,
  onClick,
  children,
}: {
  label: string
  accent?: boolean
  disabled?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`grid size-8 shrink-0 place-items-center rounded-full transition-colors disabled:opacity-40
        ${accent ? 'bg-[var(--color-selected)] text-[var(--color-selected-contrast)]' : 'bg-[var(--color-surface-high)]'}`}
    >
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
    </button>
  )
}

/**
 * The aurora, pill-sized: layered sine waves (each a sum of a few, drifting at its own speed)
 * filled with a gradient and blurred into glowing light inside a small capsule. Loudness lifts
 * and steepens them, smoothed so they move like liquid rather than flicker; quiet, they
 * breathe gently. Done settles them; an error dims them.
 */
function Aurora({ dark, phase }: { dark: boolean; phase: VoicePhase }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const phaseRef = useRef(phase)
  phaseRef.current = phase
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const palette = dark ? PALETTES.dark : PALETTES.light
    const dpr = Math.min(window.devicePixelRatio || 1, 3)
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    canvas.width = Math.max(1, Math.round(w * dpr))
    canvas.height = Math.max(1, Math.round(h * dpr))
    let raf = 0
    let smooth = 0
    let intro = 0
    const start = performance.now()
    const draw = (now: number) => {
      const t = (now - start) / 1000
      const ph = phaseRef.current
      intro = Math.min(1, intro + 0.06)
      const target = ph === 'listening' ? voiceLevel() : ph === 'starting' ? 0.15 : 0
      smooth += (target - smooth) * (target > smooth ? 0.35 : 0.1)
      const calm = ph === 'error' ? 0.35 : ph === 'done' ? 0.6 : 1
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      // A soft base glow so it never looks empty.
      ctx.globalCompositeOperation = 'source-over'
      ctx.filter = 'none'
      ctx.fillStyle = dark ? 'rgba(80, 90, 255, 0.10)' : 'rgba(110, 130, 255, 0.10)'
      ctx.fillRect(0, 0, w, h)
      ctx.globalCompositeOperation = dark ? 'lighter' : 'source-over'
      ctx.filter = 'blur(4px)'
      palette.forEach(([a, b], i) => {
        const base = h * (0.18 + i * 0.07)
        const lift = (0.22 + smooth * 0.75) * h * calm * (1 - i * 0.1)
        const speed = 0.6 + i * 0.25
        const grad = ctx.createLinearGradient(0, 0, w, 0)
        grad.addColorStop(0, a)
        grad.addColorStop(0.5 + 0.3 * Math.sin(t * 0.6 + i), b)
        grad.addColorStop(1, a)
        ctx.globalAlpha = (dark ? 0.6 : 0.55) * intro
        ctx.fillStyle = grad
        ctx.beginPath()
        ctx.moveTo(-6, h + 6)
        const steps = 24
        for (let k = 0; k <= steps; k++) {
          const x = (k / steps) * (w + 12) - 6
          const u = x / Math.max(w, 1)
          const y =
            Math.sin(u * 6 + t * speed * 2.4 + i * 1.7) * 0.5 +
            Math.sin(u * 11 - t * speed * 1.7 + i) * 0.3 * (0.5 + smooth) +
            Math.sin(u * 2.7 + t * speed + i * 2.4) * 0.4
          const hump = 0.6 + 0.4 * Math.sin(Math.PI * Math.min(1, Math.max(0, u)))
          ctx.lineTo(x, h - (base + lift * hump * (0.7 + 0.3 * y)) * intro)
        }
        ctx.lineTo(w + 6, h + 6)
        ctx.closePath()
        ctx.fill()
      })
      ctx.filter = 'none'
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'source-over'
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [dark])
  return (
    <span aria-hidden className="relative h-9 w-14 shrink-0 overflow-hidden rounded-full bg-[var(--color-muted-1)]">
      <canvas ref={ref} className="absolute inset-0 block size-full" />
      {/* A small mic glyph over the light, so it reads as "listening". */}
      <svg viewBox="0 0 24 24" className="absolute top-1/2 left-1/2 size-4 -translate-1/2 text-white drop-shadow-[0_1px_2px_rgb(0_0_0/0.45)]" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden>
        <rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" stroke="none" />
        <path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21" />
      </svg>
    </span>
  )
}
