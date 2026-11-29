import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { Icon as AppIcon } from '../icons'
import { Presence } from '../Presence'

/** Round icon button used on the rail and inside popovers. */
export function RailButton({
  label,
  active = false,
  expanded,
  hasMenu = false,
  disabled = false,
  onClick,
  children,
}: {
  label: string
  disabled?: boolean
  active?: boolean
  expanded?: boolean
  /** Shows a small corner mark meaning "this opens a menu". */
  hasMenu?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      aria-expanded={expanded}
      aria-haspopup={hasMenu || undefined}
      disabled={disabled}
      onClick={onClick}
      // cf-toggle (index.css): round, and when selected a secondaryContainer rounded square.
      // (Phones: 40 px, a full touch target; the rail's padding shrinks to match.)
      className={`cf-toggle relative grid size-9 shrink-0 place-items-center max-sm:size-10
        disabled:pointer-events-none disabled:opacity-35
        ${active
          ? ''
          : expanded
            ? 'bg-[var(--color-muted-2)]'
            : ''}`}
    >
      {children}
      {hasMenu && (
        <svg className="absolute right-1 bottom-1 opacity-50" width="5" height="5" viewBox="0 0 5 5" aria-hidden>
          <path d="M5 0v5H0z" fill="currentColor" />
        </svg>
      )}
    </button>
  )
}

export function Icon({ icon, label }: { icon: string; label: string }) {
  return <AppIcon icon={icon} label={label} />
}

const AnchorContext = createContext<RefObject<HTMLDivElement | null> | null>(null)

/** A rail slot: a button plus its popover. The popover is anchored to this slot. */
export function RailItem({ open, popover, children }: { open: boolean; popover: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  return (
    <div ref={ref} className="relative shrink-0">
      <AnchorContext.Provider value={ref}>
        {children}
        <Presence open={open}>{popover}</Presence>
      </AnchorContext.Provider>
    </div>
  )
}

const GAP = 12
/** Screen margin every popover keeps (px). */
const EDGE = 12
/** Narrowest useful popover. With less room than this beside the rail, it may overlap the rail. */
const MIN_ROOM = 260

/**
 * Popover to the right of its rail slot, centred on it vertically. It always stays fully on
 * screen, which matters on phones:
 *  - its width is capped at the room to the right of the rail, so wrapping content (like the
 *    color popover's RGB mixer) moves below instead of running off the right edge. If even
 *    MIN_ROOM doesn't fit there, it may use the whole width and slide left over the rail;
 *  - its height is capped at the window, and it scrolls inside if needed.
 * It uses fixed positioning, so it isn't clipped by the scrollable rail. It sizes to its
 * content (`w-max`), not to the narrow rail column.
 */
export function Popover({ children, className = '' }: { children: ReactNode; className?: string }) {
  const anchor = useContext(AnchorContext)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    const a = anchor?.current
    if (!el || !a) return
    const place = () => {
      const r = a.getBoundingClientRect()
      const vw = window.innerWidth
      const vh = window.innerHeight
      const preferredLeft = r.right + GAP
      const roomRight = vw - preferredLeft - EDGE
      // Size limits first (they change the measured size), then position.
      el.style.maxWidth = `${Math.max(roomRight >= MIN_ROOM ? roomRight : vw - 2 * EDGE, 0)}px`
      el.style.maxHeight = `${Math.max(vh - 2 * EDGE, 0)}px`
      const w = el.offsetWidth
      const h = el.offsetHeight
      const left = Math.max(Math.min(preferredLeft, vw - w - EDGE), EDGE)
      const top = Math.max(Math.min(r.top + r.height / 2 - h / 2, vh - h - EDGE), EDGE)
      // Fixed positioning is relative to the viewport (no transformed or contained ancestors).
      setPos((p) => (p && p.top === top && p.left === left ? p : { top, left }))
    }
    place()
    const ro = new ResizeObserver(place)
    ro.observe(el)
    window.addEventListener('resize', place)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [anchor])

  return (
    <div
      ref={ref}
      role="dialog"
      style={{ position: 'fixed', top: pos?.top ?? 0, left: pos?.left ?? 0, visibility: pos ? 'visible' : 'hidden' }}
      className={`cf-scroll z-10 w-max overflow-y-auto rounded-2xl p-3
        bg-[var(--color-panel)] text-[var(--color-text-1)] shadow-[var(--shadow-3)]
        cf-enter origin-left ${className}`}
    >
      {children}
    </div>
  )
}

/** Titled block. Stacked sections are spaced apart; side-by-side ones pass `className="mt-0!"`. */
export function Section({
  title,
  aside,
  className = '',
  children,
}: {
  title: string
  aside?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section className={`[&+&]:mt-3 ${className}`}>
      <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium uppercase tracking-wide text-[var(--color-text-3)]">
        <span>{title}</span>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** Labelled row with an icon, used in list menus (brushes, line styles, eraser actions). */
export function MenuRow({
  icon,
  label,
  hint,
  title,
  active = false,
  danger = false,
  onClick,
}: {
  icon?: ReactNode
  label: string
  hint?: string
  title?: string
  active?: boolean
  danger?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={active}
      title={title}
      onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm transition-colors
        ${active ? 'bg-[var(--color-selected-container)] font-medium text-[var(--color-on-selected-container)]' : ''}
        ${danger ? 'text-[var(--color-warn)]' : ''}`}
    >
      {icon && <span className="grid size-5 shrink-0 place-items-center">{icon}</span>}
      <span className="flex-1">{label}</span>
      {hint && <kbd className="font-sans text-[11px] text-[var(--color-text-3)]">{hint}</kbd>}
    </button>
  )
}

export function ColorDot({
  color,
  label,
  active,
  onClick,
  size = 'md',
}: {
  color: string
  label: string
  active: boolean
  onClick: () => void
  size?: 'md' | 'lg'
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={`Color: ${label}`}
      aria-pressed={active}
      onClick={onClick}
      className={`${size === 'lg' ? 'size-7' : 'size-6'} shrink-0 rounded-full transition-transform hover:scale-110
        ring-offset-2 ring-offset-[var(--color-panel)] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]
        ${active ? 'ring-2 ring-[var(--color-text-1)]' : ''}`}
      style={{ background: color }}
    />
  )
}

export function RailDivider() {
  return <div className="my-0.5 h-px w-6 shrink-0 bg-[var(--color-divider)]" />
}
