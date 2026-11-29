import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { hexToRgb, rgbToHex, useEditor, useEditorValue } from '../canvas'
import { Icon } from './icons'
import { channelPercent, placePanel, type PanelSide } from '../lib/colorPanel'
import { PillSlider } from './PillSlider'
import { ColorWheel } from './rail/ColorWheel'

/*
 * Custom colours: a button of its own, set apart to the right of a menu's preset colour circles.
 * Tapping it slides out a panel centred on the menu (beside it, to the right or else the left;
 * beneath or above it when neither side has room) with a colour wheel,
 * the hex code, an eyedropper (pick any colour already on the canvas) and red / green / blue
 * sliders; every change applies at once (the stroke, the
 * fill, the object, whatever that row colours). Tap the button again to close it. One panel is
 * open at a time: opening another closes the first.
 */

/** Which custom-colour panel is open (its button's id), app-wide. */
let openId: string | null = null
const listeners = new Set<() => void>()
const setOpen = (id: string | null) => {
  openId = id
  for (const l of listeners) l()
}
const useOpenId = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => openId,
  )

/** Close whatever custom-colour panel is open (e.g. when its menu closes). */
export const closeCustomColor = () => setOpen(null)

/**
 * The custom-colour button (a colour-wheel circle), and its panel when open. `hex` is the
 * colour now; `onChange(hex, merge)` applies one (`merge` groups a whole drag into one undo
 * step). `active`: the colour now isn't one of the presets beside it.
 */
export function CustomColorButton({
  hex,
  onChange,
  label,
  active = false,
  title = 'Custom colour',
  onEyedrop,
}: {
  hex: string
  onChange: (hex: string, merge?: string) => void
  label: string
  active?: boolean
  title?: string
  /** The panel's eyedropper, when it should do something else than hand the colour to `onChange`. */
  onEyedrop?: () => void
}) {
  const id = useId()
  const open = useOpenId() === id
  const ref = useRef<HTMLButtonElement>(null)
  // Its panel closes with the button (the menu went away).
  useEffect(() => () => {
    if (openId === id) setOpen(null)
  }, [id])
  return (
    <>
      <button
        ref={ref}
        type="button"
        title={title}
        aria-label={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(open ? null : id)}
        className={`relative size-6 shrink-0 rounded-full ring-offset-2 ring-offset-[var(--color-panel)] transition-shadow ${open || active ? 'ring-2 ring-[var(--color-selected)]' : ''}`}
        style={{ background: 'conic-gradient(#f33, #ff3, #3f3, #3ff, #33f, #f3f, #f33)' }}
      >
        {/* The colour now, as a dot in the middle when it's a custom one. */}
        {active && <span aria-hidden className="absolute inset-[7px] rounded-full shadow-[0_0_0_1.5px_#fff]" style={{ background: hex }} />}
      </button>
      {open && createPortal(<CustomColorPanel trigger={ref} title={title} hex={hex} onChange={onChange} onEyedrop={onEyedrop} onClose={() => setOpen(null)} />, document.body)}
    </>
  )
}

/**
 * A colour row: the preset circles (wrapping as needed), then a divider and the custom-colour
 * button on its own at the right end, never mixed in among the presets.
 */
export function SwatchesWithCustom({ children, custom, gap = 'gap-1.5' }: { children: ReactNode; custom: ReactNode; gap?: string }) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <div className={`flex min-w-0 flex-1 flex-wrap items-center ${gap}`}>{children}</div>
      <span aria-hidden className="h-6 w-px shrink-0 bg-[var(--color-divider)]" />
      {custom}
    </div>
  )
}

/** Panel width (px). */
const PANEL_W = 236

function CustomColorPanel({
  trigger,
  title,
  hex,
  onChange,
  onEyedrop,
  onClose,
}: {
  trigger: React.RefObject<HTMLButtonElement | null>
  title: string
  hex: string
  onChange: (hex: string, merge?: string) => void
  onEyedrop?: () => void
  onClose: () => void
}) {
  const editor = useEditor()
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; side: PanelSide } | null>(null)

  // Beside the menu the button is in, following it (menus move with the canvas and the selection).
  useLayoutEffect(() => {
    let raf = 0
    const place = () => {
      const btn = trigger.current
      const panel = ref.current
      if (!btn || !panel) return
      const menu = (btn.closest('[data-cf-color-host]') ?? btn.closest('[role="dialog"], [role="toolbar"]') ?? btn) as HTMLElement
      const next = placePanel(menu.getBoundingClientRect(), PANEL_W, panel.offsetHeight, window.innerWidth, window.innerHeight)
      setPos((p) => (p && p.left === next.left && p.top === next.top && p.side === next.side ? p : next))
      raf = requestAnimationFrame(place)
    }
    place()
    return () => cancelAnimationFrame(raf)
  }, [trigger])

  // Escape closes it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      // Escape while picking just puts the eyedropper away.
      if (editor.pickingColor) editor.endEyedropper()
      else onClose()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose, editor])

  return (
    <div
      ref={ref}
      data-cf-ui
      role="dialog"
      aria-label={title}
      className="fixed z-[55] flex flex-col gap-2.5 rounded-2xl bg-[var(--color-panel)] p-3 text-[var(--color-text-1)] shadow-[var(--shadow-3)]"
      style={{
        width: PANEL_W,
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        visibility: pos ? 'visible' : 'hidden',
        animation: `cf-flyout-${pos?.side ?? 'right'} 280ms var(--m3-emph-decel) both`,
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--color-text-3)]">{title}</span>
        <button
          type="button"
          title="Close"
          aria-label="Close"
          onClick={onClose}
          className="grid size-6 place-items-center rounded-md"
        >
          <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden>
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      <ColorControls hex={hex} onChange={onChange} onEyedrop={onEyedrop} />
    </div>
  )
}

/**
 * The custom-colour controls: the colour wheel, the eyedropper with the colour's preview and hex
 * code, and the R/G/B pill sliders. In the side panel of the object menus' colour rows, and right
 * inside the toolbar's colour menu (under its presets). `onEyedrop`: what the eyedropper does,
 * when not just handing the picked colour to `onChange`.
 */
export function ColorControls({
  hex,
  onChange,
  onEyedrop,
  wheelSize = 150,
}: {
  hex: string
  onChange: (hex: string, merge?: string) => void
  onEyedrop?: () => void
  wheelSize?: number
}) {
  const editor = useEditor()
  // The eyedropper is up for a colour panel (only one is open at a time).
  const picking = useEditorValue((e) => e.pickingColor)
  // The controls go away mid-pick: the eyedropper goes with them.
  useEffect(() => () => {
    if (editor.pickingColor) editor.endEyedropper()
  }, [editor])
  const eyedrop = () => {
    if (picking) return editor.endEyedropper()
    if (onEyedrop) return onEyedrop()
    // One tap on the canvas: its colour comes here, as one undo step.
    editor.startColorPick((h) => onChange(h))
  }
  const [draft, setDraft] = useState(hex)
  useEffect(() => setDraft(hex), [hex])
  const merge = useId()
  const commitHex = (value: string) => {
    const v = value.trim().startsWith('#') ? value.trim() : `#${value.trim()}`
    if (/^#[0-9a-f]{6}$/i.test(v)) onChange(v.toLowerCase())
    else setDraft(hex)
  }
  const rgb = hexToRgb(hex)

  return (
    <div className="flex flex-col gap-2.5">
      <ColorWheel size={wheelSize} hex={hex} onChange={(h) => onChange(h, merge)} />
      <div className="flex items-center gap-2">
        <button
          type="button"
          title={picking ? 'Tap a colour on the canvas (tap here to cancel)' : 'Eyedropper: pick a colour from the canvas'}
          aria-label="Eyedropper: pick a colour from the canvas"
          aria-pressed={picking}
          onClick={eyedrop}
          className={`grid size-8 shrink-0 place-items-center rounded-lg transition-colors
            ${picking ? 'bg-[var(--color-selected)] text-[var(--color-selected-contrast)] animate-pulse' : 'bg-[var(--color-primary-container)] text-[var(--color-on-primary-container)]'}`}
        >
          <Icon icon="tool-eyedropper" label="" />
        </button>
        <div className="h-8 min-w-0 flex-1 rounded-lg shadow-[inset_0_0_0_1px_rgb(0_0_0/0.12)]" style={{ background: hex }} />
        <input
          value={draft}
          spellCheck={false}
          aria-label="Hex colour"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={(e) => commitHex(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation()
            if (e.key === 'Enter') commitHex(e.currentTarget.value)
          }}
          className="h-8 w-[5.25rem] rounded-lg bg-[var(--color-muted-1)] px-2 font-mono text-xs uppercase outline-none focus:ring-2 focus:ring-[var(--color-selected)]"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        {(['R', 'G', 'B'] as const).map((name, index) => {
          const lo = [...rgb] as [number, number, number]
          const hi = [...rgb] as [number, number, number]
          lo[index] = 0
          hi[index] = 255
          return (
            <label key={name} className="flex items-center gap-2 text-xs">
              <span className="w-3 font-semibold text-[var(--color-text-3)]">{name}</span>
              <PillSlider
                className="flex-1"
                min={0}
                max={255}
                value={rgb[index]}
                display={String(rgb[index])}
                widest="255"
                // The channel's share, right of the track.
                unit={`${channelPercent(rgb[index])}%`}
                // Room for "100%" always: the track keeps its length whatever the value.
                reserveUnit="100%"
                label={`${name === 'R' ? 'Red' : name === 'G' ? 'Green' : 'Blue'} channel`}
                valueText={`${rgb[index]} of 255`}
                track={`linear-gradient(to right, ${rgbToHex(...lo)}, ${rgbToHex(...hi)})`}
                onChange={(v) => {
                  const next = [...rgb] as [number, number, number]
                  next[index] = v
                  onChange(rgbToHex(...next), merge)
                }}
              />
            </label>
          )
        })}
      </div>
    </div>
  )
}
