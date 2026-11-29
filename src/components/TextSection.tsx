import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  DEFAULT_PIN_COLOR,
  fontFamilyFor,
  noteSwatchOf,
  PIN_COLORS,
  resolveColor,
  TEXT_SCALE_MAX,
  TEXT_SCALE_MIN,
  snapTextScale,
  useEditor,
  useEditorValue,
  type GeoShape,
  type NoteShape,
  type TextShape,
} from '../canvas'
import { usePaletteHex } from '../hooks/usePalette'
import { useVoiceState, voice, voiceAvailable } from '../lib/voice'
import { Icon } from './icons'
import { NoteColorPicker } from './NoteColorPicker'
import { useFontEntries } from '../lib/fonts'
import { PillSegmented, type PillOption } from './PillSegmented'
import { PillSlider } from './PillSlider'
import { CustomColorButton, SwatchesWithCustom } from './CustomColor'
import { QUICK_COLORS, ShapeColorRows } from './ShapeColors'
import { Switch } from './Switch'

export type TextTarget = TextShape | NoteShape | GeoShape
type Target = TextTarget
type Patch = Partial<Omit<TextShape, 'type'> & Omit<NoteShape, 'type'> & Omit<GeoShape, 'type'>>

/**
 * The text part of the object menu, for a single text block, sticky note, or shape with text:
 *  - the text itself, Bold / Italic / Underline / Strikethrough;
 *  - font (handwritten fonts, Cyrillic + Latin) and text colour (swatches + colour wheel);
 *  - text size: free-form text by its corner handles; notes and shapes fit their text
 *    automatically, scaled with the "Text size" slider;
 *  - for notes, the paper colour.
 * Continuous controls (typing, slider, wheel) merge into one undo step per burst.
 */
export function TextSection({ shape }: { shape: Target }) {
  const editor = useEditor()
  const dark = useEditorValue((e) => e.isDark)
  const toHex = usePaletteHex()
  const id = shape.id
  // A sticker (a text box is a sticker without the paper: it has no paper or pin colours).
  const isBox = shape.type === 'note' && !!shape.bare
  const isNote = shape.type === 'note' && !isBox
  const isText = shape.type === 'text'
  // Stickers and shapes: automatic size, own text colour (absent = automatic).
  const fitted = !isText
  const textHex = fitted ? (shape.textColor ?? null) : toHex(shape.style.color)
  // 40–100 %: 100 % (Auto) is the largest that fits, so nothing above it (older values count as 100 %).
  const scale = fitted ? Math.min(TEXT_SCALE_MAX, shape.textScale ?? 1) : 1
  const auto = scale >= TEXT_SCALE_MAX
  const hasTasks = isText && !!shape.tasks?.some((t) => t != null)

  // This field's microphone is the one listening.
  const listening = useVoiceState()?.source === `mic:${id}`
  const update = (patch: Patch, merge?: string) => editor.updateShape<Target>(id, patch as Partial<Target>, merge)
  const setTextColor = (token: string, merge?: string) => {
    if (fitted) update({ textColor: resolveColor(token, dark).solid }, merge)
    else update({ style: { ...shape.style, color: token } }, merge)
  }

  const textBlock = (
    <>
      <div className="flex items-stretch gap-1.5">
        <textarea
          value={shape.text ?? ''}
          rows={2}
          spellCheck
          aria-label="Text"
          placeholder={isNote ? 'Note text (Markdown)…' : isText || isBox ? 'Text…' : 'Text in the shape…'}
          onChange={(e) => update({ text: e.target.value }, `text:${id}`)}
          onKeyDown={(e) => e.stopPropagation()}
          className="min-w-0 flex-1 resize-none rounded-lg bg-[var(--color-muted-1)] px-2 py-1.5 text-sm outline-none
            focus:ring-2 focus:ring-[var(--color-selected)]"
        />
        {voiceAvailable() && (
          <button
            type="button"
            title="Voice input"
            aria-label="Voice input"
            // Dictation is added to the end of what's there.
            aria-pressed={listening}
            onClick={(e) =>
              void voice.start({
                anchor: e.currentTarget.getBoundingClientRect(),
                source: `mic:${id}`,
                label: isNote ? 'Sticky note' : isText || isBox ? 'Text' : 'Shape label',
                onText: (said) => {
                  const now = editor.store.get(id) as Target | undefined
                  if (!now) return
                  const before = (now.text ?? '').replace(/\s+$/, '')
                  editor.updateShape<Target>(id, { text: before ? `${before} ${said}` : said } as Partial<Target>)
                },
              })
            }
            className={`grid w-9 shrink-0 place-items-center rounded-lg transition-colors
              ${listening ? 'bg-[var(--color-selected)] text-[var(--color-selected-contrast)] animate-pulse' : 'bg-[var(--color-primary-container)] text-[var(--color-on-primary-container)]'}`}
          >
            <Icon icon="mic" label="" />
          </button>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        <Toggle label="Bold" active={!!shape.bold} onClick={() => update({ bold: !shape.bold })}>
          <span className="font-bold">B</span>
        </Toggle>
        <Toggle label="Italic" active={!!shape.italic} onClick={() => update({ italic: !shape.italic })}>
          <span className="font-serif italic">I</span>
        </Toggle>
        <Toggle label="Underline" active={!!shape.underline} onClick={() => update({ underline: !shape.underline })}>
          <span className="underline underline-offset-2">U</span>
        </Toggle>
        <Toggle label="Strikethrough" active={!!shape.strike} onClick={() => update({ strike: !shape.strike })}>
          <span className="line-through">S</span>
        </Toggle>
        {fitted ? (
          <label className="ml-1 flex min-w-0 flex-1 items-center gap-1.5 text-xs" title="Text size, relative to the automatic fit">
            <span className="sr-only">Text size</span>
            <PillSlider
              className="flex-1"
              min={TEXT_SCALE_MIN}
              max={TEXT_SCALE_MAX}
              step={0.05}
              value={scale}
              // The right end (100 %) is the automatic size.
              display={auto ? 'Auto' : String(Math.round(scale * 100))}
              widest="Auto"
              unit={auto ? undefined : '%'}
              // "%" and the reset button keep their room at "Auto" too: the track never changes
              // length under the finger, so the value can't flicker between 95 % and Auto.
              reserveUnit="%"
              label="Text size relative to the automatic fit"
              valueText={auto ? 'Automatic' : `${Math.round(scale * 100)}%`}
              onChange={(v) => {
                const next = snapTextScale(v)
                // Unchanged: nothing to store (a drag sends the same step many times).
                if ((next ?? 1) !== scale) update({ textScale: next }, `scale:${id}`)
              }}
              after={
                <button
                  type="button"
                  title="Back to the automatic size"
                  aria-hidden={auto}
                  tabIndex={auto ? -1 : 0}
                  disabled={auto}
                  onClick={() => update({ textScale: undefined })}
                  className={`shrink-0 rounded px-1 py-0.5 text-[11px] text-[var(--color-text-3)] ${auto ? 'invisible' : ''}`}
                >
                  Auto
                </button>
              }
            />
          </label>
        ) : (
          <span className="ml-1 min-w-0 flex-1 truncate text-[11px] text-[var(--color-text-3)]">Drag a corner to resize</span>
        )}
      </div>


      <FontStrip
        key={id}
        value={shape.font}
        onPick={(font) => {
          update({ font })
          editor.setFont(font) // also the font for the next new text / note
        }}
      />

      <div className="flex items-center gap-1.5" aria-label="Text color">
        <SwatchesWithCustom
          custom={
            <CustomColorButton
              label="Custom text colour"
              title="Text colour"
              hex={textHex ?? toHex(shape.style.color)}
              active={!!textHex && !QUICK_COLORS.some((c) => toHex(c).toLowerCase() === textHex.toLowerCase())}
              onChange={(hex, merge) => setTextColor(hex, merge && `color:${id}:${merge}`)}
            />
          }
        >
          {QUICK_COLORS.map((c) => {
            const hex = toHex(c)
            const active = textHex?.toLowerCase() === hex.toLowerCase() || (!isNote && !('textColor' in shape && shape.textColor) && shape.style.color === c)
            return (
              <button
                key={c}
                type="button"
                title={c}
                aria-label={`Text color ${c}`}
                aria-pressed={active}
                onClick={() => setTextColor(c)}
                className={`size-6 shrink-0 rounded-full ring-offset-2 ring-offset-[var(--color-panel)] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.15)]
                  ${active ? 'ring-2 ring-[var(--color-text-1)]' : ''}`}
                style={{ background: hex }}
              />
            )
          })}
        </SwatchesWithCustom>
        {hasTasks && (
          <button
            type="button"
            onClick={() => editor.clearTasks(id)}
            className="ml-auto rounded px-1.5 text-[11px] font-medium text-[var(--color-text-3)]"
          >
            Remove checkboxes
          </button>
        )}
        {fitted && shape.textColor && (
          <button
            type="button"
            onClick={() => update({ textColor: undefined })}
            className="ml-auto rounded px-1.5 text-[11px] font-medium text-[var(--color-text-3)]"
          >
            Auto
          </button>
        )}
      </div>

    </>
  )

  // Stickers and text boxes: one panel, no groups: the text, its alignment, then (stickers)
  // the paper and the pin.
  if (shape.type === 'note') {
    const note = shape
    return (
      <>
        {textBlock}
        <AlignRow value={note.align ?? (note.bare ? 'left' : 'center')} onPick={(a) => update({ align: a === (note.bare ? 'left' : 'center') ? undefined : a })} />
        {!note.bare && <StickerPaper shape={note} />}
        {!note.bare && <StickerPin shape={note} />}
      </>
    )
  }
  return (
    <>
      {textBlock}
      {/* A shape with text keeps its own colours here too (outline and inside). */}
      {shape.type === 'geo' && <ShapeColorRows shape={shape} />}
    </>
  )
}

/** Text alignment: left, centre, right. */
function AlignRow({ value, onPick }: { value: 'left' | 'center' | 'right'; onPick: (a: 'left' | 'center' | 'right') => void }) {
  return (
    <div className="flex items-center gap-1">
      <span className="w-14 shrink-0 text-[11px] text-[var(--color-text-3)]">Align</span>
      <PillSegmented
        label="Alignment"
        className="flex-1"
        value={value}
        onPick={onPick}
        options={(['left', 'center', 'right'] as const).map((a) => ({
          value: a,
          label: a === 'center' ? 'Centre' : a === 'left' ? 'Left' : 'Right',
          icon: <Icon icon={`align-${a === 'center' ? 'hcenter' : a}`} label="" />,
        }))}
      />
    </div>
  )
}

/** A choice of a few options as one segmented row, with its label on the left. */
function Segmented<T extends string>({ label, options, value, onPick }: { label: string; options: PillOption<T>[]; value: T; onPick: (v: T) => void }) {
  return (
    <div className="flex items-center gap-1">
      <span className="w-14 shrink-0 text-[11px] text-[var(--color-text-3)]">{label}</span>
      <PillSegmented label={label} className="flex-1" options={options} value={value} onPick={onPick} />
    </div>
  )
}

const PAPER_PATTERNS: { value: 'plain' | 'lined' | 'grid' | 'dots'; label: string }[] = [
  { value: 'plain', label: 'Plain' },
  { value: 'lined', label: 'Lined' },
  { value: 'grid', label: 'Grid' },
  { value: 'dots', label: 'Dots' },
]

/** The sticker's paper: its colour, texture and opacity. */
function StickerPaper({ shape }: { shape: NoteShape }) {
  const editor = useEditor()
  const id = shape.id
  const update = (patch: Partial<NoteShape>, merge?: string) => editor.updateShape<NoteShape>(id, patch, merge)
  return (
    <>
      <div aria-label="Paper colour">
        <div className="mb-1 text-[11px] text-[var(--color-text-3)]">Paper</div>
        <SwatchesWithCustom
          custom={
            <CustomColorButton
              label="Custom paper colour"
              title="Paper colour"
              hex={noteSwatchOf(shape).fill}
              active={!!shape.paperColor}
              onChange={(hex, merge) => update({ paperColor: hex }, merge && `paper:${id}:${merge}`)}
            />
          }
        >
          <NoteColorPicker
            value={shape.paperColor ? null : shape.noteColor}
            onPick={(c) => {
              update({ noteColor: c, paperColor: undefined })
              editor.setNoteColor(c) // also the colour for the next new note
            }}
          />
        </SwatchesWithCustom>
      </div>
      <Segmented
        label="Texture"
        options={PAPER_PATTERNS}
        value={shape.paperPattern ?? 'plain'}
        onPick={(v) => update({ paperPattern: v === 'plain' ? undefined : v })}
      />
      <PartOpacity
        label="Opacity"
        title="Paper opacity (the text stays)"
        value={shape.paperOpacity ?? 1}
        onChange={(v) => update({ paperOpacity: v >= 1 ? undefined : v }, `paper-opacity:${id}`)}
      />
    </>
  )
}

/**
 * An opacity slider for a part of a sticker (its paper, its pin), 0–100 %: all the way down to
 * 0 (that part gone; the sticker itself stays, and can still be tapped and selected).
 */
function PartOpacity({ label, title, value, onChange }: { label: string; title: string; value: number; onChange: (v: number) => void }) {
  const pct = Math.round(value * 100)
  return (
    <label className="flex items-center gap-1.5 text-xs" title={title}>
      <span className="w-14 shrink-0 text-[11px] text-[var(--color-text-3)]">{label}</span>
      <PillSlider className="flex-1" min={0} max={100} value={pct} display={String(pct)} widest="100" unit="%" label={title} onChange={(v) => onChange(v / 100)} />
    </label>
  )
}

/** The push-pin: shown or not, its colour and where on the top edge it sits. */
function StickerPin({ shape }: { shape: NoteShape }) {
  const editor = useEditor()
  const id = shape.id
  const update = (patch: Partial<NoteShape>, merge?: string) => editor.updateShape<NoteShape>(id, patch, merge)
  const pin = shape.pinColor ?? DEFAULT_PIN_COLOR
  const shown = !shape.noPin
  return (
    <>
      <div className="flex items-center gap-1.5">
        <span className="w-14 shrink-0 text-[11px] text-[var(--color-text-3)]">Pin</span>
        <Switch checked={shown} label="Show the pin" onChange={(v) => update({ noPin: v ? undefined : true })} />
      </div>
      {shown && (
        <>
          <div className="flex items-center" aria-label="Pin colour">
            <SwatchesWithCustom
              custom={
                <CustomColorButton
                  label="Custom pin colour"
                  title="Pin colour"
                  hex={pin}
                  active={!PIN_COLORS.includes(pin.toLowerCase())}
                  onChange={(hex, merge) => update({ pinColor: hex }, merge && `pin:${id}:${merge}`)}
                />
              }
            >
              {PIN_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  title="Pin colour"
                  aria-label={`Pin colour ${c}`}
                  aria-pressed={pin.toLowerCase() === c}
                  onClick={() => update({ pinColor: c === DEFAULT_PIN_COLOR ? undefined : c })}
                  className={`size-6 shrink-0 rounded-full ring-offset-2 ring-offset-[var(--color-panel)] shadow-[inset_0_-2px_3px_rgb(0_0_0/0.3),inset_0_2px_2px_rgb(255_255_255/0.45)]
                    ${pin.toLowerCase() === c ? 'ring-2 ring-[var(--color-text-1)]' : ''}`}
                  style={{ background: c }}
                />
              ))}
            </SwatchesWithCustom>
          </div>
          <Segmented
            label="Position"
            options={[
              { value: 'left', label: 'Left' },
              { value: 'center', label: 'Centre' },
              { value: 'right', label: 'Right' },
            ]}
            value={shape.pinAt ?? 'center'}
            onPick={(v) => update({ pinAt: v === 'center' ? undefined : v })}
          />
          <PartOpacity
            label="Opacity"
            title="Pin opacity"
            value={shape.pinOpacity ?? 1}
            onChange={(v) => update({ pinOpacity: v >= 1 ? undefined : v }, `pin-opacity:${id}`)}
          />
        </>
      )}
    </>
  )
}


/**
 * Horizontally scrolling row of font samples ("Аа Aa" in each handwritten font). Swipe it with a
 * finger, or scroll it with a mouse wheel; edge fades show there's more. The active font is
 * scrolled into view when the bar opens.
 */
function FontStrip({ value, onPick }: { value: string | undefined; onPick: (font: string) => void }) {
  // The fonts shown in pickers (Font manager): added ones first; the one in use always.
  const fonts = useFontEntries()
    .filter((f) => f.enabled || f.id === value)
    .map((f) => ({ id: f.id, label: f.label, family: fontFamilyFor(f.id) }))
  const ref = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  const updateEdges = () => {
    const el = ref.current
    if (!el) return
    const left = el.scrollLeft > 2
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }))
  }
  useLayoutEffect(() => {
    const el = ref.current
    const active = el?.querySelector<HTMLElement>('[aria-checked="true"]')
    if (el && active) el.scrollLeft = active.offsetLeft - (el.clientWidth - active.offsetWidth) / 2
    updateEdges()
    // Only when the bar opens for a shape; picking a font shouldn't jump the strip.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const fade = `linear-gradient(to right, ${edges.left ? 'transparent' : '#000'}, #000 1.5rem, #000 calc(100% - 1.5rem), ${edges.right ? 'transparent' : '#000'})`
  return (
    <div
      ref={ref}
      role="radiogroup"
      aria-label="Font"
      onScroll={updateEdges}
      // A vertical mouse wheel scrolls the strip sideways.
      onWheel={(e) => {
        if (ref.current && Math.abs(e.deltaY) > Math.abs(e.deltaX)) ref.current.scrollLeft += e.deltaY
      }}
      style={{ maskImage: fade, WebkitMaskImage: fade }}
      className="cf-scroll-x -mx-2.5 flex gap-1.5 px-2.5 pb-0.5"
    >
      {fonts.map((f) => {
        const active = value === f.id
        return (
          <button
            key={f.id}
            type="button"
            role="radio"
            aria-checked={active}
            title={f.label}
            onClick={() => onPick(f.id)}
            className={`flex h-12 w-[5.25rem] shrink-0 flex-col items-center justify-center rounded-lg px-1.5 leading-none transition-colors
              ${active ? 'bg-[var(--color-selected-container)] text-[var(--color-on-selected-container)]' : 'bg-[var(--color-surface-high)]'}`}
          >
            <span className="text-xl" style={{ fontFamily: f.family }}>Аа Aa</span>
            <span className="mt-1 max-w-full truncate text-[9px] opacity-70">{f.label}</span>
          </button>
        )
      })}
    </div>
  )
}

function Toggle({ label, active, onClick, children }: { label: string; active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={`grid size-8 shrink-0 place-items-center rounded-lg text-sm transition-colors
        ${active ? 'bg-[var(--color-selected-container)] text-[var(--color-on-selected-container)]' : ''}`}
    >
      {children}
    </button>
  )
}
