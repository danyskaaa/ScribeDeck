import type { ReactNode } from 'react'
import { getStrokeWidth, hasDash, hasOwnColor, hasStroke, sliderFromStroke, strokeFromSlider, strokeWidthFor, useEditor, useEditorValue, type FillShape, type GeoShape, type LinearShape } from '../canvas'
import { CustomColorButton, SwatchesWithCustom } from './CustomColor'
import { PillSegmented } from './PillSegmented'
import { Icon } from './icons'
import { PillSlider } from './PillSlider'
import { DASHES } from './rail/tools'
import { usePaletteHex } from '../hooks/usePalette'

/** Quick colours (palette tokens; resolved for the current theme). */
/** Quick colours, kept few so the bars stay uncluttered; the mixer gives every other colour. */
export const QUICK_COLORS = ['black', 'red', 'yellow', 'green', 'blue']

type Target = GeoShape | LinearShape | FillShape

/**
 * "Line" and (for shapes) "Fill" colour rows: quick swatches, a colour wheel, and for shapes a
 * "none" swatch in each row (no outline / transparent inside). Picking a colour turns that part
 * back on; a fill colour on an unfilled shape fills it solid. A shape can't lose both (it
 * would be invisible), so the "none" of one is unavailable while the other is off.
 * Filled shapes the eraser has cut (fill regions) work the same way: their outline (which
 * follows the cut) and their fill are coloured separately; the fill itself can't be removed.
 */
export function ShapeColorRows({ shape }: { shape: Target }) {
  const editor = useEditor()
  const toHex = usePaletteHex()
  const id = shape.id
  const update = (patch: Partial<Target>, merge?: string) => editor.updateShape<Target>(id, patch, merge)

  const geo = shape.type === 'geo' ? shape : null
  const region = shape.type === 'fill' ? shape : null
  const filled = region ? true : !!geo && geo.style.fill !== 'none'
  const stroked = region ? !!region.outlineColor : !geo?.noStroke
  const fillHex = geo ? toHex(geo.fillColor ?? geo.style.color) : region ? toHex(region.style.color) : null
  const lineHex = region ? (region.outlineColor ? toHex(region.outlineColor) : (fillHex ?? '#000000')) : toHex(shape.style.color)

  const setLine = (c: string | null, merge?: string) => {
    if (region) update({ outlineColor: c ?? undefined } as Partial<FillShape>, merge)
    else if (c === null) update({ noStroke: true } as Partial<GeoShape>, merge)
    else update({ style: { ...shape.style, color: c }, ...(geo ? { noStroke: undefined } : {}) } as Partial<Target>, merge)
  }
  const setFill = (c: string | null, merge?: string) => {
    if (region) {
      if (c !== null) update({ style: { ...region.style, color: c } } as Partial<FillShape>, merge)
      return
    }
    if (!geo) return
    if (c === null) update({ style: { ...geo.style, fill: 'none' }, fillColor: undefined } as Partial<GeoShape>, merge)
    else update({ style: { ...geo.style, fill: geo.style.fill === 'none' ? 'solid' : geo.style.fill }, fillColor: c } as Partial<GeoShape>, merge)
    // New shapes come out with the same fill, so it needn't be picked again each time.
    editor.rememberFill(c)
  }
  // A custom (mixed) fill colour stays one tap away as an extra swatch.
  const savedFill = useEditorValue((e) => e.fillColor)
  const customFill = savedFill && !QUICK_COLORS.some((c) => sameColor(toHex(c), toHex(savedFill))) ? savedFill : null

  return (
    <>
      <Row label="Line" custom={<CustomColorButton label="Custom line colour" title="Line colour" hex={lineHex} active={stroked && !QUICK_COLORS.some((c) => sameColor(lineHex, toHex(c)))} onChange={(hex, merge) => setLine(hex, merge && `line:${id}:${merge}`)} />}>
        {(geo || region) && (
          <NoneSwatch label="No outline" active={!stroked} disabled={stroked && !filled} onClick={() => setLine(null)} />
        )}
        {QUICK_COLORS.map((c) => (
          <Swatch key={c} name={c} hex={toHex(c)} active={stroked && sameColor(lineHex, toHex(c))} onClick={() => setLine(c)} />
        ))}
      </Row>

      {(geo || region) && (
        <>
          <Row label="Fill" custom={<CustomColorButton label="Custom fill colour" title="Fill colour" hex={fillHex ?? '#000000'} active={filled && !!fillHex && ![...QUICK_COLORS, ...(customFill ? [customFill] : [])].some((c) => sameColor(fillHex, toHex(c)))} onChange={(hex, merge) => setFill(hex, merge && `fill:${id}:${merge}`)} />}>
            {geo && <NoneSwatch label="No fill (transparent)" active={!filled} disabled={filled && !stroked} onClick={() => setFill(null)} />}
            {[...QUICK_COLORS, ...(customFill ? [customFill] : [])].map((c) => (
              <Swatch
                key={c}
                name={c === customFill ? `Your color ${toHex(c)}` : c}
                hex={toHex(c)}
                active={filled && !!fillHex && sameColor(fillHex, toHex(c))}
                onClick={() => setFill(c)}
              />
            ))}
          </Row>
        </>
      )}
    </>
  )
}

/**
 * "Color" row for any selection with a colour of its own (pen and highlighter ink, fill
 * regions, groups and mixed selections): quick swatches and the mixer; applies to all of it.
 */
export function SelectionColorRow() {
  const editor = useEditor()
  const toHex = usePaletteHex()
  const color = useEditorValue((e) => e.getSelectedShapes().find(hasOwnColor)?.style.color ?? null)
  if (color === null) return null
  const hex = toHex(color)
  return (
    <>
      <Row label="Color" custom={<CustomColorButton label="Custom colour" title="Colour" hex={hex} active={!QUICK_COLORS.some((c) => sameColor(hex, toHex(c)))} onChange={(h, merge) => editor.setSelectionColor(h, merge && `selection-color:${merge}`)} />}>
        {QUICK_COLORS.map((c) => (
          <Swatch key={c} name={c} hex={toHex(c)} active={sameColor(hex, toHex(c))} onClick={() => editor.setSelectionColor(c)} />
        ))}
      </Row>
    </>
  )
}

const THICKNESS_STEPS = 1000

/**
 * Thickness of the selected strokes, lines, arrows and shape outlines: the pen's logarithmic
 * scale, from hairline to very thick. The whole drag is one undo step.
 */
export function ThicknessRow() {
  const editor = useEditor()
  const size = useEditorValue((e) => {
    const s = e.getSelectedShapes().find(hasStroke)
    return s ? s.style.size : null
  })
  const width = useEditorValue((e) => {
    const s = e.getSelectedShapes().find(hasStroke)
    return s ? getStrokeWidth(s) : null
  })
  if (size === null || width === null) return null
  const pen = strokeWidthFor(size)
  return (
    <label className="flex items-center gap-1.5 text-xs" title="Line thickness">
      <span className="w-7 shrink-0 text-[10px] font-medium uppercase tracking-wide text-[var(--color-text-3)]">Size</span>
      <span aria-hidden className="grid w-5 shrink-0 place-items-center">
        {/* Grows with the width (logarithmically, so 160 px still fits the row). */}
        <span className="block rounded-full bg-current" style={{ width: 2 + 16 * sliderFromStroke(width), height: 2 + 16 * sliderFromStroke(width) }} />
      </span>
      <PillSlider
        className="flex-1"
        min={0}
        max={THICKNESS_STEPS}
        value={Math.round(sliderFromStroke(pen) * THICKNESS_STEPS)}
        display={String(Math.round(width * 10) / 10)}
        widest="160"
        unit="px"
        label="Line thickness"
        onChange={(v) => editor.setSelectionSize(strokeFromSlider(v / THICKNESS_STEPS), 'selection-size')}
      />
    </label>
  )
}

/** Line style of the selected strokes, lines, arrows and shape outlines: solid, dashed, dotted. */
export function LineStyleRow() {
  const editor = useEditor()
  const dash = useEditorValue((e) => e.getSelectedShapes().find(hasDash)?.style.dash ?? null)
  if (dash === null) return null
  const current = dash === 'draw' ? 'solid' : dash
  return (
    <div className="flex items-center gap-1.5">
      <span className="w-7 shrink-0 text-[10px] font-medium uppercase tracking-wide text-[var(--color-text-3)]">Style</span>
      <PillSegmented
        label="Line style"
        className="flex-1"
        value={current}
        onPick={(v) => editor.setSelectionDash(v)}
        options={DASHES.filter((d) => d.value !== 'draw').map((d) => ({ value: d.value, label: d.label, icon: <Icon icon={d.icon} label="" /> }))}
      />
    </div>
  )
}

/** The "none" swatch: an empty circle struck through. */
function NoneSwatch({ label, active, disabled, onClick }: { label: string; active: boolean; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      title={disabled ? `${label} (not while the other part is off too)` : label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
      className={`relative size-6 shrink-0 overflow-hidden rounded-full ring-offset-2 ring-offset-[var(--color-panel)] disabled:opacity-35
        shadow-[inset_0_0_0_1.5px_var(--color-text-3)] ${active ? 'ring-2 ring-[var(--color-text-1)]' : ''}`}
    >
      <span aria-hidden className="absolute top-1/2 left-1/2 h-[1.5px] w-7 -translate-1/2 -rotate-45 bg-[var(--color-warn)]" />
    </button>
  )
}

const sameColor = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Colour wheel plus exact R/G/B sliders. */
function Row({ label, custom, children }: { label: string; custom: ReactNode; children: ReactNode }) {
  return (
    <div role="group" aria-label={`${label} color`} className="flex items-center gap-1.5">
      <span className="w-7 shrink-0 text-[10px] font-medium uppercase tracking-wide text-[var(--color-text-3)]">{label}</span>
      <SwatchesWithCustom custom={custom}>{children}</SwatchesWithCustom>
    </div>
  )
}

function Swatch({ name, hex, active, onClick }: { name: string; hex: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      title={name}
      aria-label={name}
      aria-pressed={active}
      onClick={onClick}
      className={`size-6 shrink-0 rounded-full ring-offset-2 ring-offset-[var(--color-panel)] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.15)]
        ${active ? 'ring-2 ring-[var(--color-text-1)]' : ''}`}
      style={{ background: hex }}
    />
  )
}

