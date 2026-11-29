import { useLayoutEffect, useRef, useState } from 'react'
import { PadTapGestures } from '../lib/padGestures'

/*
 * A drawing pad for dialogs (the handwriting font creator, handwriting calibration), with the
 * main canvas's input rules: only the stylus (or a mouse) draws, smoothed a little and thicker
 * pressed harder; fingers never draw: a two-finger tap is Undo, a one-finger double tap (or a
 * three-finger tap) Redo (lib/padGestures.ts).
 *
 * The pad has its own units (`width` × `height`; y down, or up from `top` when `yUp`). Event
 * positions go through the canvas's box as it is at that moment (getBoundingClientRect every
 * time), so the ink is under the pen tip even while a dialog is still scaling in; the bitmap
 * follows the pad's layout size, re-checked after mount and when an entrance animation ends.
 */

export interface PadStroke {
  points: number[]
  widths: number[]
}

export interface PadColors {
  text: string
  sub: string
  accent: string
}

export function InkPad({
  width,
  height,
  top = 0,
  yUp = false,
  strokes,
  ink,
  onStroke,
  onUndo,
  onRedo,
  paint,
  label,
  className = '',
}: {
  width: number
  height: number
  top?: number
  yUp?: boolean
  strokes: readonly PadStroke[]
  ink: number
  onStroke: (s: PadStroke) => void
  onUndo: () => void
  onRedo: () => void
  /** Draws what's under the ink (guide lines, an example…); `toPx` maps pad units to pixels. */
  paint?: (g: CanvasRenderingContext2D, toPx: (x: number, y: number) => { x: number; y: number }, k: number, size: { w: number; h: number }, c: PadColors) => void
  label: string
  className?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const live = useRef<{ id: number; stroke: PadStroke } | null>(null)
  const smooth = useRef<{ x: number; y: number } | null>(null)
  const actions = useRef({ onUndo, onRedo })
  actions.current = { onUndo, onRedo }
  const [gestures] = useState(() => new PadTapGestures((t) => (t === 'undo' ? actions.current.onUndo() : actions.current.onRedo())))

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    // Layout size (clientWidth / clientHeight): not shrunk by a dialog's entrance scale.
    const measure = () => setSize((s) => (s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight }))
    measure()
    const raf = requestAnimationFrame(measure)
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    const dialog = el.closest('[role="dialog"]')
    dialog?.addEventListener('animationend', measure)
    window.addEventListener('resize', measure)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      dialog?.removeEventListener('animationend', measure)
      window.removeEventListener('resize', measure)
    }
  }, [])

  const k = size.w / width
  const toPx = (x: number, y: number) => ({ x: x * k, y: (yUp ? top - y : y - top) * k })

  const draw = () => {
    const c = canvas.current
    if (!c || !size.w) return
    const dpr = Math.min(window.devicePixelRatio || 1, 3)
    if (c.width !== Math.round(size.w * dpr) || c.height !== Math.round(size.h * dpr)) {
      c.width = Math.round(size.w * dpr)
      c.height = Math.round(size.h * dpr)
    }
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, size.w, size.h)
    const css = getComputedStyle(c)
    const colors = {
      text: css.getPropertyValue('--color-text-1').trim() || '#1f1f1f',
      sub: css.getPropertyValue('--color-text-3').trim() || '#444',
      accent: css.getPropertyValue('--color-selected').trim() || '#0b57d0',
    }
    g.save()
    paint?.(g, toPx, k, size, colors)
    g.restore()
    g.fillStyle = colors.text
    g.strokeStyle = colors.text
    g.lineCap = 'round'
    g.lineJoin = 'round'
    for (const s of live.current ? [...strokes, live.current.stroke] : strokes) {
      const n = s.points.length / 2
      for (let i = 0; i < n; i++) {
        const p = toPx(s.points[i * 2], s.points[i * 2 + 1])
        if (i === 0) {
          g.beginPath()
          g.arc(p.x, p.y, (s.widths[0] * k) / 2, 0, Math.PI * 2)
          g.fill()
          continue
        }
        const q = toPx(s.points[i * 2 - 2], s.points[i * 2 - 1])
        g.lineWidth = ((s.widths[i - 1] + s.widths[i]) / 2) * k
        g.beginPath()
        g.moveTo(q.x, q.y)
        g.lineTo(p.x, p.y)
        g.stroke()
      }
    }
  }
  useLayoutEffect(draw)

  /** The event's point in pad units, through the canvas's box as it is right now (any CSS scale). */
  const fromEvent = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect()
    const fy = ((e.clientY - r.top) / (r.height || 1)) * height
    return { x: ((e.clientX - r.left) / (r.width || 1)) * width, y: yUp ? top - fy : top + fy }
  }
  const widthOf = (e: PointerEvent | React.PointerEvent) => (e.pointerType === 'pen' && e.pressure > 0 ? ink * (0.55 + 0.9 * e.pressure) : ink)
  const step = width / 360
  const add = (e: PointerEvent | React.PointerEvent) => {
    const s = live.current?.stroke
    if (!s) return
    const raw = fromEvent(e)
    // A little smoothing (the hand's tremor), and no points closer than a small step.
    const prev = smooth.current ?? raw
    const p = { x: prev.x + (raw.x - prev.x) * 0.55, y: prev.y + (raw.y - prev.y) * 0.55 }
    smooth.current = p
    const n = s.points.length
    if (n && Math.hypot(p.x - s.points[n - 2], p.y - s.points[n - 1]) < step) return
    s.points.push(Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10)
    s.widths.push(Math.round(widthOf(e) * 10) / 10)
  }
  const size0 = (e: React.PointerEvent) => Math.max(e.width || 0, e.height || 0)

  return (
    <div
      ref={box}
      className={`relative w-full overflow-hidden rounded-2xl bg-[var(--color-surface-lowest)] shadow-[0_0_0_1px_var(--color-divider)] ${className}`}
      style={{ aspectRatio: `${width} / ${height}` }}
    >
      <canvas
        ref={canvas}
        aria-label={label}
        className="absolute inset-0 size-full touch-none"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          if (e.pointerType === 'touch') {
            // Fingers never draw: only taps (Undo / Redo).
            gestures.down(e.pointerId, e.clientX, e.clientY, size0(e), e.timeStamp)
            return
          }
          if (live.current) return
          gestures.pen(true)
          const p = fromEvent(e)
          smooth.current = p
          live.current = { id: e.pointerId, stroke: { points: [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10], widths: [Math.round(widthOf(e) * 10) / 10] } }
          draw()
        }}
        onPointerMove={(e) => {
          if (e.pointerType === 'touch') return gestures.move(e.pointerId, e.clientX, e.clientY, size0(e))
          if (live.current?.id !== e.pointerId) return
          const events = e.nativeEvent.getCoalescedEvents?.() ?? []
          for (const ev of events.length ? events : [e.nativeEvent]) add(ev)
          draw()
        }}
        onPointerUp={(e) => {
          if (e.pointerType === 'touch') return gestures.up(e.pointerId, e.timeStamp)
          if (live.current?.id !== e.pointerId) return
          // Lifted: finger taps work again at once.
          gestures.pen(false)
          add(e)
          const s = live.current.stroke
          live.current = null
          smooth.current = null
          onStroke(s)
        }}
        onPointerCancel={(e) => {
          if (e.pointerType === 'touch') return gestures.up(e.pointerId, e.timeStamp, true)
          if (live.current?.id !== e.pointerId) return
          gestures.pen(false)
          live.current = null
          draw()
        }}
      />
    </div>
  )
}
