import { applySensitivity, DEFAULT_SENSITIVITY, pressureFactor, sliderFromStroke, strokeFromSlider, strokeWidthFor, useEditor, useEditorValue, type SizeId } from '../../canvas'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { loadThicknessSlots, overTrash, saveThicknessSlots, trashPlace, TRASH_R, withoutSlot, withSlot, type ThicknessSlots } from '../../lib/thicknessSlots'
import { PillSlider } from '../PillSlider'
import { Popover, Section } from './primitives'
import { Switch } from '../Switch'

const OPACITY_PRESETS = [0.25, 0.5, 0.75, 1]

/** Checkerboard + gradient used as a range-track background for opacity/color sliders. */
export function checkerTrack(gradient: string) {
  return `${gradient}, repeating-conic-gradient(#8884 0 25%, transparent 0 50%) 0 0 / 6px 6px`
}

/** Slider resolution: the position is 0–1 on a logarithmic scale (see strokeFromSlider). */
const STEPS = 1000

/**
 * Stroke thickness (continuous, logarithmic slider from hairline to very thick) and opacity,
 * for new shapes and the selection.
 */
export function StrokePopover({
  size,
  opacity,
  colorHex,
}: {
  size: SizeId | number | null
  opacity: number | null
  colorHex: string
}) {
  const editor = useEditor()
  const pct = Math.round((opacity ?? 1) * 100)
  const width = size === null ? null : strokeWidthFor(size)
  const shown = width ?? 3.5

  return (
    <Popover className="w-60">
      <Section title="Thickness" aside={width === null ? <span className="normal-case">mixed</span> : undefined}>
        {/* Live preview at the true width: the box grows with it (up to the 160 px maximum),
            so thick brushes are shown as they'll draw, never clipped. */}
        <div
          className="mb-1.5 grid place-items-center overflow-hidden rounded-lg bg-[var(--color-muted-1)]"
          style={{ height: Math.max(40, Math.ceil(shown) + 12) }}
        >
          <svg width="216" height={Math.max(32, Math.ceil(shown) + 4)} viewBox={`0 0 216 ${Math.max(32, Math.ceil(shown) + 4)}`} aria-hidden>
            {shown <= 24 ? (
              <path
                d={`M${12 + shown / 2} ${Math.max(32, shown + 4) / 2 + 4} C 50 ${Math.max(32, shown + 4) / 2 - 10}, 80 ${Math.max(32, shown + 4) / 2 + 12}, 112 ${Math.max(32, shown + 4) / 2} S 170 ${Math.max(32, shown + 4) / 2 - 6}, ${204 - shown / 2} ${Math.max(32, shown + 4) / 2}`}
                fill="none"
                stroke={colorHex}
                strokeWidth={shown}
                strokeLinecap="round"
                opacity={opacity ?? 1}
              />
            ) : (
              // Thick: a straight stroke, so its full width shows.
              <line
                x1={Math.min(108, 12 + shown / 2)}
                x2={Math.max(108, 204 - shown / 2)}
                y1={(Math.ceil(shown) + 4) / 2}
                y2={(Math.ceil(shown) + 4) / 2}
                stroke={colorHex}
                strokeWidth={shown}
                strokeLinecap="round"
                opacity={opacity ?? 1}
              />
            )}
          </svg>
        </div>
        <PillSlider
          min={0}
          max={STEPS}
          value={Math.round(sliderFromStroke(shown) * STEPS)}
          display={width === null ? '–' : String(Math.round(shown * 10) / 10)}
          widest="160"
          unit="px"
          label="Thickness"
          // One undo step for the whole drag.
          onChange={(v) => editor.setStyle({ size: strokeFromSlider(v / STEPS) }, 'size')}
        />
        <ThicknessPresets width={width} colorHex={colorHex} />
      </Section>

      <Section title="Opacity" aside={opacity === null ? <span className="normal-case">mixed</span> : undefined}>
        <PillSlider
          min={0}
          max={100}
          step={5}
          value={pct}
          display={opacity === null ? '–' : String(pct)}
          widest="100"
          unit="%"
          label="Opacity"
          track={checkerTrack(`linear-gradient(to right, transparent, ${colorHex})`)}
          // One undo step for the whole drag.
          onChange={(v) => editor.setStyle({ opacity: v / 100 }, 'opacity')}
        />
        <div className="mt-1.5 grid grid-cols-4 gap-1">
          {OPACITY_PRESETS.map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => editor.setStyle({ opacity: v })}
              className={`rounded-md py-0.5 text-[11px] tabular-nums transition-colors
                ${opacity === v ? 'bg-[var(--color-muted-2)] font-semibold' : 'text-[var(--color-text-3)]'}`}
            >
              {v * 100}%
            </button>
          ))}
        </div>
      </Section>

      <PressureSection width={shown} colorHex={colorHex} />
    </Popover>
  )
}

/**
 * Pen pressure: on, a stylus line thickens with pressure and thins when light; the sensitivity
 * slider sets how strongly (soft: nearly even lines; strong: big swings from small changes in
 * force). The preview stroke runs from a light touch to a firm press and back, at the chosen
 * thickness, so the effect shows as you slide.
 */
function PressureSection({ width, colorHex }: { width: number; colorHex: string }) {
  const editor = useEditor()
  const on = useEditorValue((e) => e.pressureEnabled)
  const sens = useEditorValue((e) => e.pressureSensitivity)
  const pct = Math.round(sens * 100)
  const label = sens < 0.2 ? 'Very soft' : sens < 0.42 ? 'Soft' : sens <= 0.58 ? 'Standard' : sens <= 0.8 ? 'Strong' : 'Very strong'
  return (
    <section className="mt-3 border-t border-[var(--color-divider)] pt-3">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="flex flex-col">
          <span className="font-medium">Pen pressure</span>
          <span className="text-[11px] text-[var(--color-text-3)]">Pen, hand-drawn style: press harder for a thicker line</span>
        </span>
        <Switch checked={on} label="Pen pressure" onChange={(v) => editor.setPressureEnabled(v)} />
      </div>
      <div className={`mt-2.5 transition-opacity ${on ? '' : 'pointer-events-none opacity-40'}`} aria-disabled={!on}>
        <div className="mb-1 flex items-center justify-between text-[11px]">
          <span className="font-medium">Sensitivity</span>
          <button
            type="button"
            title="Back to standard"
            disabled={!on}
            onClick={() => editor.setPressureSensitivity(DEFAULT_SENSITIVITY)}
            className="rounded px-1 tabular-nums text-[var(--color-text-3)]"
          >
            {label}
          </button>
        </div>
        <PressurePreview width={width} sensitivity={sens} colorHex={colorHex} />
        <div className="flex items-center gap-1.5 text-[10px] text-[var(--color-text-3)]">
          <span aria-hidden>Soft</span>
          <PillSlider
            className="flex-1"
            min={0}
            max={100}
            value={pct}
            disabled={!on}
            display={String(pct)}
            widest="100"
            unit="%"
            label="Pressure sensitivity"
            valueText={`${label} (${pct}%)`}
            onChange={(n) => {
              const v = n / 100
              // Snaps to standard in the middle.
              editor.setPressureSensitivity(Math.abs(v - DEFAULT_SENSITIVITY) < 0.03 ? DEFAULT_SENSITIVITY : v)
            }}
          />
          <span aria-hidden>Strong</span>
        </div>
      </div>
    </section>
  )
}

/** A stroke from a light touch to a firm press and back, drawn the way the pen would draw it. */
function PressurePreview({ width, sensitivity, colorHex }: { width: number; sensitivity: number; colorHex: string }) {
  // Thick brushes are shown scaled down so the swell fits.
  const base = Math.min(width, 10)
  const H = Math.max(30, Math.ceil(base * 2 + 10))
  const N = 48
  const top: string[] = []
  const bottom: string[] = []
  for (let i = 0; i <= N; i++) {
    const t = i / N
    // Usual pressure (0.5) through most of it, lighter at the ends, a firm press in the middle.
    const u = 0.12 + 0.88 * Math.pow(Math.sin(Math.PI * t), 1.4)
    const half = Math.max(0.3, (base * pressureFactor(applySensitivity(u, sensitivity))) / 2)
    const x = 12 + t * 192
    const y = H / 2 + Math.sin(t * Math.PI * 2) * Math.min(5, H / 2 - base - 1)
    top.push(`${x.toFixed(1)} ${(y - half).toFixed(2)}`)
    bottom.unshift(`${x.toFixed(1)} ${(y + half).toFixed(2)}`)
  }
  return (
    <div className="mb-1.5 grid place-items-center overflow-hidden rounded-lg bg-[var(--color-muted-1)]">
      <svg width="216" height={H} viewBox={`0 0 216 ${H}`} aria-hidden>
        <path d={`M${top.join('L')}L${bottom.join('L')}Z`} fill={colorHex} />
      </svg>
    </div>
  )
}

/**
 * Four quick thickness presets under the slider. Empty (+): a tap saves the thickness in use.
 * Filled: a tap applies it. Hold a filled one: it lifts out and follows the finger, and a trash
 * appears above; drag it onto the trash (it snaps in) and let go to empty the slot; let go
 * anywhere else and it goes back.
 */
function ThicknessPresets({ width, colorHex }: { width: number | null; colorHex: string }) {
  const editor = useEditor()
  const [slots, setSlots] = useState<ThicknessSlots>(loadThicknessSlots)
  const [drag, setDrag] = useState<{ i: number; x: number; y: number; trash: { x: number; y: number }; on: boolean } | null>(null)
  const press = useRef<{ i: number; x: number; y: number; timer: number; lifted: boolean; rect: DOMRect } | null>(null)
  // A hold that lifted a slot is not also a tap.
  const swallowClick = useRef(false)
  const update = (next: ThicknessSlots) => {
    setSlots(next)
    saveThicknessSlots(next)
  }
  useEffect(() => () => clearTimeout(press.current?.timer), [])

  const down = (i: number, e: React.PointerEvent<HTMLButtonElement>) => {
    if (slots[i] === null || e.button !== 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      /* gone */
    }
    const p = { i, x: e.clientX, y: e.clientY, lifted: false, rect, timer: 0 }
    p.timer = window.setTimeout(() => {
      // Held: lifted out, the trash shows.
      p.lifted = true
      vibrate(14)
      setDrag({ i, x: p.x, y: p.y, trash: trashPlace(rect), on: false })
    }, HOLD_MS)
    press.current = p
  }
  const move = (e: React.PointerEvent) => {
    const p = press.current
    if (!p) return
    if (!p.lifted) {
      // Moved before the hold: not a hold (a scroll, or a tap that slid).
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) {
        clearTimeout(p.timer)
        press.current = null
      } else {
        p.x = e.clientX
        p.y = e.clientY
      }
      return
    }
    setDrag((d) => {
      if (!d) return d
      const on = overTrash(d.trash, { x: e.clientX, y: e.clientY }, d.on)
      if (on !== d.on) vibrate(on ? 10 : 5)
      return { ...d, x: e.clientX, y: e.clientY, on }
    })
  }
  const up = (cancelled: boolean) => {
    const p = press.current
    press.current = null
    if (!p) return
    clearTimeout(p.timer)
    if (!p.lifted) return
    swallowClick.current = true
    // Let go on the trash: emptied. Anywhere else (or interrupted): back as it was.
    if (drag?.on && !cancelled) {
      update(withoutSlot(slots, drag.i))
      vibrate(18)
    }
    setDrag(null)
  }
  const tap = (i: number) => {
    if (swallowClick.current) {
      swallowClick.current = false
      return
    }
    const v = slots[i]
    if (v === null) {
      if (width !== null) update(withSlot(slots, i, width))
    } else editor.setStyle({ size: v })
  }

  return (
    <div className="mt-2 flex items-center gap-2">
      <span className="text-[10px] font-medium uppercase tracking-wide text-[var(--color-text-3)]">Presets</span>
      <div className="flex flex-1 justify-between gap-1.5">
        {slots.map((v, i) => {
          const active = v !== null && width !== null && Math.abs(v - width) < 0.01
          const lifted = drag?.i === i
          return (
            <button
              key={i}
              type="button"
              title={v === null ? 'Save the current thickness here' : `${v} px (hold to remove)`}
              aria-label={v === null ? `Preset ${i + 1}: empty, save the current thickness` : `Preset ${i + 1}: ${v} px`}
              onPointerDown={(e) => down(i, e)}
              onPointerMove={move}
              onPointerUp={() => up(false)}
              onPointerCancel={() => up(true)}
              onClick={() => tap(i)}
              onContextMenu={(e) => e.preventDefault()}
              style={{ touchAction: 'none' }}
              className={`grid size-10 shrink-0 select-none place-items-center rounded-full transition-[opacity,background-color,box-shadow] duration-150
                ${v === null ? 'text-[var(--color-text-3)] shadow-[inset_0_0_0_1.5px_var(--color-divider)] [border:1.5px_dashed_var(--color-text-3)]' : 'bg-[var(--color-muted-1)]'}
                ${active ? 'shadow-[0_0_0_2px_var(--color-selected)]' : ''} ${lifted ? 'opacity-30' : ''}`}
            >
              {v === null ? <PlusGlyph /> : <ThicknessDot width={v} color={colorHex} />}
            </button>
          )
        })}
      </div>
      {drag && slots[drag.i] !== null && createPortal(<DragToTrash drag={drag} width={slots[drag.i]!} color={colorHex} />, document.body)}
    </div>
  )
}

/** Hold this long on a filled preset to lift it out (ms). */
const HOLD_MS = 450

/** The lifted preset following the finger, and the trash it can be dropped on. */
function DragToTrash({ drag, width, color }: { drag: { x: number; y: number; trash: { x: number; y: number }; on: boolean }; width: number; color: string }) {
  // The preset stays right under the finger (nothing jumps or springs after it).
  const chip = { x: drag.x, y: drag.y }
  const size = 40
  return (
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[70]">
      {/* The trash: grows and turns red with the preset on it. */}
      <div
        className="cf-enter absolute grid place-items-center rounded-full"
        style={{
          left: drag.trash.x - TRASH_R,
          top: drag.trash.y - TRASH_R,
          width: TRASH_R * 2,
          height: TRASH_R * 2,
          background: drag.on ? 'var(--color-warn)' : 'var(--color-inverse)',
          color: drag.on ? 'var(--color-on-warn)' : 'var(--color-on-inverse)',
          scale: drag.on ? 1.15 : 1,
          boxShadow: 'var(--shadow-2)',
          transition: 'scale var(--m3-spring-fast-ms) var(--m3-spring-fast), background-color 200ms var(--m3-standard), color 200ms var(--m3-standard)',
        }}
      >
        <svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 002 2h8a2 2 0 002-2l1-12M9 7V4h6v3" />
        </svg>
      </div>
      {/* The preset itself, under the finger (dimmed while over the trash). */}
      <div
        className="absolute grid place-items-center rounded-full bg-[var(--color-panel)]"
        style={{
          left: 0,
          top: 0,
          width: size,
          height: size,
          transform: `translate(${chip.x - size / 2}px, ${chip.y - size / 2}px)`,
          scale: drag.on ? 0.85 : 1,
          boxShadow: '0 0 0 2px var(--color-selected), var(--shadow-2)',
          opacity: drag.on ? 0.6 : 1,
          transition: 'scale 200ms var(--m3-standard), opacity 200ms var(--m3-standard)',
        }}
      >
        <ThicknessDot width={width} color={color} />
      </div>
    </div>
  )
}

/** A preset's look: a dot as thick as its line (capped to fit the slot). */
function ThicknessDot({ width, color }: { width: number; color: string }) {
  const d = Math.max(2, Math.min(24, width))
  return (
    <span className="grid place-items-center">
      <span className="block rounded-full" style={{ width: d, height: d, background: color }} />
      {width > 24 && <span className="mt-px text-[8px] leading-none tabular-nums text-[var(--color-text-3)]">{Math.round(width)}</span>}
    </span>
  )
}

function PlusGlyph() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden>
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function vibrate(ms: number) {
  try {
    navigator.vibrate?.(ms)
  } catch {
    /* not allowed here */
  }
}

/** Rail icon: three strokes of increasing weight. */
export function StrokeIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden>
      <path d="M3 4h12" strokeWidth={1} />
      <path d="M3 9h12" strokeWidth={2.2} />
      <path d="M3 14.5h12" strokeWidth={3.6} />
    </svg>
  )
}
