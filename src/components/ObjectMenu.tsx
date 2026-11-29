import { useEffect, useRef, useState } from 'react'
import { getBounds, useEditor, useEditorValue, type BooleanOp, type DrawShape, type Shape } from '../canvas'
import {
  HANDWRITING_LANGUAGES,
  handwritingAvailable,
  preferredHandwritingLanguage,
  recognizeHandwriting,
  rememberHandwritingLanguage,
  writingAngle,
  writingStrokes,
} from '../lib/handwriting'
import { Icon } from './icons'
import { OpacityRow } from './OpacityRow'
import { LineStyleRow, SelectionColorRow, ShapeColorRows, ThicknessRow } from './ShapeColors'
import { TextSection, type TextTarget } from './TextSection'
import { useSelectionAnchor } from './useSelectionAnchor'

/** Selections whose text is edited here (text, notes, shapes with a label). */
const textTarget = (s: Shape | null): TextTarget | null =>
  s && (s.type === 'text' || s.type === 'note' || (s.type === 'geo' && s.text?.trim())) ? (s as TextTarget) : null

/**
 * The one floating context menu for whatever is selected (an object, several, or a group),
 * placed beside the selection so it never covers it (above, below, right or left: see
 * menuPlacement.ts) and always on screen; hidden while
 * dragging, typing in place or drawing a selection loop.
 *
 *  ┌ Copy · Duplicate · Flip H · Flip V · Rotate 90° · Forward · Backward · Group · Delete  ┐
 *  │ Styling for the selection:                                                             │
 *  │   text / sticker / labelled shape → text, B I U S, font, size, colour (paper colour)   │
 *  │   shape / line / arrow            → line and fill colours (none = no outline/fill)      │
 *  │   anything else with a colour     → colour (ink, fill regions, groups, mixed)          │
 *  │   strokes, lines, arrows, shapes  → thickness; line style: solid · dashed · dotted     │
 *  │   pen strokes                     → convert handwriting to text                        │
 *  └ Opacity                                                                                ┘
 * Resizing and free rotation are the selection's own handles (and two-finger pinch).
 */
export function ObjectMenu() {
  const key = useEditorValue((e) => {
    if (e.editingId || e.contextMenu || e.store.isInGesture || e.lasso || !e.selectedIds.size) return null
    return [...e.selectedIds].join(',')
  })
  const single = useEditorValue((e) => (e.selectedIds.size === 1 ? e.getSelectedShapes()[0] ?? null : null))
  const allStrokes = useEditorValue((e) => {
    const sel = e.getSelectedShapes()
    return sel.length > 0 && sel.every((s) => s.type === 'draw')
  })
  const ref = useRef<HTMLDivElement>(null)
  const pos = useSelectionAnchor(ref, key !== null, `${key}|${single?.type}|${textTarget(single)?.id ?? ''}`)
  if (key === null) return null

  const text = textTarget(single)
  // Shapes (labelled ones too), lines, arrows and filled shapes the eraser cut: Line and Fill colours.
  // (A labelled shape's colours are in its text section.)
  const shapeStyle = !text && single && (single.type === 'geo' || single.type === 'line' || single.type === 'arrow' || single.type === 'fill') ? single : null

  return (
    <div
      ref={ref}
      data-cf-ui
      role="toolbar"
      aria-label="Object menu"
      style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, maxHeight: pos?.maxHeight, visibility: pos ? 'visible' : 'hidden' }}
      className="cf-scroll absolute z-20 flex max-h-[calc(100%-1rem)] w-[min(20.5rem,calc(100%-1rem))] flex-col gap-2 overflow-y-auto
        rounded-2xl p-2.5 text-[var(--color-text-1)] bg-[var(--color-panel)] shadow-[var(--shadow-3)] cf-enter"
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      <ActionBar />
      {text && <TextSection key={text.id} shape={text} />}
      {shapeStyle && <ShapeSection key={shapeStyle.id} shape={shapeStyle} />}
      {/* Everything else with a colour (ink, fill regions, groups, mixed selections). */}
      {!text && !shapeStyle && <SelectionColorRow key={key} />}
      <ThicknessRow />
      <LineStyleRow />
      {allStrokes && handwritingAvailable() && <HandwritingRow />}
      {/* The whole object's opacity, down to 0 (a sticker's paper and pin also have their own). */}
      <OpacityRow />
    </div>
  )
}

/** The actions every selection has, as one compact row of icon buttons. */
function ActionBar() {
  const editor = useEditor()
  const canGroup = useEditorValue((e) => e.canGroup())
  const canUngroup = useEditorValue((e) => e.canUngroup())
  // Ungroup / Split: groups, and shapes the eraser cut into parts (one object until split).
  const canSplit = useEditorValue((e) => e.canSplit())
  // Only when something overlapping is above / below it (otherwise there's nothing to pass).
  const canForward = useEditorValue((e) => e.canReorder('forward'))
  const canBackward = useEditorValue((e) => e.canReorder('backward'))
  const canBoolean = useEditorValue((e) => e.canBoolean())
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    if (!note) return
    const t = setTimeout(() => setNote(null), 2200)
    return () => clearTimeout(t)
  }, [note])
  const bool = (op: BooleanOp, title: string, icon: string) => (
    <IconAction
      icon={icon}
      title={title}
      disabled={!canBoolean}
      onClick={() => {
        if (!editor.booleanSelection(op)) setNote(op === 'intersect' ? 'They don’t overlap' : 'Nothing would be left')
      }}
    />
  )
  const combineRow = canGroup || canSplit || canBoolean
  return (
    <div className="flex flex-col gap-1.5 border-b border-[var(--color-divider)] pb-2">
    <div role="group" aria-label="Actions" className="flex items-center gap-0.5">
      <IconAction icon="copy" title="Copy" onClick={() => editor.copy()} />
      <IconAction icon="duplicate" title="Duplicate" onClick={() => editor.duplicate()} />
      <Divider />
      <IconAction icon="flip-h" title="Flip horizontally" onClick={() => editor.flip('h')} />
      <IconAction icon="flip-v" title="Flip vertically" onClick={() => editor.flip('v')} />
      <IconAction icon="rotate" title="Rotate 90°" onClick={() => editor.rotateSelection(Math.PI / 2)} />
      <IconAction icon="layer-forward" title="Bring forward" disabled={!canForward} onClick={() => editor.bringForward()} />
      <IconAction icon="layer-backward" title="Send backward" disabled={!canBackward} onClick={() => editor.sendBackward()} />
      <span className="flex-1" />
      <IconAction icon="trash" title="Delete" danger onClick={() => editor.deleteSelected()} />
    </div>
    {/* Combining several objects: grouping first, then the shape operations. */}
    {combineRow && (
      <div role="group" aria-label="Combine" className="flex items-center gap-0.5">
        {canSplit ? (
          <IconAction icon="ungroup" title={canUngroup ? 'Ungroup / Split' : 'Split into separate shapes'} onClick={() => editor.splitSelection()} />
        ) : (
          <IconAction icon="group" title="Group" disabled={!canGroup} onClick={() => editor.group()} />
        )}
        <Divider />
        {bool('weld', 'Weld (unite into one outline)', 'bool-weld')}
        {bool('backMinusFront', 'Trim: back minus front', 'bool-back-minus-front')}
        {bool('frontMinusBack', 'Trim: front minus back', 'bool-front-minus-back')}
        {bool('intersect', 'Intersect (keep the overlap)', 'bool-intersect')}
        {bool('exclude', 'Exclude (remove the overlaps)', 'bool-exclude')}
        {note && <span role="status" className="ml-1 truncate text-[11px] text-[var(--color-text-3)]">{note}</span>}
      </div>
    )}
    </div>
  )
}

function IconAction({ icon, title, onClick, disabled = false, danger = false }: { icon: string; title: string; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className={`grid size-8 min-w-0 shrink place-items-center rounded-lg transition-colors disabled:opacity-30
        ${danger
          ? 'bg-[var(--color-warn)]/12 text-[var(--color-warn)] hover:bg-[var(--color-warn)]/20'
          : ''}`}
    >
      <Icon icon={icon} label="" />
    </button>
  )
}

const Divider = () => <span aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-[var(--color-divider)]" />

/** A shape, line or arrow: its colours (and, for shapes, a way to add a label). */
function ShapeSection({ shape }: { shape: Parameters<typeof ShapeColorRows>[0]['shape'] }) {
  const editor = useEditor()
  return (
    <>
      <ShapeColorRows shape={shape} />
      {shape.type === 'geo' && (
        <button
          type="button"
          onClick={() => editor.startEditing(shape.id)}
          className="flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium bg-[var(--color-muted-1)]"
        >
          <Icon icon="tool-text" label="" />
          Add text
        </button>
      )}
    </>
  )
}

/** Pen strokes: recognise the handwriting and replace it with text. */
function HandwritingRow() {
  const editor = useEditor()
  const [language, setLanguage] = useState(preferredHandwritingLanguage)
  const [state, setState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null })
  const convert = async () => {
    // Underlines and other straight rules stay as they are; the writing becomes text.
    const strokes = writingStrokes(editor.getSelectedShapes().filter((s): s is DrawShape => s.type === 'draw'), getBounds)
    setState({ busy: true, error: null })
    try {
      // Writing order = order in the document (strokes are added as they're drawn).
      const index = new Map(editor.store.getAll().map((s, i) => [s.id, i]))
      const lines = await recognizeHandwriting(strokes, language, getBounds, (s) => index.get(s.id) ?? 0)
      if (!lines.some((l) => l.trim())) throw new Error('No text recognised.')
      // Written at an angle: the text is turned to match.
      editor.replaceWithText(strokes.map((s) => s.id), lines, writingAngle(strokes, getBounds))
      setState({ busy: false, error: null })
    } catch (err) {
      setState({ busy: false, error: err instanceof Error ? err.message : String(err) })
    }
  }
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={state.busy}
          onClick={convert}
          className="flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium
            bg-[var(--color-muted-1)] disabled:opacity-60"
        >
          <Icon icon="tool-text" label="" />
          {state.busy ? 'Recognising…' : 'Convert to text'}
        </button>
        <select
          value={language}
          aria-label="Handwriting language"
          onChange={(e) => {
            setLanguage(e.target.value)
            rememberHandwritingLanguage(e.target.value)
          }}
          className="h-7 rounded-lg bg-[var(--color-muted-1)] px-1.5 text-xs outline-none"
        >
          {HANDWRITING_LANGUAGES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
      </div>
      {state.error && <p className="text-[11px] leading-snug text-[var(--color-warn)]">{state.error}</p>}
    </div>
  )
}
