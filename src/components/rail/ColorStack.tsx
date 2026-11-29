import { useRef, type ReactNode } from 'react'
import { useEditor } from '../../canvas'
import { useFlip } from '../../hooks/useFlip'
import { RailItem } from './primitives'

const SLOTS = 4

/**
 * Current-color indicator with up to 4 recent colors stacked above it, all the same size.
 * When the colour mixer closes with a new colour, the previous one joins the tray (FLIP animation).
 * Nothing in the stack moves while the mixer is open.
 * Empty slots keep their space, so the rail doesn't jump as history fills.
 */
export function ColorStack({
  current,
  recent,
  hex,
  open,
  popover,
  onToggle,
  onPickRecent,
}: {
  current: string | null
  /** Most recent first. */
  recent: string[]
  hex: (c: string) => string
  open: boolean
  popover: ReactNode
  onToggle: () => void
  /** A recent colour was tapped (it becomes current, and moves to the front of the history). */
  onPickRecent: (color: string) => void
}) {
  const editor = useEditor()
  const ref = useRef<HTMLDivElement>(null)
  const tray = recent.slice(0, SLOTS)
  // Top to bottom: oldest … newest, then the current color.
  const ordered = [...tray].reverse()
  // Animate only when the tray itself changes (a colour was recorded). The live colour is not
  // part of the key, so dragging across the colour wheel never moves or re-animates anything.
  useFlip(ref, ordered.join(','))

  return (
    <div ref={ref} className="flex shrink-0 flex-col items-center gap-1" aria-label="Colors">
      {Array.from({ length: SLOTS - ordered.length }, (_, i) => (
        <div key={`empty-${i}`} className="grid size-9 place-items-center" aria-hidden>
          <span className="size-6 rounded-full border border-dashed border-[var(--color-divider)]" />
        </div>
      ))}

      {ordered.map((c) => (
        <Swatch
          key={c}
          flipKey={c}
          color={hex(c)}
          label={`Recent color: ${c}`}
          onClick={() => {
            editor.setStyle({ color: c })
            onPickRecent(c)
          }}
        />
      ))}

      {/* Stable React key: the popover lives here and must not remount when the color changes.
          Only the swatch button carries the FLIP key, so the animation never moves the popover. */}
      <RailItem open={open} popover={popover}>
        <Swatch
          flipKey="current"
          color={current ? hex(current) : null}
          label="Color"
          current
          expanded={open}
          onClick={onToggle}
        />
      </RailItem>
    </div>
  )
}

function Swatch({
  flipKey,
  color,
  label,
  current = false,
  expanded,
  onClick,
}: {
  flipKey: string
  color: string | null
  label: string
  current?: boolean
  expanded?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      data-flip={flipKey}
      title={label}
      aria-label={label}
      aria-expanded={expanded}
      aria-haspopup={current || undefined}
      onClick={onClick}
      className={`grid size-9 place-items-center rounded-full transition-transform hover:scale-105 active:scale-95
        ${expanded ? 'ring-2 ring-[var(--color-selected)]' : ''}`}
    >
      <span
        className={`size-6 rounded-full ${
          current
            ? 'shadow-[inset_0_0_0_1.5px_rgb(0_0_0/0.15),0_0_0_2px_var(--color-panel),0_0_0_3.5px_var(--color-text-1)]'
            : 'shadow-[inset_0_0_0_1.5px_rgb(0_0_0/0.15)]'
        }`}
        style={{ background: color ?? 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)' }}
      />
    </button>
  )
}
