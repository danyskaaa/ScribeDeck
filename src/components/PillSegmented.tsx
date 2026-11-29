import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

/*
 * The one segmented control for every menu (texture, alignment, pin position, line style, fill
 * style…): a pill-shaped track with pill-shaped options, and a highlight pill that slides from
 * the option that was picked to the one tapped. It stretches on the way: its leading edge sets
 * off first and the trailing edge catches up (a short morph), then it settles.
 */

export type PillOption<T extends string> = { value: T; label: string; icon?: ReactNode; title?: string }

/**
 * How the highlight moves: on M3's default spatial spring (damped: it settles with a hint of
 * overshoot, index.css --m3-spring), the leading edge at once and the trailing one a moment
 * later, so the pill stretches a little on the way and closes up as it lands.
 */
export const PILL_MS = 420
export const PILL_LAG_MS = 50
const EASE = 'var(--m3-spring)'
/** The track's inset round the options, equal on every side (px). */
export const SEG_PAD = 3

/** The highlight's edges' transitions for a move from `from` to `to` (their left edges, px). */
export function pillTransition(from: number | null, to: number): string {
  if (from === null || from === to) return `left ${PILL_MS}ms ${EASE}, right ${PILL_MS}ms ${EASE}`
  const right = to > from // moving right: the right edge leads
  const lead = `${PILL_MS}ms ${EASE}`
  const lag = `${PILL_MS}ms ${EASE} ${PILL_LAG_MS}ms`
  return right ? `left ${lag}, right ${lead}` : `left ${lead}, right ${lag}`
}

export function PillSegmented<T extends string>({
  label,
  options,
  value,
  onPick,
  className = '',
  height = 'h-7',
}: {
  label: string
  options: readonly PillOption<T>[]
  /** The option picked (null: none, e.g. a mixed selection). */
  value: T | null
  onPick: (v: T) => void
  className?: string
  height?: string
}) {
  const track = useRef<HTMLDivElement>(null)
  const buttons = useRef(new Map<T, HTMLButtonElement>())
  const [pill, setPill] = useState<{ left: number; right: number; transition: string } | null>(null)
  const last = useRef<number | null>(null)
  const lastRight = useRef<number | null>(null)

  useLayoutEffect(() => {
    const el = track.current
    const place = (animate: boolean) => {
      const b = value === null ? undefined : buttons.current.get(value)
      if (!el || !b) {
        last.current = null
        setPill(null)
        return
      }
      const left = b.offsetLeft
      const right = el.clientWidth - (b.offsetLeft + b.offsetWidth)
      // A resize that moved nothing (the observer's first call) leaves a slide running.
      if (!animate && last.current === left && lastRight.current === right) return
      lastRight.current = right
      const transition = animate ? pillTransition(last.current, left) : 'none'
      last.current = left
      setPill((p) => (p && p.left === left && p.right === right && p.transition === transition ? p : { left, right, transition }))
    }
    place(last.current !== null)
    // The menu changes width (fonts load, it reflows): follow without animating.
    const ro = new ResizeObserver(() => place(false))
    if (el) ro.observe(el)
    for (const b of buttons.current.values()) ro.observe(b)
    return () => ro.disconnect()
  }, [value, options.length])

  return (
    // The track's inset is the same on all four sides (SEG_PAD), and the options sit edge to edge
    // inside it, so the highlight pill has exactly that inset all round and its content is centred.
    <div
      ref={track}
      role="radiogroup"
      aria-label={label}
      className={`cf-seg relative flex min-w-0 rounded-full shadow-[inset_0_0_0_1px_var(--color-outline)] ${className}`}
      style={{ padding: SEG_PAD }}
    >
      <span
        aria-hidden
        className="cf-seg-pill pointer-events-none absolute rounded-full bg-[var(--color-selected-container)]"
        style={pill ? { top: SEG_PAD, bottom: SEG_PAD, left: pill.left, right: pill.right, transition: pill.transition } : { top: SEG_PAD, bottom: SEG_PAD, opacity: 0 }}
      />
      {options.map((o) => {
        const on = o.value === value
        return (
          <button
            key={o.value}
            ref={(b) => {
              if (b) buttons.current.set(o.value, b)
              else buttons.current.delete(o.value)
            }}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={o.icon ? o.label : undefined}
            title={o.title ?? o.label}
            onClick={() => onPick(o.value)}
            className={`relative flex ${height} min-w-0 flex-1 items-center justify-center rounded-full px-1.5 text-[11px] font-medium leading-none transition-colors duration-200
              ${on ? 'cf-seg-on font-semibold text-[var(--color-on-selected-container)]' : 'text-[var(--color-text-3)] hover:text-[var(--color-text-1)]'}`}
          >
            {o.icon ? <span className="grid place-items-center [&>svg]:block">{o.icon}</span> : <span className="truncate">{o.label}</span>}
          </button>
        )
      })}
    </div>
  )
}
