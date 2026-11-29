import type { CSSProperties, ReactNode } from 'react'

/*
 * The app's slider: a track with a pill-shaped handle that shows the value inside it, live as
 * it moves, and the unit ("px", "%"…) just right of the track. Underneath it's a native range
 * input (touch, keyboard, screen readers all work as usual) whose own handle is invisible and
 * exactly the pill's size, so the pill sits where the handle is and is what you grab.
 */
export function PillSlider({
  value,
  min,
  max,
  step = 1,
  onChange,
  display,
  widest,
  unit,
  label,
  valueText,
  track,
  disabled = false,
  className = '',
  after,
  reserveUnit,
}: {
  /** In the slider's own scale (may differ from what's shown, e.g. a logarithmic thickness). */
  value: number
  min: number
  max: number
  step?: number
  onChange: (v: number) => void
  /** What the pill shows. */
  display: string
  /** The longest thing it can show (sizes the pill once, so it doesn't jump as digits change). */
  widest: string
  /** The unit, right of the track. */
  unit?: string
  /** For screen readers: what it sets, and the value in words. */
  label: string
  valueText?: string
  /** The track's background (a gradient for colour and opacity sliders). */
  track?: string
  disabled?: boolean
  className?: string
  /** Anything after the unit (e.g. a reset button). Keep its size fixed: see `reserveUnit`. */
  after?: ReactNode
  /**
   * Keep room for this unit even while none is shown (e.g. "%" that goes away at "Auto"), so
   * the track never changes length under the finger (which made the value jump back and forth).
   */
  reserveUnit?: string
}) {
  const pill = pillWidth(widest)
  const f = max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0
  return (
    // The track's box keeps 4 px clear on each side and the unit 8 px further on, so the pill
    // (grown a little while held, with its ring) never meets the unit or anything beside it.
    <div className={`flex min-w-0 items-center gap-2 ${className}`}>
      <div className="relative h-7 min-w-0 flex-1">
        <div className="absolute inset-y-0 left-1 right-1">
          <input
            type="range"
            min={min}
            max={max}
            step={step}
            value={value}
            disabled={disabled}
            aria-label={label}
            aria-valuetext={valueText ?? `${display}${unit ? ` ${unit}` : ''}`}
            className="cf-pill-range absolute inset-0 w-full"
            style={{ '--pill-w': `${pill}px`, ...(track ? { '--cf-track': track } : {}) } as CSSProperties}
            onKeyDown={(e) => e.stopPropagation()}
            onChange={(e) => onChange(Number(e.target.value))}
          />
          {/* The filled part of the track (plain tracks only: a gradient one shows its own scale). */}
          {!track && (
            <span
              aria-hidden
              className="cf-pill-fill"
              style={{ clipPath: `inset(0 calc(${1 - f} * (100% - ${pill}px) + ${pill / 2}px) 0 0 round 999px)` }}
            />
          )}
          {/* The handle: where the native one is (same width), with the value in it; moved on a
              layer as wide as its travel, by a transform. */}
          <span aria-hidden className="cf-pill-rail" style={{ width: `calc(100% - ${pill}px)`, transform: `translateX(${f * 100}%)` }}>
            <span className="cf-pill" style={{ width: pill }}>
              {display}
            </span>
          </span>
        </div>
      </div>
      {(unit || reserveUnit) && (
        <span className="relative min-w-[1.25rem] shrink-0 text-[11px] text-[var(--color-text-3)]">
          {/* The widest unit, invisible, holds the room; the one shown sits over it. */}
          {reserveUnit && <span className="invisible">{reserveUnit}</span>}
          {unit && <span className={reserveUnit ? 'absolute inset-y-0 left-0' : ''}>{unit}</span>}
        </span>
      )}
      {after}
    </div>
  )
}

/** A pill wide enough for `text` (11 px tabular digits) with a little room each side. */
export function pillWidth(text: string): number {
  return Math.max(30, Math.ceil(text.length * 6.8 + 16))
}
