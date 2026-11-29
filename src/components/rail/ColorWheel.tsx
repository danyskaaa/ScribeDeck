import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { hexToRgb, rgbToHex } from '../../canvas'

/*
 * HSV colour wheel: hue around the circle, saturation from the centre (white) to the rim, and
 * a brightness slider. Drag anywhere on the disc to pick.
 *
 * Drawn with CSS only, and exact for HSV: a hue `conic-gradient`, a white radial gradient that
 * fades to transparent at the rim (= saturation), and black at (1 − value) opacity on top.
 */

export interface Hsv {
  h: number // 0–360
  s: number // 0–1
  v: number // 0–1
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1))
  }
  return rgbToHex(f(5) * 255, f(3) * 255, f(1) * 255)
}

export function hexToHsv(hex: string): Hsv {
  const [r, g, b] = hexToRgb(hex).map((c) => c / 255)
  const max = Math.max(r, g, b)
  const d = max - Math.min(r, g, b)
  let h = 0
  if (d) {
    if (max === r) h = ((g - b) / d) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
  }
  return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max }
}

const HUES = 'conic-gradient(from 0deg, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)'

export function ColorWheel({
  hex,
  onChange,
  onStart,
  size = 168,
}: {
  hex: string
  onChange: (hex: string) => void
  /** Called when a drag begins (e.g. to make the edited slot the current colour). */
  onStart?: () => void
  size?: number
}) {
  // Keep HSV locally: hue and saturation can't be recovered from grey or black, so a round trip
  // through hex would make the handles jump while dragging brightness down.
  const [hsv, setHsv] = useState<Hsv>(() => hexToHsv(hex))
  const lastEmitted = useRef(hex)
  useEffect(() => {
    if (hex.toLowerCase() !== lastEmitted.current.toLowerCase()) {
      lastEmitted.current = hex
      setHsv(hexToHsv(hex))
    }
  }, [hex])

  const emit = (next: Hsv) => {
    setHsv(next)
    const out = hsvToHex(next)
    lastEmitted.current = out
    onChange(out)
  }

  const discRef = useRef<HTMLDivElement>(null)
  const pickFromDisc = (e: ReactPointerEvent) => {
    const r = discRef.current!.getBoundingClientRect()
    const dx = e.clientX - (r.left + r.width / 2)
    const dy = e.clientY - (r.top + r.height / 2)
    // conic-gradient starts at 12 o'clock and runs clockwise.
    const h = ((Math.atan2(dx, -dy) * 180) / Math.PI + 360) % 360
    const s = Math.min(1, Math.hypot(dx, dy) / (r.width / 2))
    emit({ ...hsv, h, s })
  }

  const barRef = useRef<HTMLDivElement>(null)
  const pickFromBar = (e: ReactPointerEvent) => {
    const r = barRef.current!.getBoundingClientRect()
    const v = 1 - Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
    emit({ ...hsv, v })
  }

  const drag = (pick: (e: ReactPointerEvent) => void) => ({
    onPointerDown: (e: ReactPointerEvent) => {
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      onStart?.()
      pick(e)
    },
    onPointerMove: (e: ReactPointerEvent) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) pick(e)
    },
  })

  const rad = ((hsv.h - 90) * Math.PI) / 180
  const thumbX = 50 + Math.cos(rad) * hsv.s * 50
  const thumbY = 50 + Math.sin(rad) * hsv.s * 50
  const pureHue = hsvToHex({ h: hsv.h, s: hsv.s, v: 1 })
  const current = hsvToHex(hsv)

  return (
    <div className="flex items-stretch justify-center gap-3">
      <div
        ref={discRef}
        role="slider"
        aria-label="Hue and saturation"
        aria-valuetext={`hue ${Math.round(hsv.h)}°, saturation ${Math.round(hsv.s * 100)}%`}
        aria-valuenow={Math.round(hsv.h)}
        tabIndex={0}
        className="relative shrink-0 cursor-crosshair touch-none rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]"
        style={{
          width: size,
          height: size,
          background: `radial-gradient(circle closest-side, #fff, transparent), ${HUES}`,
        }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 15 : 3
          if (e.key === 'ArrowLeft') emit({ ...hsv, h: (hsv.h - step + 360) % 360 })
          else if (e.key === 'ArrowRight') emit({ ...hsv, h: (hsv.h + step) % 360 })
          else if (e.key === 'ArrowUp') emit({ ...hsv, s: Math.min(1, hsv.s + step / 100) })
          else if (e.key === 'ArrowDown') emit({ ...hsv, s: Math.max(0, hsv.s - step / 100) })
          else return
          e.preventDefault()
          e.stopPropagation()
        }}
        {...drag(pickFromDisc)}
      >
        {/* Brightness darkens the whole disc, so it always shows what you'd get. */}
        <div className="pointer-events-none absolute inset-0 rounded-full bg-black" style={{ opacity: 1 - hsv.v }} />
        <div
          className="pointer-events-none absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.35),0_1px_4px_rgb(0_0_0/0.4)]"
          style={{ left: `${thumbX}%`, top: `${thumbY}%`, background: current }}
        />
      </div>

      <div
        ref={barRef}
        role="slider"
        aria-label="Brightness"
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsv.v * 100)}
        tabIndex={0}
        className="relative w-5 shrink-0 cursor-ns-resize touch-none rounded-full shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]"
        style={{ background: `linear-gradient(to bottom, ${pureHue}, #000)` }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.1 : 0.02
          if (e.key === 'ArrowUp') emit({ ...hsv, v: Math.min(1, hsv.v + step) })
          else if (e.key === 'ArrowDown') emit({ ...hsv, v: Math.max(0, hsv.v - step) })
          else return
          e.preventDefault()
          e.stopPropagation()
        }}
        {...drag(pickFromBar)}
      >
        <div
          className="pointer-events-none absolute left-1/2 h-2.5 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.35)]"
          style={{ top: `${(1 - hsv.v) * 100}%`, background: current }}
        />
      </div>
    </div>
  )
}
