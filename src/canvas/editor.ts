import { startTaskAnim } from './anim'
import type { DrawContext } from './draw'
import {
  boxCenter,
  distanceToOutline,
  distanceToShape,
  getStrokeWidth,
  isHighlighter,
  enclosedByLasso,
  fillRings,
  flipShape,
  getBounds,
  getTextLayout,
  hitTest,
  insideOutline,
  resetTextMeasurements,
  rotatePoint,
  taskBox,
  textGutter,
} from './geometry'
import { boxStrokeSide, checklistRow, isChecklistBox, looksLikeWriting, startsChecklistLine, tickHitsBox } from './checklist'
import { findEnclosedRegion } from './floodfill'
import { splitHtmlLayers, type HtmlLayers } from './layers'
import { InputManager, type InputPolicy } from './input'
import { boxContainsPoint, boxesOverlap, boxFromPoints, clamp, dist, expandBox, mapBox, pointInPolygon, unionBoxes, type Affine, type Box, type Vec } from './math'
import { DEFAULT_FONT, HEX_RE, noteSwatchOf, resolveColor, highlightSizeFor, LINE_HEIGHT, isCustomSlot, type CustomSlot } from './palette'
import { looksLikeBox } from './recognize'
import { Renderer } from './renderer'
import { sampleScene, type Loupe } from './loupe'
import { transformShape } from './transform'
import { Store } from './store'
import { radialCenter, radialPick, type RadialPick } from './radial'
import { POINT_SNAP_PX, snapGeometry, snapPoint, type PointSnap } from './pointSnap'
import { isCompoundFill, splitFill } from './erase'
import { applyBoolean, booleanOperands, isBooleanOperand, type BooleanOp } from './boolean'
import { DEFAULT_BACKGROUND, isCanvasBackground, nearestLine, patternStepPage, snapAxes, type CanvasBackground } from './background'
import { applySensitivity, clampTypical, DEFAULT_SENSITIVITY, DEFAULT_TYPICAL_PRESSURE, learnTypical, normalizePressure } from './pressure'
import { createTools, type PointerKind, type Tool, type ToolId } from './tools'
import {
  createId,
  GEO_KINDS,
  isHtmlShape,
  type Camera,
  type DashStyle,
  type DocSnapshot,
  type DrawShape,
  type FillShape,
  type Frame,
  type GeoKind,
  type GeoShape,
  type HtmlShape,
  type NoteColor,
  type NoteShape,
  type Shape,
  type ShapeId,
  type ShapeStyle,
  type TextShape,
} from './types'

export const MIN_ZOOM = 0.1
export const MAX_ZOOM = 8
/** A new text box's frame from a tap (screen px). */
const TEXT_BOX_SIZE = { w: 280, h: 72 }
export const NOTE_SIZE = 240
/** New sticky notes, on screen: this share of the viewport's shorter side, within these bounds (CSS px). */
const NOTE_SCREEN_SHARE = 0.42
const NOTE_SCREEN_MIN = 180
const NOTE_SCREEN_MAX = 280

/** A page size for something that should look `px` big on screen at zoom `z` (rounded a little). */
const pageSizeFor = (px: number, z: number) => {
  const v = px / z
  return v >= 20 ? Math.round(v) : Math.round(v * 10) / 10
}

/** Shared so `customColors` is referentially stable when unset (React selectors compare with ===). */
const NO_CUSTOM_COLORS: Record<string, string> = Object.freeze({}) as Record<string, string>

const DEFAULT_STYLE: ShapeStyle = { color: 'black', size: 'm', dash: 'draw', fill: 'none', opacity: 1 }
/** Starting colour of the highlighter. */
const HIGHLIGHTER_COLOR = '#ffd60a'

/**
 * Colour, thickness and opacity are kept separately for the highlighter and for everything
 * else (pen, shapes…): switching tools swaps them, and they're saved on the device.
 */
type InkSlotId = 'pen' | 'highlight'
type InkSettings = Pick<ShapeStyle, 'color' | 'size' | 'opacity'>
const INK_KEY = 'conceptflow:ink-settings'
const inkOf = (s: ShapeStyle): InkSettings => ({ color: s.color, size: s.size, opacity: s.opacity })

function loadInkSlots(): Record<InkSlotId, InkSettings> {
  const defaults: Record<InkSlotId, InkSettings> = {
    pen: inkOf(DEFAULT_STYLE),
    highlight: { color: HIGHLIGHTER_COLOR, size: 'm', opacity: 1 },
  }
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(INK_KEY) ?? 'null')
    if (saved && typeof saved === 'object') {
      for (const k of ['pen', 'highlight'] as const) {
        const v = saved[k]
        if (v && typeof v.color === 'string' && (typeof v.size === 'number' || typeof v.size === 'string') && typeof v.opacity === 'number') {
          defaults[k] = { color: v.color, size: v.size, opacity: v.opacity }
        }
      }
    }
  } catch {
    /* no storage: defaults */
  }
  return defaults
}

function saveInkSlots(slots: Record<InkSlotId, InkSettings>) {
  try {
    globalThis.localStorage?.setItem(INK_KEY, JSON.stringify(slots))
  } catch {
    /* no storage */
  }
}

/** Objects whose colour is their style colour (not notes, pictures, videos, links). */
export const hasOwnColor = (s: Shape) => !isHtmlShape(s)

/** Objects drawn with a line of some thickness: ink, highlighter, lines, arrows, shape outlines. */
export const hasStroke = (s: Shape) =>
  s.type === 'draw' || s.type === 'highlight' || s.type === 'line' || s.type === 'arrow' || (s.type === 'geo' && !s.noStroke) || (s.type === 'fill' && !!s.outlineColor)

/** Objects drawn with a line that can be solid, dashed or dotted (highlighter ink can't). */
export const hasDash = (s: Shape) =>
  s.type === 'draw' || s.type === 'line' || s.type === 'arrow' || (s.type === 'geo' && !s.highlighter && !s.noStroke) || (s.type === 'fill' && !!s.outlineColor)

export interface LaserPoint extends Vec {
  t: number
}

/** A vertical (`axis` 'x', at x = `at`) or horizontal alignment line from `from` to `to` (page space). */
/**
 * A smart guide while moving or resizing (page units).
 *  - align (default): a line where edges or centres line up; `axis` 'x' = a vertical line at
 *    x = `at` from y = `from` to `to` ('y': horizontal).
 *  - spacing: an equal gap, drawn as a double-headed arrow across it; `axis` 'x' = a horizontal
 *    gap from x = `from` to `to` at y = `at` ('y': a vertical gap).
 */
export interface Guide {
  axis: 'x' | 'y'
  at: number
  from: number
  to: number
  kind?: 'align' | 'spacing'
}

/**
 * Equal spacing for a box `m` moving along `axis` among `others`: where it would sit at the
 * same distance from its two neighbours, or at the same distance from one neighbour as two
 * other objects in that row are from each other. Returns the nudge (closest within `tol`) and
 * arrows across the equal gaps, or null.
 */
export function spacingSnap(axis: 'x' | 'y', m: Box, others: readonly Box[], tol: number): { diff: number; guides: Guide[] } | null {
  const lo = (b: Box) => (axis === 'x' ? b.x : b.y)
  const size = (b: Box) => (axis === 'x' ? b.w : b.h)
  const hi = (b: Box) => lo(b) + size(b)
  // Across: the other axis (the row's band).
  const clo = (b: Box) => (axis === 'x' ? b.y : b.x)
  const chi = (b: Box) => (axis === 'x' ? b.y + b.h : b.x + b.w)
  const overlapAcross = (a: Box, b: Box) => Math.min(chi(a), chi(b)) - Math.max(clo(a), clo(b))
  const row = others.filter((o) => overlapAcross(o, m) > 0).sort((a, b) => lo(a) - lo(b))
  if (!row.length) return null
  const mid = lo(m) + size(m) / 2
  const left = row.filter((o) => hi(o) <= mid).sort((a, b) => hi(b) - hi(a))[0]
  const right = row.filter((o) => lo(o) >= mid).sort((a, b) => lo(a) - lo(b))[0]
  const band = (a: Box, b: Box) => (Math.max(clo(a), clo(b)) + Math.min(chi(a), chi(b))) / 2
  const arrow = (from: number, to: number, a: Box, b: Box): Guide => ({ kind: 'spacing', axis, from, to, at: band(a, b) })
  type Option = { at: number; guides: (placed: Box) => Guide[] }
  const options: Option[] = []
  // Halfway between its neighbours.
  if (left && right && lo(right) - hi(left) > size(m)) {
    options.push({
      at: (hi(left) + lo(right) - size(m)) / 2,
      guides: (p) => [arrow(hi(left), lo(p), left, p), arrow(hi(p), lo(right), p, right)],
    })
  }
  // The same gap as two neighbouring objects in the row already have.
  const gaps: { g: number; a: Box; b: Box }[] = []
  for (let i = 0; i + 1 < row.length; i++) {
    const a = row[i]
    const b = row[i + 1]
    if (lo(b) - hi(a) > 0 && overlapAcross(a, b) > 0) gaps.push({ g: lo(b) - hi(a), a, b })
  }
  for (const { g, a, b } of gaps) {
    // After the left neighbour (unless that gap starts at it: the box would land on b), or
    // before the right neighbour (unless that gap ends at it).
    if (left && left !== a) options.push({ at: hi(left) + g, guides: (p) => [arrow(hi(left), lo(p), left, p), arrow(hi(a), lo(b), a, b)] })
    if (right && right !== b) options.push({ at: lo(right) - g - size(m), guides: (p) => [arrow(hi(p), lo(right), p, right), arrow(hi(a), lo(b), a, b)] })
  }
  let best: Option | null = null
  for (const o of options) if (Math.abs(o.at - lo(m)) <= tol && (!best || Math.abs(o.at - lo(m)) < Math.abs(best.at - lo(m)))) best = o
  if (!best) return null
  const diff = best.at - lo(m)
  const placed = axis === 'x' ? { ...m, x: m.x + diff } : { ...m, y: m.y + diff }
  return { diff, guides: best.guides(placed) }
}

/** Alignment snaps within this many screen pixels. */
const ALIGN_SNAP_PX = 6

/** Eraser radius range (screen px). */
export const ERASER_SIZE_MIN = 3
export const ERASER_SIZE_MAX = 80
const ERASER_SIZE_DEFAULT = 10

/** Object eraser deletes whole objects; stroke eraser cuts paths exactly where it passes. */
export type EraserMode = 'object' | 'stroke'

/** Long-press menu: where it was opened (screen space for placement, page space for paste). */
/** Objects stacked at a tapped point, offered to choose from (topmost first). */
export interface OverlapPicker {
  ids: ShapeId[]
  /** Where the tap was (screen). */
  screen: Vec
}

export interface ContextMenuState {
  screen: Vec
  page: Vec
}

/** Is page point `p` inside a fill region (even-odd, so not in its holes)? */
function pointInFill(s: FillShape, p: Vec): boolean {
  if (!boxContainsPoint(getBounds(s), p)) return false
  let inside = false
  for (const ring of fillRings(s)) if (pointInPolygon(p, ring)) inside = !inside
  return inside
}

/** Share of its box a geometric shape's inside covers (to compare with a flooded area). */
const geoAreaRatio = (s: GeoShape) =>
  s.geo === 'rectangle' || s.geo === 'x-box' || s.geo === 'check-box' ? 1
  : s.geo === 'ellipse' || s.geo === 'oval' ? Math.PI / 4
  : s.geo === 'triangle' || s.geo === 'diamond' ? 0.5
  : s.geo === 'star' ? 0.35
  : 0.7

/** Copies of `shapes` moved by (dx, dy), with new ids; copies of a group form a new group. */
function copiesOf(shapes: readonly Shape[], dx: number, dy: number): Shape[] {
  const groups = new Map<string, string>()
  return shapes.map((s) => {
    const copy = { ...s, id: createId(), x: s.x + dx, y: s.y + dy }
    if (s.groupId) {
      if (!groups.has(s.groupId)) groups.set(s.groupId, createId())
      copy.groupId = groups.get(s.groupId)
    }
    return copy
  })
}

/** How far right a duplicate lands (screen px). */
const DUPLICATE_OFFSET = 28

/** A point in a (possibly mirrored) text block's own unmirrored frame. */
const unmirror = (s: { flipX?: boolean; flipY?: boolean }, c: Vec, p: Vec): Vec => ({
  x: s.flipX ? 2 * c.x - p.x : p.x,
  y: s.flipY ? 2 * c.y - p.y : p.y,
})

/** Is handwriting of this height plausible next to a checklist box of this size? */
const fitsHandwriting = (h: number, boxSide: number) => h >= boxSide * 0.3 && h <= boxSide * 4

/** A clean checklist box in place of a hand-drawn box stroke (same id, colour and width). */
function checklistBoxFrom(s: DrawShape): GeoShape {
  const b = getBounds(s)
  const half = getStrokeWidth(s) / 2
  const side = (b.w + b.h) / 2 - half * 2
  const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
  return {
    id: s.id,
    type: 'geo',
    geo: 'rectangle',
    x: c.x - side / 2,
    y: c.y - side / 2,
    w: side,
    h: side,
    cornerRadius: side * 0.12,
    checklist: 'open',
    style: { ...s.style, fill: 'none' },
    ...(s.groupId ? { groupId: s.groupId } : {}),
  }
}

/**
 * Pointer hit-testing (screen px): `tolerance` counts as touching an object; `slop` is how far
 * off a tap may land and still pick the nearest object. Fingers are wide and cover what they
 * tap; a pen tip is precise but hands aren't perfectly steady either.
 */
const HIT = {
  touch: { tolerance: 14, slop: 34 },
  pen: { tolerance: 8, slop: 18 },
  mouse: { tolerance: 5, slop: 6 },
}
/** Objects smaller than this on screen (px) count as small targets: they win taps near them. */
const SMALL_TARGET_PX = 64

const PRESSURE_KEY = 'conceptflow:pen-pressure'
/** Pressure sensitivity: on unless turned off on this device. */
function loadPressureSetting(): boolean {
  try {
    return localStorage.getItem(PRESSURE_KEY) !== '0'
  } catch {
    return true
  }
}

const EMPTY_FRAMES: readonly Frame[] = []

/** A tool choice the toolbar saved (JSON in localStorage), when it's one of `valid`. */
/** The pen tool's pen: the plain Pen or Chalk. */
export type PenKind = 'pen' | 'chalk'
const PEN_KIND_KEY = 'conceptflow:pen-kind'

function loadToolMemory<T extends string>(key: string, valid: readonly string[], fallback: T): T {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? 'null')
    return typeof v === 'string' && valid.includes(v) ? (v as T) : fallback
  } catch {
    return fallback
  }
}

/** The camera that shows page point `page` at screen point `screen`, at zoom `z` and rotation `r`. */
export function cameraAround(page: Vec, screen: Vec, z: number, r = 0): Camera {
  const c = Math.cos(r)
  const sn = Math.sin(r)
  const cam: Camera = { x: screen.x - (c * page.x - sn * page.y) * z, y: screen.y - (sn * page.x + c * page.y) * z, z }
  return r ? { ...cam, r } : cam
}

/** The page point a camera shows at screen point `p`. */
function pageAt(cam: Camera, p: Vec): Vec {
  const r = cam.r ?? 0
  const dx = p.x - cam.x
  const dy = p.y - cam.y
  const c = Math.cos(r)
  const sn = Math.sin(r)
  return { x: (c * dx + sn * dy) / cam.z, y: (-sn * dx + c * dy) / cam.z }
}

const GRID_SNAP_KEY = 'conceptflow:grid-snap'
function loadFlag(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key)
    return v === null ? fallback : v === '1'
  } catch {
    return fallback
  }
}
function saveFlag(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? '1' : '0')
  } catch {
    /* no storage */
  }
}

const SENSITIVITY_KEY = 'conceptflow:pen-pressure-sensitivity'
function loadSensitivity(): number {
  try {
    const v = parseFloat(localStorage.getItem(SENSITIVITY_KEY) ?? '')
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : DEFAULT_SENSITIVITY
  } catch {
    return DEFAULT_SENSITIVITY
  }
}

const TYPICAL_PRESSURE_KEY ='conceptflow:pen-pressure-typical'
/** The learned usual writing pressure on this device. */
function loadTypicalPressure(): number {
  try {
    const v = localStorage.getItem(TYPICAL_PRESSURE_KEY)
    return v ? clampTypical(parseFloat(v)) : DEFAULT_TYPICAL_PRESSURE
  } catch {
    return DEFAULT_TYPICAL_PRESSURE
  }
}

/**
 * Font size for text recognised from handwriting that filled `box` (measured level) with
 * `count` lines: as big as the writing looked. Two estimates, blended: by height (each line of
 * writing ≈ one line of text, letters' tails included) and by width (the longest line of text
 * as wide as the writing; handwriting runs a little wider than type). Each keeps the other from
 * going astray: a word with tall letters, or very spread-out writing. Never far below the
 * height estimate: converted text mustn't come out much smaller than what was written.
 */
export function handwrittenFontSize(text: string, box: Box, count: number, font: string): number {
  const byHeight = box.h / count / (LINE_HEIGHT * 0.92)
  const probe = 100
  const longest = text.split('\n').reduce((a, l) => (l.length > a.length ? l : a), '')
  const width = longest.trim()
    ? getTextLayout({ id: 'measure', type: 'text', x: 0, y: 0, w: 1e6, autoWidth: true, text: longest, fontSize: probe, font, style: DEFAULT_STYLE }).width
    : 0
  const byWidth = width > 0 ? (probe * box.w) / (width * HANDWRITING_WIDER) : byHeight
  const blended = Math.sqrt(byHeight * byWidth)
  const size = Math.min(byHeight * 1.6, Math.max(byHeight * 0.85, blended))
  return Math.min(200, Math.max(10, Math.round(size)))
}

/** Handwriting is about this much wider than the same words typed at the same size. */
const HANDWRITING_WIDER = 1.15

/** A move / resize / turn of a big selection, shown as a picture until release (see `Editor.liveTransform`). */
export interface LiveTransform {
  /** The shapes moving, as they were when it began (still in the store unchanged). */
  shapes: readonly Shape[]
  ids: ReadonlySet<ShapeId>
  /** Page → page map from where they were to where they are now. */
  m: Affine
  /** The selection box now (page space, turned by `rotation` about its centre). */
  frame: { box: Box; rotation: number }
}

/** Paste offset when pasting repeatedly without a target point. */
const PASTE_STEP = 24

/**
 * The editor: one object that owns the document (`store`), the camera, the selection, the
 * active tool, styles for new shapes, theme and text editing, and exposes the operations the
 * UI and tools need.
 *
 * Data flow:
 *   DOM input → InputManager → Tool → Editor/Store mutation
 *   → listeners: Renderer.requestRender() (next animation frame) and React (useEditorValue)
 *
 * The editor works without React; React only reads from it (subscribe) and calls methods.
 * Every getter returns either a primitive or an object that is replaced (never mutated) when
 * it changes, so React selectors can compare with ===.
 */
export class Editor {
  readonly store = new Store()

  private _camera: Camera = { x: 0, y: 0, z: 1 }
  private _selected: ReadonlySet<ShapeId> = new Set()
  /** The selection was made for the user (a shape that just snapped), not by them: see `select`. */
  private _softSelection = false
  private _toolId: ToolId = 'draw'
  private _style: ShapeStyle = DEFAULT_STYLE
  private _geo: GeoKind = 'rectangle'
  private _noteColor: NoteColor = 'yellow'
  /** Font for new text and notes: the last one picked in the format bar. */
  private _font: string = DEFAULT_FONT
  /**
   * The highlighter keeps its own colour (a marker yellow to start with): switching between
   * pen and highlighter swaps the current colour, so each remembers what it was set to.
   */
  private inkSlots: Record<InkSlotId, InkSettings> = loadInkSlots()
  /**
   * Fill colour for new shapes: the one last picked for a shape's fill in its format bar
   * (custom mixes included), so the next shapes come out filled the same way. Absent = filled
   * (if at all) in the outline colour, as set by the fill style.
   */
  private _fillColor: string | undefined = undefined
  private _dark = false
  private _hoveredId: ShapeId | null = null
  /** The corner highlighted for rounding on its own (tap a rounding dot), if any. */
  private _activeCorner: { id: ShapeId; index: number } | null = null
  /** The eyedropper's magnifier (screen point under the pointer), while it's up or closing. */
  private _loupe: Loupe | null = null
  private _lasso: readonly Vec[] | null = null
  /** The brush (cutting) eraser unless the whole-object eraser is chosen. */
  private _eraserMode: EraserMode = 'stroke'
  /** Eraser radius in page units, the same at every zoom (the size slider in the eraser menu). */
  private _eraserSize = ERASER_SIZE_DEFAULT
  private _eraserCursor: { p: Vec; r: number } | null = null
  private _snapPreview: { shape: Shape; strokeId: ShapeId } | null = null
  private _guides: readonly Guide[] = []
  private _live: LiveTransform | null = null
  private _contextMenu: ContextMenuState | null = null
  private _textPrompt: ContextMenuState | null = null
  private _overlapPicker: OverlapPicker | null = null
  /**
   * Offer a choice of keyboard or voice when the pen taps with the text tool (set by the app
   * where voice input works); otherwise the pen starts typing right away.
   */
  offerVoiceForText = false
  private clipboard: Shape[] = []
  private _hasClipboard = false
  private pasteCount = 0
  private _editingId: ShapeId | null = null
  private _erasingIds: ReadonlySet<ShapeId> = new Set()
  private _laser: LaserPoint[] = []
  private _inputPolicy: InputPolicy = { penFirst: true, mouseIsPen: true }
  /** The edited text was created by this edit session (an empty result leaves no trace). */
  private editingCreated = false
  private viewport = { w: 0, h: 0 }
  private _drawContext: DrawContext = { dark: false, customColors: {} }
  private htmlShapesCache: { version: number; shapes: HtmlShape[] } = { version: -1, shapes: [] }
  private htmlLayersCache: { version: number; layers: HtmlLayers } = { version: -1, layers: { under: [], over: [] } }

  private readonly tools: Record<ToolId, Tool>
  private readonly listeners = new Set<() => void>()
  private renderer: Renderer | null = null
  private canvas: HTMLCanvasElement | null = null
  /** The text overlay registers its <textarea> here, so editing can focus it synchronously (mobile keyboards need that). */
  textInput: HTMLTextAreaElement | null = null

  constructor(snapshot?: DocSnapshot | null) {
    this.tools = createTools(this)
    this._style = { ...this._style, ...this.inkSlots.pen }
    if (snapshot) this.loadSnapshot(snapshot)
    this.store.subscribe(this.onStoreChange)
  }

  // ---------- lifecycle ----------

  /**
   * Attach to the shapes canvas and the overlay canvas above it (selection chrome; it also
   * receives all pointer input). Returns the cleanup function.
   */
  mount(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement): () => void {
    this.canvas = overlay
    this.renderer = new Renderer(canvas, overlay, this)
    const detachInput = new InputManager(overlay, this).attach()
    this.setCursor(this.tool.cursor)
    // Web fonts (the handwritten ones) load after first paint: re-measure text when they arrive.
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined
    const onFonts = () => {
      resetTextMeasurements()
      this.htmlLayersCache = { version: -1, layers: { under: [], over: [] } }
      this.changed()
    }
    fonts?.addEventListener('loadingdone', onFonts)
    return () => {
      fonts?.removeEventListener('loadingdone', onFonts)
      detachInput()
      this.renderer?.dispose()
      this.renderer = null
      this.canvas = null
    }
  }

  /** Subscribe to any editor change (document, camera, selection, tool…). Stable reference for useSyncExternalStore. */
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /**
   * A pointer is down on the canvas (drawing, dragging, resizing, pinching). Meanwhile the UI
   * (React) hears about changes at most once per frame, in step with the canvas redraw, instead
   * of on every pointer event (pens report up to 240 a second). Released: it catches up at once.
   */
  private interacting = false
  private notifyFrame = 0

  setInteracting(on: boolean) {
    if (on === this.interacting) return
    this.interacting = on
    if (!on && this.notifyFrame) {
      cancelAnimationFrame(this.notifyFrame)
      this.notifyFrame = 0
      this.notify()
    }
  }

  private changed() {
    this.renderer?.requestRender()
    if (this.interacting && typeof requestAnimationFrame === 'function') {
      this.notifyFrame ||= requestAnimationFrame(() => {
        this.notifyFrame = 0
        this.notify()
      })
      return
    }
    this.notify()
  }

  private notify() {
    for (const l of this.listeners) l()
  }

  private onStoreChange = () => {
    // Drop references to shapes that no longer exist (deleted, undone).
    const s = this.store
    if ([...this._selected].some((id) => !s.get(id))) {
      this._selected = new Set([...this._selected].filter((id) => s.get(id)))
      if (!this._selected.size) this._softSelection = false
    }
    if (this._hoveredId && !s.get(this._hoveredId)) this._hoveredId = null
    if (this._editingId && !s.get(this._editingId)) this._editingId = null
    this.refreshDrawContext()
    this.changed()
  }

  getSnapshot(): DocSnapshot {
    return { version: 2, shapes: [...this.store.getAll()], meta: this.store.getMeta(), camera: this._camera }
  }

  /** Replace the document (opening another canvas, importing a file). Clears history. */
  loadSnapshot(snapshot: DocSnapshot) {
    this.tool.onCancel()
    this._editingId = null
    this._selected = new Set()
    this._hoveredId = null
    this._lasso = null
    this._contextMenu = null
    this._erasingIds = new Set()
    this._currentFrameId = null
    this.stopGlide()
    this.store.load(snapshot.shapes ?? [], snapshot.meta ?? {})
    this._camera = snapshot.camera ?? { x: 0, y: 0, z: 1 }
    this.refreshDrawContext()
    this.changed()
  }

  // ---------- read-only state ----------

  get camera(): Camera {
    return this._camera
  }
  get selectedIds(): ReadonlySet<ShapeId> {
    return this._selected
  }
  /**
   * The selection was made automatically (a shape that just snapped into place): its format bar
   * shows, but the pen keeps drawing. A pen press away from it, or anywhere but its handles,
   * deselects it and draws as usual.
   */
  get selectionIsSoft() {
    return this._softSelection
  }
  get toolId(): ToolId {
    return this._toolId
  }
  get tool(): Tool {
    return this.tools[this._toolId]
  }
  getTool(id: ToolId): Tool {
    return this.tools[id]
  }
  /** Style for new shapes. */
  get style(): ShapeStyle {
    return this._style
  }
  get geo(): GeoKind {
    return this._geo
  }
  get noteColor(): NoteColor {
    return this._noteColor
  }
  get isDark() {
    return this._dark
  }
  get hoveredId() {
    return this._hoveredId
  }
  /** The corner highlighted for rounding alone (only while its shape is the selection). */
  get activeCorner() {
    const c = this._activeCorner
    return c && this._selected.size === 1 && this._selected.has(c.id) ? c : null
  }
  /** Highlight one corner of the selected shape (or none): rounding then changes it alone. */
  setActiveCorner(corner: { id: ShapeId; index: number } | null) {
    this._activeCorner = corner
    this.changed()
  }
  get loupe() {
    return this._loupe
  }
  /** Redraw on the next frame (something drawn changed outside the document). */
  requestRender() {
    this.renderer?.requestRender()
  }
  /** Show the eyedropper's magnifier at a point (it pops open if it isn't up). */
  showLoupe(screen: Vec, page: Vec, pointer: PointerKind) {
    const l = this._loupe
    const openedAt = l && l.closingAt === null ? l.openedAt : performance.now()
    this._loupe = { screen, page, pointer, openedAt, closingAt: null }
    this.renderer?.requestRender()
  }
  /** Close the magnifier (it shrinks away). */
  hideLoupe() {
    if (!this._loupe || this._loupe.closingAt !== null) return
    this._loupe = { ...this._loupe, closingAt: performance.now() }
    this.renderer?.requestRender()
  }
  /** The magnifier has finished closing. */
  dropLoupe() {
    this._loupe = null
  }

  /**
   * The colour the eyedropper takes at `page` (as a hex, for the magnifier's ring): the colour
   * of the object there, or for a picture the pixel's colour (`pixel`). Null: nothing to take.
   */
  eyedropperPreview(page: Vec, pointer: PointerKind, pixel: string | null): string | null {
    const s = this.pickShape(page, pointer)
    if (!s) return null
    const c = this.colorAt(s, page, pixel)
    return c === null ? null : HEX_RE.test(c) ? c : resolveColor(c, this._dark, this.drawContext.customColors).solid
  }

  /**
   * The colour the eyedropper takes from `s` at `page` (a palette token or hex): a sticker's
   * paper; a filled shape's inside when the point is inside it (its outline when on the
   * outline); a picture's pixel (`pixel`); otherwise the object's own colour.
   */
  private colorAt(s: Shape, page: Vec, pixel: string | null): string | null {
    // A text box has no paper: its text colour.
    if (s.type === 'note') return s.bare ? (s.textColor ?? s.style.color) : noteSwatchOf(s).fill
    if (isHtmlShape(s)) return pixel
    if (s.type === 'geo') {
      const filled = s.style.fill !== 'none'
      const onOutline = !s.noStroke && distanceToOutline(s, page) <= getStrokeWidth(s) / 2 + this.hitTolerance('pen')
      if (filled && (s.noStroke || (!onOutline && insideOutline(s, page)))) {
        const token = s.fillColor ?? s.style.color
        // A tinted fill shows a lighter colour than its token: take what's shown.
        return s.style.fill === 'semi' ? resolveColor(token, this._dark, this.drawContext.customColors).semi : token
      }
    }
    return s.style.color
  }

  /** Eyedropper lifted at a point: take the look of what's there, or leave if nothing is. */
  eyedropAt(page: Vec, screen: Vec, pointer: PointerKind) {
    const hit = this.pickShape(page, pointer)
    const pixel = hit && isHtmlShape(hit) && hit.type !== 'note' ? sampleScene(this, screen)?.hex ?? null : null
    // Picking for a colour panel: just the colour, handed to it (the selection stays as it is).
    const forPanel = this._colorPick
    if (forPanel) {
      const c = hit ? this.colorAt(hit, page, pixel) : null
      this.endEyedropper()
      if (c !== null) forPanel(HEX_RE.test(c) ? c.toLowerCase() : resolveColor(c, this._dark, this.drawContext.customColors).solid)
      return
    }
    if (!hit) return this.endEyedropper()
    this.takeStyleFrom(hit, this.colorAt(hit, page, pixel) ?? undefined)
  }
  /** Lasso loop being drawn (page space), or null. */
  get lasso() {
    return this._lasso
  }
  get eraserMode() {
    return this._eraserMode
  }
  /**
   * Hold-to-straighten preview: the shape a stroke would become (drawn faintly over the
   * dimmed stroke) while the pen is still down. Not part of the document.
   */
  get snapPreview() {
    return this._snapPreview
  }

  /** A checklist item whose area is being dragged out (its outline shows meanwhile). */
  private _zoneEdit: ShapeId | null = null
  get zoneEdit() {
    return this._zoneEdit
  }
  setZoneEdit(id: ShapeId | null) {
    if (id === this._zoneEdit) return
    this._zoneEdit = id
    this.renderer?.requestRender()
  }

  setSnapPreview(preview: { shape: Shape; strokeId: ShapeId } | null) {
    this._snapPreview = preview
    this.renderer?.requestRender()
  }

  /**
   * A move / resize / turn of a big selection in progress (see SelectTool): the selected shapes
   * stay as they were in the store, and the renderer draws them as one cached picture mapped by
   * `m`; the selection box follows `frame`. The shapes themselves change once, on release.
   */
  get liveTransform() {
    return this._live
  }

  setLiveTransform(t: LiveTransform | null) {
    const toggled = !this._live !== !t
    this._live = t
    // Starting and ending tell the UI (the object menu hides while it moves); the moves only redraw.
    if (toggled) this.changed()
    else this.renderer?.requestRender()
  }

  /** Alignment guides shown while dragging (page space). */
  get guides() {
    return this._guides
  }

  setGuides(guides: readonly Guide[]) {
    if (!guides.length && !this._guides.length) return
    this._guides = guides
    this.renderer?.requestRender()
  }

  /**
   * Smart alignment while moving the selection: nudge the move `d` (page units) so that the
   * selection's left/centre/right or top/middle/bottom lines up with the same lines of another
   * object in view, when within a few screen pixels. Returns the adjusted move and the guide
   * lines to show for each alignment that snapped.
   */
  alignMove(start: Box, d: Vec): { d: Vec; guides: Guide[] } {
    const tol = ALIGN_SNAP_PX / this._camera.z
    const view = expandBox(this.getViewportPageBounds(), 100 / this._camera.z)
    const others: Box[] = []
    for (const s of this.store.getAll()) {
      if (this._selected.has(s.id)) continue
      const b = getBounds(s)
      if (boxesOverlap(b, view)) others.push(b)
      if (others.length > 400) break
    }
    const lines = (b: Box, axis: 'x' | 'y') => (axis === 'x' ? [b.x, b.x + b.w / 2, b.x + b.w] : [b.y, b.y + b.h / 2, b.y + b.h])
    const out = { ...d }
    const guides: Guide[] = []
    for (const axis of ['x', 'y'] as const) {
      const moved = lines({ ...start, x: start.x + d.x, y: start.y + d.y }, axis)
      let best: number | null = null
      for (const o of others) {
        for (const v of lines(o, axis)) {
          for (const m of moved) {
            const diff = v - m
            if (Math.abs(diff) <= tol && (best === null || Math.abs(diff) < Math.abs(best))) best = diff
          }
        }
      }
      // Equal spacing with neighbours, when that's the closer snap.
      const moving = { ...start, x: start.x + d.x, y: start.y + d.y }
      const spaced = spacingSnap(axis, moving, others, tol)
      if (spaced && (best === null || Math.abs(spaced.diff) < Math.abs(best))) {
        out[axis] += spaced.diff
        guides.push(...spaced.guides)
        continue
      }
      if (best === null) {
        // Nothing to line up with: squared / ruled paper snaps to its lines.
        const g = this.gridSnapDelta(axis, moving)
        if (g !== null) out[axis] += g
        continue
      }
      out[axis] += best
      // A guide through every line that now coincides, spanning the objects involved.
      const final = { ...start, x: start.x + out.x, y: start.y + out.y }
      for (const m of lines(final, axis)) {
        const matched = others.filter((o) => lines(o, axis).some((v) => Math.abs(v - m) < 0.5 / this._camera.z))
        if (!matched.length) continue
        const span = [final, ...matched]
        const from = Math.min(...span.map((b) => (axis === 'x' ? b.y : b.x)))
        const to = Math.max(...span.map((b) => (axis === 'x' ? b.y + b.h : b.x + b.w)))
        guides.push({ axis, at: m, from, to })
      }
    }
    return { d: out, guides }
  }

  /** Boxes of the objects in view other than the selection (alignment targets). */
  private alignTargets(): Box[] {
    const view = expandBox(this.getViewportPageBounds(), 100 / this._camera.z)
    const others: Box[] = []
    for (const s of this.store.getAll()) {
      if (this._selected.has(s.id)) continue
      const b = getBounds(s)
      if (boxesOverlap(b, view)) others.push(b)
      if (others.length > 400) break
    }
    return others
  }

  /**
   * Smart snapping while resizing: the edge being dragged (`edge`, page units, on `axis`),
   * whose opposite edge stays at `anchor`, snaps when within a few screen pixels to another
   * object's edge or centre line, or to the position that gives the selection the same width
   * (height) as another object. Returns the snapped edge, or null when nothing is close.
   */
  snapResizeEdge(axis: 'x' | 'y', edge: number, anchor: number): number | null {
    const tol = ALIGN_SNAP_PX / this._camera.z
    let best: number | null = null
    const consider = (v: number) => {
      if (Math.abs(v - edge) <= tol && (best === null || Math.abs(v - edge) < Math.abs(best - edge))) best = v
    }
    const dir = Math.sign(edge - anchor) || 1
    for (const o of this.alignTargets()) {
      const [start, size] = axis === 'x' ? [o.x, o.w] : [o.y, o.h]
      consider(start)
      consider(start + size / 2)
      consider(start + size)
      consider(anchor + dir * size) // same width / height
    }
    if (best !== null) return best
    // Nothing to line up with: squared / ruled paper snaps the edge to its nearest line (the
    // outline's centre line, for one shape), never collapsing it onto the fixed side.
    const step = this.gridStep(axis)
    if (step === null) return null
    const inset = this.gridInset()
    let line = nearestLine(edge - dir * inset, step)
    if ((line - (anchor + dir * inset)) * dir < step / 2) line = nearestLine(anchor + dir * inset, step) + dir * step
    return line + dir * inset
  }

  // ---------- point snapping (lines, arrows, corners: see pointSnap.ts) ----------

  private _pointSnap: PointSnap | null = null
  /** What a point being placed has just snapped to (for the marker), or null. */
  get pointSnap() {
    return this._pointSnap
  }
  setPointSnap(snap: PointSnap | null) {
    if (!snap && !this._pointSnap) return
    this._pointSnap = snap
    this.renderer?.requestRender()
  }
  clearPointSnap() {
    this.setPointSnap(null)
  }

  /**
   * Snap a point being placed (a line's or arrow's end, a bend, a shape's corner) to what's
   * drawn nearby: a vertex, a crossing, a line or outline, within POINT_SNAP_PX on screen;
   * otherwise (with grid snapping on, and `grid` not false) to the paper's nearest grid node.
   * `exclude`: shapes not to snap to (the one being drawn or edited). Shows the marker unless
   * `show` is false. Null: nothing to snap to (the point stays where it is).
   */
  snapPlacedPoint(p: Vec, opts: { exclude?: Iterable<ShapeId>; grid?: boolean; show?: boolean } = {}): PointSnap | null {
    const z = this._camera.z
    const tol = POINT_SNAP_PX / z
    const exclude = new Set(opts.exclude ?? [])
    const near: Shape[] = []
    for (const s of this.store.getAll()) {
      if (exclude.has(s.id)) continue
      if (boxContainsPoint(expandBox(getBounds(s), tol), p)) near.push(s)
    }
    const grid = opts.grid === false ? null : { x: this.gridStep('x'), y: this.gridStep('y') }
    const snap = snapPoint(p, snapGeometry(near), tol, grid)
    if (opts.show !== false) this.setPointSnap(snap)
    return snap
  }

  /** Grid spacing (page units) that snapping uses on `axis` now, or null when that axis doesn't snap. */
  gridStep(axis: 'x' | 'y'): number | null {
    const bg = this.background
    const axes = this._gridSnap ? snapAxes(bg) : null
    return axes && axes[axis] ? patternStepPage(bg, this._camera.z) : null
  }

  /**
   * How far inside the selection box the line that snaps lies: one shape with an outline snaps
   * its outline's centre line (so its border sits on the grid line), anything else its box.
   */
  private gridInset(): number {
    if (this._selected.size !== 1) return 0
    const s = this.getSelectedShapes()[0]
    if (!s || !(s.type === 'geo' || s.type === 'line' || s.type === 'arrow') || (s.type === 'geo' && s.noStroke)) return 0
    return getStrokeWidth(s) / 2
  }

  /** The shift that puts `box`'s nearer edge (by `gridInset`) on a grid line, or null when `axis` doesn't snap. */
  private gridSnapDelta(axis: 'x' | 'y', box: Box): number | null {
    const step = this.gridStep(axis)
    if (step === null) return null
    const inset = this.gridInset()
    const [lo, size] = axis === 'x' ? [box.x, box.w] : [box.y, box.h]
    const a = lo + inset
    const b = lo + size - inset
    const da = nearestLine(a, step) - a
    const db = nearestLine(b, step) - b
    return Math.abs(da) <= Math.abs(db) ? da : db
  }

  // ---------- canvas paper ----------

  /** This canvas's paper (saved with it). */
  get background(): CanvasBackground {
    const b = this.store.getMeta().background
    return isCanvasBackground(b) ? b : DEFAULT_BACKGROUND
  }
  setBackground(bg: CanvasBackground) {
    if (bg === this.background) return
    const meta = { ...this.store.getMeta() }
    if (bg === DEFAULT_BACKGROUND) delete meta.background
    else meta.background = bg
    this.store.setMeta(meta)
  }

  /** Squared and ruled paper snap moved and resized objects to their lines (on unless turned off). */
  private _gridSnap = loadFlag(GRID_SNAP_KEY, true)
  get gridSnap() {
    return this._gridSnap
  }
  setGridSnap(on: boolean) {
    if (on === this._gridSnap) return
    this._gridSnap = on
    saveFlag(GRID_SNAP_KEY, on)
    this.changed()
  }

  /**
   * Guides for a selection resized to `box`, on the axes that snapped: a line through each of
   * its edges/centres that lines up with another object (spanning both), and, where its width
   * or height now equals another object's, a line along that object's matching side and its own.
   */
  resizeGuides(box: Box, axes: readonly ('x' | 'y')[]): Guide[] {
    const eps = 0.5 / this._camera.z
    const others = this.alignTargets()
    const guides: Guide[] = []
    const lines = (b: Box, axis: 'x' | 'y') => (axis === 'x' ? [b.x, b.x + b.w / 2, b.x + b.w] : [b.y, b.y + b.h / 2, b.y + b.h])
    for (const axis of axes) {
      for (const m of lines(box, axis)) {
        const matched = others.filter((o) => lines(o, axis).some((v) => Math.abs(v - m) < eps))
        if (!matched.length) continue
        const span = [box, ...matched]
        const from = Math.min(...span.map((b) => (axis === 'x' ? b.y : b.x)))
        const to = Math.max(...span.map((b) => (axis === 'x' ? b.y + b.h : b.x + b.w)))
        guides.push({ axis, at: m, from, to })
      }
      // Same size as another object: mark both sides (along the other axis).
      const size = axis === 'x' ? box.w : box.h
      const twin = others.find((o) => Math.abs((axis === 'x' ? o.w : o.h) - size) < eps)
      if (twin && !guides.some((g) => g.axis === axis)) {
        for (const b of [box, twin]) {
          const at = axis === 'x' ? b.y + b.h + 6 / this._camera.z : b.x + b.w + 6 / this._camera.z
          const [from, to] = axis === 'x' ? [b.x, b.x + b.w] : [b.y, b.y + b.h]
          guides.push({ axis: axis === 'x' ? 'y' : 'x', at, from, to })
        }
      }
    }
    return guides
  }

  get eraserSize() {
    return this._eraserSize
  }

  setEraserSize(size: number) {
    const next = clamp(size, ERASER_SIZE_MIN, ERASER_SIZE_MAX)
    if (next === this._eraserSize) return
    this._eraserSize = next
    this.changed()
  }

  get eraserCursor() {
    return this._eraserCursor
  }
  get contextMenu() {
    return this._contextMenu
  }
  /** The list of overlapping objects to choose from (a tap where several overlap), if open. */
  get overlapPicker() {
    return this._overlapPicker
  }

  /**
   * Every object a pointer of this type touches at `page`, topmost first, one entry per group
   * (its topmost member). For telling apart objects stacked on each other.
   */
  shapesAt(page: Vec, type: PointerKind): Shape[] {
    const tol = this.hitTolerance(type)
    const out: Shape[] = []
    const groups = new Set<string>()
    for (const s of this.getHitOrder()) {
      if (!hitTest(s, page, tol)) continue
      if (s.groupId) {
        if (groups.has(s.groupId)) continue
        groups.add(s.groupId)
      }
      out.push(s)
    }
    return out
  }

  /** Show the overlapping objects at a tap to choose from (nothing is selected meanwhile). */
  openOverlapPicker(ids: ShapeId[], screen: Vec) {
    this.selectNone()
    this._overlapPicker = { ids, screen }
    this.changed()
  }

  closeOverlapPicker() {
    if (!this._overlapPicker) return
    this._overlapPicker = null
    this._hoveredId = null
    this.changed()
  }

  /** Pick one of the overlapping objects: it's selected and the list closes. */
  pickOverlapping(id: ShapeId) {
    this._overlapPicker = null
    this._hoveredId = null
    this.select([id])
  }

  /** The "Keyboard or Voice?" choice for new text, open at a point (pen tap with the text tool). */
  get textPrompt() {
    return this._textPrompt
  }
  get hasClipboard() {
    return this._hasClipboard
  }
  get editingId() {
    return this._editingId
  }
  get erasingIds() {
    return this._erasingIds
  }
  get laserPoints(): readonly LaserPoint[] {
    return this._laser
  }
  get viewportSize() {
    return this.viewport
  }
  get inputPolicy(): InputPolicy {
    return this._inputPolicy
  }
  get customColors(): Record<string, string> {
    return this.store.getMeta().customColors ?? NO_CUSTOM_COLORS
  }
  /** Theme + custom colors, for drawing. Replaced when either changes. */
  get drawContext(): DrawContext {
    return this._drawContext
  }

  private refreshDrawContext() {
    const customColors = this.customColors
    const dc = this._drawContext
    if (dc.dark !== this._dark || dc.customColors !== customColors) this._drawContext = { dark: this._dark, customColors }
  }

  /** Shapes rendered as HTML, back to front. Cached per document version. */
  /** HTML shapes split into the layers under and over the canvas (see layers.ts). Cached. */
  getHtmlLayers(): HtmlLayers {
    if (this.htmlLayersCache.version !== this.store.version) {
      this.htmlLayersCache = { version: this.store.version, layers: splitHtmlLayers(this.store.getAll()) }
    }
    return this.htmlLayersCache.layers
  }

  getHtmlShapes(): HtmlShape[] {
    if (this.htmlShapesCache.version !== this.store.version) {
      this.htmlShapesCache = { version: this.store.version, shapes: this.store.getAll().filter(isHtmlShape) }
    }
    return this.htmlShapesCache.shapes
  }

  // ---------- camera ----------

  screenToPage(p: Vec): Vec {
    const { x, y, z, r = 0 } = this._camera
    const dx = p.x - x
    const dy = p.y - y
    if (!r) return { x: dx / z, y: dy / z }
    const c = Math.cos(r)
    const sn = Math.sin(r)
    return { x: (c * dx + sn * dy) / z, y: (-sn * dx + c * dy) / z }
  }

  pageToScreen(p: Vec): Vec {
    const { x, y, z, r = 0 } = this._camera
    if (!r) return { x: p.x * z + x, y: p.y * z + y }
    const c = Math.cos(r)
    const sn = Math.sin(r)
    return { x: (c * p.x - sn * p.y) * z + x, y: (sn * p.x + c * p.y) * z + y }
  }

  /** The view's rotation (radians, 0 = upright). */
  get rotation(): number {
    return this._camera.r ?? 0
  }

  /** The camera as a canvas transform [a, b, c, d, e, f] (page → screen), times `k` (device pixels). */
  cameraMatrix(k = 1): [number, number, number, number, number, number] {
    const { x, y, z, r = 0 } = this._camera
    const c = Math.cos(r) * z * k
    const sn = Math.sin(r) * z * k
    return [c, sn, -sn, c, x * k, y * k]
  }

  /** The page area (axis-aligned) covering a screen rectangle; with the view turned, the box around it. */
  screenBoxToPage(b: Box): Box {
    if (!this._camera.r) {
      const p = this.screenToPage(b)
      return { x: p.x, y: p.y, w: b.w / this._camera.z, h: b.h / this._camera.z }
    }
    const pts = [
      this.screenToPage({ x: b.x, y: b.y }),
      this.screenToPage({ x: b.x + b.w, y: b.y }),
      this.screenToPage({ x: b.x + b.w, y: b.y + b.h }),
      this.screenToPage({ x: b.x, y: b.y + b.h }),
    ]
    const xs = pts.map((q) => q.x)
    const ys = pts.map((q) => q.y)
    const x = Math.min(...xs)
    const y = Math.min(...ys)
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
  }

  getViewportPageBounds(): Box {
    return this.screenBoxToPage({ x: 0, y: 0, w: this.viewport.w, h: this.viewport.h })
  }

  getViewportPageCenter(): Vec {
    return this.screenToPage({ x: this.viewport.w / 2, y: this.viewport.h / 2 })
  }

  setViewportSize(w: number, h: number) {
    this.viewport = { w, h }
    this.changed()
  }

  setCamera(camera: Camera) {
    // Moving the view yourself stops a glide to a frame.
    if (!this.gliding) this.stopGlide()
    const c = this._camera
    // Upright is stored without an angle (and angles kept within ±180°).
    const r = camera.r ? Math.atan2(Math.sin(camera.r), Math.cos(camera.r)) : 0
    const next: Camera = r ? { x: camera.x, y: camera.y, z: camera.z, r } : { x: camera.x, y: camera.y, z: camera.z }
    if (c.x === next.x && c.y === next.y && c.z === next.z && (c.r ?? 0) === r) return
    this._camera = next
    this.changed()
  }

  panBy(dx: number, dy: number) {
    const c = this._camera
    this.setCamera({ ...c, x: c.x + dx, y: c.y + dy })
  }

  /**
   * Zoom to `z` (and turn to `r`, default: as now) while keeping page point `page` at screen
   * point `screen` (pinch, wheel).
   */
  setCameraAround(page: Vec, screen: Vec, z: number, r = this._camera.r ?? 0) {
    this.setCamera(cameraAround(page, screen, clamp(z, MIN_ZOOM, MAX_ZOOM), r))
  }

  /** Turn the view upright again (a short glide, about the middle of the screen). */
  resetRotation(instant = false) {
    if (!this._camera.r) return
    const mid = { x: this.viewport.w / 2, y: this.viewport.h / 2 }
    this.glideTo(cameraAround(this.screenToPage(mid), mid, this._camera.z, 0), instant)
  }

  zoomAt(screen: Vec, z: number) {
    this.setCameraAround(this.screenToPage(screen), screen, z)
  }

  zoomBy(factor: number) {
    this.zoomAt({ x: this.viewport.w / 2, y: this.viewport.h / 2 }, this._camera.z * factor)
  }

  resetZoom() {
    this.zoomAt({ x: this.viewport.w / 2, y: this.viewport.h / 2 }, 1)
  }

  getContentBounds(): Box | null {
    return unionBoxes(this.store.getAll().map(getBounds))
  }

  zoomToFit() {
    const b = this.getContentBounds()
    if (!b) return this.setCamera({ x: 0, y: 0, z: 1, r: this._camera.r })
    const pad = 64
    const z = clamp(Math.min((this.viewport.w - pad * 2) / (b.w || 1), (this.viewport.h - pad * 2) / (b.h || 1)), MIN_ZOOM, 1)
    this.setCameraAround({ x: b.x + b.w / 2, y: b.y + b.h / 2 }, { x: this.viewport.w / 2, y: this.viewport.h / 2 }, z)
  }

  // ---------- frames (saved views) ----------

  /** The frame last gone to or added: where ‹ and › step from. */
  private _currentFrameId: string | null = null
  private glideFrame = 0
  private gliding = false

  get frames(): readonly Frame[] {
    return this.store.getMeta().frames ?? EMPTY_FRAMES
  }
  get currentFrameId(): string | null {
    return this._currentFrameId && this.frames.some((f) => f.id === this._currentFrameId) ? this._currentFrameId : null
  }

  /** The camera that shows `f`: its zoom and area exactly on a screen the same size, else fitted and centred. */
  cameraForFrame(f: Frame): Camera {
    const { w, h } = this.viewport
    const z = clamp(Math.min(w / (f.w || 1), h / (f.h || 1)), MIN_ZOOM, MAX_ZOOM)
    return cameraAround({ x: f.x + f.w / 2, y: f.y + f.h / 2 }, { x: w / 2, y: h / 2 }, z, f.r ?? 0)
  }

  /** The view now as a frame's area: centred on the screen's middle, unturned, and its rotation. */
  private viewAsFrame(): Pick<Frame, 'x' | 'y' | 'w' | 'h' | 'z' | 'r'> {
    const c = this.getViewportPageCenter()
    const { z, r } = this._camera
    const w = this.viewport.w / z
    const h = this.viewport.h / z
    return { x: c.x - w / 2, y: c.y - h / 2, w, h, z, ...(r ? { r } : {}) }
  }

  /** Save what's on screen now as a new frame, after the current one (else at the end). Undoable. */
  addFrame(): Frame {
    const frames = this.frames
    const used = frames.map((f) => /^Frame (\d+)$/.exec(f.name)?.[1]).filter(Boolean).map(Number)
    const n = Math.max(frames.length, ...used) + 1
    const frame: Frame = { id: createId(), name: `Frame ${n}`, ...this.viewAsFrame() }
    const at = this.currentFrameId ? frames.findIndex((f) => f.id === this.currentFrameId) + 1 : frames.length
    this.setFrames([...frames.slice(0, at), frame, ...frames.slice(at)])
    this._currentFrameId = frame.id
    this.changed()
    return frame
  }

  removeFrame(id: string) {
    const frames = this.frames
    const i = frames.findIndex((f) => f.id === id)
    if (i < 0) return
    if (this._currentFrameId === id) this._currentFrameId = null
    this.setFrames(frames.filter((f) => f.id !== id))
  }

  renameFrame(id: string, name: string) {
    const clean = name.trim().slice(0, 60)
    const frames = this.frames
    if (!clean || !frames.some((f) => f.id === id && f.name !== clean)) return
    this.setFrames(frames.map((f) => (f.id === id ? { ...f, name: clean } : f)))
  }

  /** Save what's on screen now into an existing frame (keeps its name and place). */
  updateFrame(id: string) {
    const frames = this.frames
    if (!frames.some((f) => f.id === id)) return
    const view = this.viewAsFrame()
    this.setFrames(frames.map((f) => (f.id === id ? { id: f.id, name: f.name, ...view } : f)))
    this._currentFrameId = id
    this.changed()
  }

  /** Move a frame one place earlier (-1) or later (+1) in the list. */
  moveFrame(id: string, by: -1 | 1) {
    const frames = [...this.frames]
    const i = frames.findIndex((f) => f.id === id)
    const j = i + by
    if (i < 0 || j < 0 || j >= frames.length) return
    ;[frames[i], frames[j]] = [frames[j], frames[i]]
    this.setFrames(frames)
  }

  /** Show a frame: a short glide there (instant when reduced motion is asked for, or `instant`). */
  goToFrame(id: string, instant = false) {
    const f = this.frames.find((q) => q.id === id)
    if (!f) return
    this._currentFrameId = id
    this.glideTo(this.cameraForFrame(f), instant)
    this.changed()
  }

  /** The next (+1) or previous (-1) frame from the current one; with none current, the first or last. */
  stepFrame(by: -1 | 1) {
    const frames = this.frames
    if (!frames.length) return
    const cur = this.currentFrameId
    const i = cur ? frames.findIndex((f) => f.id === cur) + by : by > 0 ? 0 : frames.length - 1
    if (i < 0 || i >= frames.length) return
    this.goToFrame(frames[i].id)
  }

  /** Can ‹ / › go anywhere? */
  canStepFrame(by: -1 | 1): boolean {
    const frames = this.frames
    if (!frames.length) return false
    const cur = this.currentFrameId
    if (!cur) return true
    const i = frames.findIndex((f) => f.id === cur) + by
    return i >= 0 && i < frames.length
  }

  private setFrames(frames: Frame[]) {
    const meta = { ...this.store.getMeta() }
    if (frames.length) meta.frames = frames
    else delete meta.frames
    this.store.setMeta(meta)
  }

  private stopGlide() {
    if (this.glideFrame) cancelAnimationFrame(this.glideFrame)
    this.glideFrame = 0
  }

  /** Move the camera to `to`: eased, zooming evenly (in log scale) and turning the short way while the centre travels. */
  private glideTo(to: Camera, instant: boolean) {
    this.stopGlide()
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (instant || reduce || typeof requestAnimationFrame !== 'function') return this.setCamera(to)
    const { w, h } = this.viewport
    const mid = { x: w / 2, y: h / 2 }
    // Page points at the screen centre, before and after.
    const c0 = this.screenToPage(mid)
    const c1 = pageAt(to, mid)
    const l0 = Math.log(this._camera.z)
    const l1 = Math.log(to.z)
    const r0 = this._camera.r ?? 0
    const dr = Math.atan2(Math.sin((to.r ?? 0) - r0), Math.cos((to.r ?? 0) - r0))
    const ms = 280
    const start = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms)
      const e = 1 - Math.pow(1 - t, 3)
      const z = Math.exp(l0 + (l1 - l0) * e)
      const c = { x: c0.x + (c1.x - c0.x) * e, y: c0.y + (c1.y - c0.y) * e }
      this.gliding = true
      this.setCamera(t >= 1 ? to : cameraAround(c, mid, z, r0 + dr * e))
      this.gliding = false
      this.glideFrame = t >= 1 ? 0 : requestAnimationFrame(step)
    }
    this.glideFrame = requestAnimationFrame(step)
  }

  // ---------- queries ----------

  /** Hit radius in page units: constant on screen, bigger for fingers. */
  hitTolerance(type: PointerKind) {
    return (type === 'touch' ? HIT.touch.tolerance : type === 'pen' ? HIT.pen.tolerance : HIT.mouse.tolerance) / this._camera.z
  }

  /**
   * Extra "slop" for taps: if nothing is hit precisely, the nearest shape within this distance
   * is picked (and a small object lying on a bigger one is picked over it when the tap is near
   * it). Generous for fingers (a fingertip covers ~10 mm), comfortable for a pen.
   */
  hitSlop(type: PointerKind) {
    return (type === 'touch' ? HIT.touch.slop : type === 'pen' ? HIT.pen.slop : HIT.mouse.slop) / this._camera.z
  }

  /** Shapes from visually topmost to bottom: HTML over the canvas, canvas shapes, HTML under it. */
  getShapesTopDown(): Shape[] {
    return this.getHitOrder()
  }

  private getHitOrder(): Shape[] {
    const { over, under } = this.getHtmlLayers()
    const canvasShapes = this.store.getAll().filter((s) => !isHtmlShape(s))
    return [...[...over].reverse(), ...[...canvasShapes].reverse(), ...[...under].reverse()]
  }

  /**
   * The shape under a page point: the topmost one hit within `tolerance`, otherwise (with
   * `slop`) the nearest one within `slop`, so small or thin shapes are easy to tap.
   */
  getShapeAt(page: Vec, tolerance: number, slop = 0): Shape | undefined {
    const order = this.getHitOrder()
    const exactAt = order.findIndex((s) => hitTest(s, page, tolerance))
    const exact = exactAt >= 0 ? order[exactAt] : undefined
    if (slop <= 0) return exact
    if (exact) {
      // Pressed inside something big (a filled shape, a note, a picture): a small object on top
      // of it near the press is what was meant (a short stroke, a dot, a small label).
      const z = this._camera.z
      const big = (b: Box) => Math.max(b.w, b.h) * z > SMALL_TARGET_PX
      if (!big(getBounds(exact)) || !insideOutline(exact, page)) return exact
      let small: Shape | undefined
      let smallDist = slop
      for (let i = 0; i < exactAt; i++) {
        const s = order[i]
        if (big(getBounds(s)) || !hitTest(s, page, slop)) continue
        const d = distanceToShape(s, page)
        if (d < smallDist) {
          small = s
          smallDist = d
        }
      }
      return small ?? exact
    }
    let best: Shape | undefined
    let bestDist = slop
    for (const s of order) {
      if (!hitTest(s, page, slop)) continue // cheap bounds-based reject first
      const d = distanceToShape(s, page)
      if (d < bestDist) {
        best = s
        bestDist = d
      }
    }
    if (best) return best
    // Last resort: inside a hollow closed shape (an unfilled rectangle, circle…). Pick the
    // smallest one containing the point, so nested shapes stay reachable.
    let bestArea = Infinity
    for (const s of order) {
      if (s.type !== 'geo' || !insideOutline(s, page)) continue
      const area = s.w * s.h
      if (area < bestArea) {
        best = s
        bestArea = area
      }
    }
    return best
  }

  /** The shape a pointer of this type is pointing at, with that pointer's tolerance and slop. */
  pickShape(page: Vec, type: PointerKind): Shape | undefined {
    return this.getShapeAt(page, this.hitTolerance(type), this.hitSlop(type))
  }

  /** Shapes entirely inside a closed lasso loop. */
  getShapesInLasso(loop: readonly Vec[]): Shape[] {
    if (loop.length < 3) return []
    const xs = loop.map((p) => p.x)
    const ys = loop.map((p) => p.y)
    const bounds = boxFromPoints({ x: Math.min(...xs), y: Math.min(...ys) }, { x: Math.max(...xs), y: Math.max(...ys) })
    return this.store.getAll().filter((s) => enclosedByLasso(s, loop, bounds))
  }

  getSelectedShapes(): Shape[] {
    return [...this._selected].map((id) => this.store.get(id)).filter((s): s is Shape => !!s)
  }

  getSelectionBounds(): Box | null {
    const live = this._live
    if (live) {
      const { box: b, rotation } = live.frame
      if (!rotation) return b
      const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
      const cos = Math.cos(rotation)
      const sin = Math.sin(rotation)
      return mapBox([cos, sin, -sin, cos, c.x - c.x * cos + c.y * sin, c.y - c.x * sin - c.y * cos], b)
    }
    return unionBoxes(this.getSelectedShapes().map(getBounds))
  }

  /**
   * The selection's shared value for a style key, or the next-shape style when nothing is
   * selected. `null` when the selection is mixed.
   */
  getSharedStyle<K extends keyof ShapeStyle>(key: K): ShapeStyle[K] | null {
    const sel = this.getSelectedShapes()
    if (sel.length === 0) return this._style[key]
    const first = sel[0].style[key]
    return sel.every((s) => s.style[key] === first) ? first : null
  }

  // ---------- selection, hover, lasso, eraser, laser, context menu ----------

  /** Select exactly `ids`. `soft`: selected on the user's behalf (see `selectionIsSoft`). */
  select(ids: Iterable<ShapeId>, opts: { soft?: boolean } = {}) {
    const next = this.withGroups(new Set(ids))
    const soft = !!opts.soft && next.size > 0
    if (soft === this._softSelection && next.size === this._selected.size && [...next].every((id) => this._selected.has(id))) return
    if (this._activeCorner && !next.has(this._activeCorner.id)) this._activeCorner = null
    this._selected = next
    this._softSelection = soft
    this.changed()
  }

  /** `ids` plus every other member of any group among them. */
  private withGroups(ids: Set<ShapeId>): Set<ShapeId> {
    const groups = new Set<string>()
    for (const id of ids) {
      const g = this.store.get(id)?.groupId
      if (g) groups.add(g)
    }
    if (groups.size) for (const s of this.store.getAll()) if (s.groupId && groups.has(s.groupId)) ids.add(s.id)
    return ids
  }

  selectNone() {
    this.select([])
  }

  selectAll() {
    this.select(this.store.getAll().map((s) => s.id))
  }

  setHovered(id: ShapeId | null) {
    if (id === this._hoveredId) return
    this._hoveredId = id
    this.changed()
  }

  setLasso(loop: readonly Vec[] | null) {
    this._lasso = loop
    this.changed()
  }

  setEraserMode(mode: EraserMode) {
    if (mode === this._eraserMode) return
    this._eraserMode = mode
    this.changed()
  }

  /** Circle showing the stroke eraser's reach while it's in use (page space). */
  setEraserCursor(cursor: { p: Vec; r: number } | null) {
    this._eraserCursor = cursor
    this.renderer?.requestRender()
  }

  // ---------- radial quick menu (see radial.ts) ----------

  private _radial: { center: Vec; press: Vec; finger: Vec; pick: RadialPick } | null = null
  /** The radial menu, while it's open: its centre, the press point and the finger (screen), and what it's on. */
  get radial() {
    return this._radial
  }

  /** Open the radial menu for a finger held at `press` (screen). */
  openRadial(press: Vec) {
    this._radial = { center: radialCenter(press, this.viewport.w, this.viewport.h), press, finger: press, pick: { item: null, child: null, open: null } }
    this.changed()
  }

  /**
   * The finger moved (screen): the item in its direction from the centre lights up (angular:
   * see radialPick). Nothing follows the finger, so the menu only redraws when that changes.
   */
  moveRadial(finger: Vec) {
    const r = this._radial
    if (!r) return
    const pick = radialPick(r.center, finger, r.pick)
    const same = pick.item === r.pick.item && pick.child === r.pick.child && pick.open === r.pick.open
    this._radial = { ...r, finger, pick: same ? r.pick : pick }
    if (!same) this.changed()
  }

  /**
   * The finger lifted: what it pointed at is chosen (a group: the one of it used last); nothing
   * pointed at changes nothing. Returns what was chosen (an item id), if anything.
   */
  releaseRadial(): string | null {
    const r = this._radial
    if (!r) return null
    this._radial = null
    const id = r.pick.child ?? r.pick.item
    if (id) this.applyRadial(id, r.press)
    this.changed()
    return id
  }

  /** Close it without choosing anything. */
  closeRadial() {
    if (!this._radial) return
    this._radial = null
    this.changed()
  }

  private applyRadial(id: string, press: Vec) {
    if (id === 'more') return this.openContextMenu(press, this.screenToPage(press))
    if (id === 'draw' || id === 'chalk') return this.chooseBrush(id)
    if (id === 'brush') return this.setTool(this._lastBrush)
    if (id === 'shapes') {
      if (this._lastShape === 'line') return this.setTool('line')
      this.setGeo(this._lastShape)
      return this.setTool('geo')
    }
    if (id.startsWith('eraser:')) {
      this.setEraserMode(id === 'eraser:object' ? 'object' : 'stroke')
      return this.setTool('eraser')
    }
    if (id.startsWith('geo:')) {
      this.setGeo(id.slice(4) as GeoKind)
      return this.setTool('geo')
    }
    this.setTool(id as ToolId)
  }

  // ---------- the pen's kinds: Pen and Chalk ----------

  /**
   * Which pen the pen tool ('draw') draws with: the plain Pen, or Chalk (the same tool, its
   * strokes drawn with a chalk texture). Kept on this device.
   */
  private _penKind: PenKind = loadToolMemory<PenKind>(PEN_KIND_KEY, ['pen', 'chalk'], 'pen')
  get penKind(): PenKind {
    return this._penKind
  }
  setPenKind(kind: PenKind) {
    if (kind === this._penKind) return
    this._penKind = kind
    try {
      localStorage.setItem(PEN_KIND_KEY, JSON.stringify(kind))
    } catch {
      /* no storage */
    }
    this.changed()
  }

  /** Pick a brush by its menu id: 'draw' (Pen) and 'chalk' are the pen tool with that pen; the rest are tools. */
  chooseBrush(id: string) {
    if (id === 'draw' || id === 'chalk') {
      this.setPenKind(id === 'chalk' ? 'chalk' : 'pen')
      return this.setTool('draw')
    }
    this.setTool(id as ToolId)
  }

  /** The brush and the shape used last (a group in the radial menu picks these). */
  private _lastBrush: ToolId = loadToolMemory('conceptflow:tool:brush', ['draw', 'highlight', 'fill', 'laser'], 'draw')
  private _lastShape: GeoKind | 'line' = loadToolMemory('conceptflow:tool:shape', [...GEO_KINDS, 'line'], 'rectangle')

  openContextMenu(screen: Vec, page: Vec) {
    this._contextMenu = { screen, page }
    this.changed()
  }

  closeContextMenu() {
    if (!this._contextMenu) return
    this._contextMenu = null
    this.changed()
  }

  openTextPrompt(screen: Vec, page: Vec) {
    this.selectNone()
    this._textPrompt = { screen, page }
    this.changed()
  }

  closeTextPrompt() {
    if (!this._textPrompt) return
    this._textPrompt = null
    this.changed()
  }

  setErasing(ids: ReadonlySet<ShapeId>) {
    this._erasingIds = ids
    this.changed()
  }

  addLaserPoints(points: readonly Vec[]) {
    const t = performance.now()
    this._laser = [...this._laser, ...points.map((p) => ({ x: p.x, y: p.y, t }))].slice(-400)
    this.renderer?.requestRender()
  }

  /** Called by the renderer once the trail has faded. */
  pruneLaser() {
    this._laser = []
  }

  setCursor(cursor: string) {
    if (this.canvas) this.canvas.style.cursor = cursor
  }

  // ---------- tools, styles, theme ----------

  setTool(id: ToolId) {
    // Remembered for the radial menu's groups (as the toolbar remembers them).
    if (id === 'draw' || id === 'highlight' || id === 'fill' || id === 'laser') this._lastBrush = id
    else if (id === 'line') this._lastShape = 'line'
    else if (id === 'geo') this._lastShape = this._geo
    if (id === this._toolId) return
    this.tool.onCancel()
    this.stopEditing()
    this._textPrompt = null
    this._overlapPicker = null
    if (id === 'eyedropper') this.eyedropperReturn = this._toolId
    else this._colorPick = null
    if (id === 'select' && this._toolId !== 'eyedropper') this.selectReturn = this._toolId
    const wasMarker = this._toolId === 'highlight'
    const isMarker = id === 'highlight'
    if (wasMarker !== isMarker) {
      // Each of pen and highlighter keeps its own colour (not applied to any selection).
      this.inkSlots[wasMarker ? 'highlight' : 'pen'] = inkOf(this._style)
      this._style = { ...this._style, ...this.inkSlots[isMarker ? 'highlight' : 'pen'] }
    }
    this._toolId = id
    this._hoveredId = null
    this._eraserCursor = null
    this._lasso = null
    this.setCursor(this.tool.cursor)
    this.changed()
  }

  setGeo(geo: GeoKind) {
    if (this._toolId === 'geo') this._lastShape = geo
    if (geo === this._geo) return
    this._geo = geo
    this.changed()
  }

  get font() {
    return this._font
  }

  /** The fill colour new shapes get (see `rememberFill`). */
  get fillColor() {
    return this._fillColor
  }

  /**
   * Remember a fill picked in a shape's format bar for the shapes drawn next: a colour (filled
   * solid, unless a tinted/hatched style is chosen), or null for no fill. The selection itself
   * isn't touched here.
   */
  rememberFill(color: string | null) {
    if (color === null) {
      this._style = { ...this._style, fill: 'none' }
      this._fillColor = undefined
    } else {
      this._style = { ...this._style, fill: this._style.fill === 'none' ? 'solid' : this._style.fill }
      this._fillColor = color
    }
    this.changed()
  }

  /** Fill fields for a new geometric shape (its style carries the fill style). */
  newShapeFill(): { fillColor?: string } {
    return this._style.fill !== 'none' && this._fillColor ? { fillColor: this._fillColor } : {}
  }

  /** Pen strokes follow stylus pressure (thinner when pressed lightly, thicker when hard). */
  private _pressure = loadPressureSetting()
  get pressureEnabled() {
    return this._pressure
  }
  setPressureEnabled(on: boolean) {
    if (on === this._pressure) return
    this._pressure = on
    try {
      localStorage.setItem(PRESSURE_KEY, on ? '1' : '0')
    } catch {
      /* no storage */
    }
    this.changed()
  }

  /** Your usual writing pressure (raw), learned from strokes: it draws at the chosen thickness. */
  private _typicalPressure = loadTypicalPressure()
  get typicalPressure() {
    return this._typicalPressure
  }
  /**
   * A raw pen reading mapped so your usual pressure draws at the chosen thickness, with the
   * pressure sensitivity applied (baked into the stroke: changing it later leaves old strokes be).
   */
  normalizePressure(raw: number) {
    return applySensitivity(normalizePressure(raw, this._typicalPressure), this._sensitivity)
  }

  /** How strongly pen pressure changes the line (0 soft – 1 strong; 0.5 standard). */
  private _sensitivity = loadSensitivity()
  get pressureSensitivity() {
    return this._sensitivity
  }
  setPressureSensitivity(s: number) {
    const v = clamp(s, 0, 1)
    if (v === this._sensitivity) return
    this._sensitivity = v
    try {
      localStorage.setItem(SENSITIVITY_KEY, v.toFixed(2))
    } catch {
      /* no storage */
    }
    this.changed()
  }
  /** Learn from a finished stroke's raw readings. */
  learnPressure(raw: readonly number[]) {
    const next = learnTypical(this._typicalPressure, raw)
    if (next === this._typicalPressure) return
    this._typicalPressure = next
    try {
      localStorage.setItem(TYPICAL_PRESSURE_KEY, next.toFixed(3))
    } catch {
      /* no storage */
    }
  }

  /** Tool to return to when selection mode is switched off again. */
  private selectReturn: ToolId = 'draw'

  /**
   * Selection mode on/off (the select button, or the stylus button): while on, the pen selects,
   * moves and resizes like a finger; switching off brings back the tool that was in use.
   */
  toggleSelectMode() {
    if (this._toolId === 'select') this.setTool(this.selectReturn === 'select' ? 'draw' : this.selectReturn)
    else this.setTool('select')
  }

  /** Brush to return to when the eraser is switched off again (the stylus's eraser toggle). */
  private eraserReturn: ToolId = 'draw'

  /** Eraser on/off (a stylus shortcut): switching off brings back the tool that was in use. */
  toggleEraser() {
    if (this._toolId === 'eraser') return this.setTool(this.eraserReturn === 'eraser' ? 'draw' : this.eraserReturn)
    this.eraserReturn = this._toolId
    this.setTool('eraser')
  }

  /** The colour in use before the current one (the stylus's colour switcher swaps back to it). */
  private _prevColor: string | null = null
  private colorMergeKey: string | undefined

  /** Back to the colour used before this one (and again: forth). */
  swapColor() {
    if (this._prevColor && this._prevColor !== this._style.color) this.setStyle({ color: this._prevColor })
  }

  // ---------- the quick tool palette (a stylus shortcut) ----------

  private _quickPalette: { at: Vec; anchored: boolean } | null = null
  /** The quick tool & colour palette, while open: where (screen), and whether that's the pen's spot. */
  get quickPalette() {
    return this._quickPalette
  }
  /** Open the quick palette next to `at` (screen; `anchored`: the pen is there), or close it if it's open. */
  openQuickPalette(at: Vec, anchored = true) {
    if (this._quickPalette) return this.closeQuickPalette()
    this.closeContextMenu()
    this.closeRadial()
    this._quickPalette = { at, anchored }
    this.changed()
  }
  closeQuickPalette() {
    if (!this._quickPalette) return
    this._quickPalette = null
    this.changed()
  }

  /** Tool to return to when the eyedropper is done. */
  private eyedropperReturn: ToolId = 'draw'

  /** Start the eyedropper (one pick, then back to the current tool). */
  startEyedropper() {
    this.selectNone()
    this.setTool('eyedropper')
  }

  /** Leave the eyedropper without picking anything. */
  endEyedropper() {
    this._colorPick = null
    this.setTool(this.eyedropperReturn)
  }

  /** Where the colour picked goes, when the eyedropper was started from a colour panel. */
  private _colorPick: ((hex: string) => void) | null = null

  /**
   * The eyedropper for a colour panel (a sticker's pin, a shape's fill, the paper…): one pick on
   * the canvas hands the colour there (as a hex) instead of taking on the object's whole look;
   * the selection stays, and the tool in use comes back.
   */
  startColorPick(onPick: (hex: string) => void) {
    if (this._toolId !== 'eyedropper') this.setTool('eyedropper')
    this._colorPick = onPick
    this.changed()
  }

  /** Is the eyedropper up for a colour panel? */
  get pickingColor() {
    return this._colorPick !== null && this._toolId === 'eyedropper'
  }

  /**
   * Eyedropper: take on `s`'s look for new shapes (colour, opacity, stroke width, line style,
   * fill and fill colour; font for text/notes, paper colour for notes), then return to the tool
   * that was in use. The stroke width carries over as it looks: a highlighter's width becomes
   * the same pen width, and the other way round.
   */
  takeStyleFrom(s: Shape, picked?: string) {
    const target = this.eyedropperReturn
    const slot: InkSlotId = target === 'highlight' ? 'highlight' : 'pen'
    let size = s.style.size
    const width = getStrokeWidth(s)
    if (width > 0 && isHighlighter(s) !== (slot === 'highlight')) {
      size = slot === 'highlight' ? Math.round(highlightSizeFor(width) * 10) / 10 : Math.round(width * 10) / 10
    }
    if (s.type === 'fill' || s.type === 'note' || isHtmlShape(s)) size = this.inkSlots[slot].size
    // The colour picked (a sticker's paper, a shape's inside, a picture's pixel…), else the
    // object's own colour.
    const color = picked && (HEX_RE.test(picked) || !isHtmlShape(s)) ? picked : s.type === 'note' ? noteSwatchOf(s).fill : s.style.color
    const sampled: ShapeStyle = { ...this._style, color, size, opacity: s.style.opacity ?? 1, dash: s.style.dash, fill: s.style.fill }
    if (s.type === 'fill') sampled.fill = 'solid'
    this.inkSlots[slot] = inkOf(sampled)
    saveInkSlots(this.inkSlots)
    // While the eyedropper is up, the current style is the pen's.
    this._style = { ...sampled, ...(slot === 'pen' ? {} : inkOf(this._style)) }
    if (s.type === 'geo') this._fillColor = s.fillColor
    if (s.type === 'fill') this._fillColor = s.style.color
    if ((s.type === 'text' || s.type === 'note' || s.type === 'geo') && s.font) this._font = s.font
    if (s.type === 'note' && !s.bare) this._noteColor = s.noteColor
    this.setTool(target)
    this.changed()
  }

  /** Font for new text and notes. */
  setFont(font: string) {
    if (font === this._font) return
    this._font = font
    this.changed()
  }

  /** Color for new notes; optionally also recolor the selected notes (one undo step). */
  setNoteColor(color: NoteColor, applyToSelection = false) {
    this._noteColor = color
    if (applyToSelection) {
      const notes = this.getSelectedShapes().filter((s): s is NoteShape => s.type === 'note')
      if (notes.length) this.store.put(notes.map((n) => ({ ...n, noteColor: color })))
    }
    this.changed()
  }

  /**
   * Style for new shapes; also applied to the selection as one undo step. Pass `mergeKey`
   * for continuous controls (sliders) so a whole drag becomes a single undo step.
   */
  setStyle(patch: Partial<ShapeStyle>, mergeKey?: string) {
    // The colour before a new pick (one whole wheel drag counts as one pick).
    if (patch.color && patch.color !== this._style.color && (!mergeKey || mergeKey !== this.colorMergeKey)) this._prevColor = this._style.color
    if (patch.color) this.colorMergeKey = mergeKey
    this._style = { ...this._style, ...patch }
    // Remember it for this kind of ink (pen vs highlighter), across sessions too.
    this.inkSlots[this._toolId === 'highlight' ? 'highlight' : 'pen'] = inkOf(this._style)
    saveInkSlots(this.inkSlots)
    const selected = this.getSelectedShapes()
    if (selected.length) this.store.put(selected.map((s) => ({ ...s, style: { ...s.style, ...patch } })), mergeKey)
    this.changed()
  }

  /** Fonts were added, replaced or removed: text is measured and drawn again. */
  fontsChanged() {
    resetTextMeasurements()
    this.htmlLayersCache = { version: -1, layers: { under: [], over: [] } }
    this.changed()
  }

  setDarkMode(dark: boolean) {
    if (dark === this._dark) return
    this._dark = dark
    this.refreshDrawContext()
    this.changed()
    // Drawn in the new colours right away (the theme switch captures this very frame).
    this.renderer?.renderNow()
  }

  setInputPolicy(policy: Partial<InputPolicy>) {
    this._inputPolicy = { ...this._inputPolicy, ...policy }
  }

  /** Set (or with null, reset) a custom palette slot. Saved in the document and undoable. */
  setCustomColor(slot: CustomSlot, hex: string | null, mergeKey?: string) {
    if (!isCustomSlot(slot)) return
    const next = { ...this.customColors }
    if (hex && HEX_RE.test(hex)) next[slot] = hex.toLowerCase()
    else delete next[slot]
    this.store.setMeta({ ...this.store.getMeta(), customColors: next }, mergeKey)
  }

  // ---------- document actions ----------

  /** Add shapes on top of everything (one undo step), optionally selecting them. */
  createShapes(shapes: Shape[], select = false) {
    if (!shapes.length) return
    this.store.put(shapes)
    if (select) this.select(shapes.map((s) => s.id))
  }

  /** Patch one shape's fields (one undo step; `mergeKey` merges rapid repeats, e.g. a slider). */
  updateShape<S extends Shape>(id: ShapeId, patch: Partial<S>, mergeKey?: string) {
    const s = this.store.get(id)
    if (s) this.store.put([{ ...s, ...patch } as Shape], mergeKey)
  }

  // ---------- clipboard ----------

  /** Copy the selection to the editor's clipboard (shared by every canvas in this session). */
  copy() {
    const shapes = this.getSelectedShapes()
    if (!shapes.length) return
    this.clipboard = shapes
    this._hasClipboard = true
    this.pasteCount = 0
    this.changed()
  }

  cut() {
    this.copy()
    this.deleteSelected()
  }

  /**
   * Paste the clipboard as new shapes and select them. With `at` (page point) they are centred
   * there; otherwise each paste lands a little further down-right of the original.
   */
  paste(at?: Vec) {
    if (!this.clipboard.length) return
    const b = unionBoxes(this.clipboard.map(getBounds))!
    let dx: number
    let dy: number
    if (at) {
      dx = at.x - (b.x + b.w / 2)
      dy = at.y - (b.y + b.h / 2)
    } else {
      this.pasteCount++
      dx = dy = PASTE_STEP * this.pasteCount
    }
    this.createShapes(copiesOf(this.clipboard, dx, dy), true)
  }

  /**
   * Duplicate the selection in place: exact copies (a group stays a group), just to the right
   * of the original (a fixed distance on screen), selected. Doesn't touch the clipboard.
   */
  duplicate() {
    const sel = this.getSelectedShapes()
    if (!sel.length) return
    const ids = this.store.getAll().map((s) => s.id)
    const ordered = ids.filter((id) => this._selected.has(id)).map((id) => this.store.get(id)!)
    this.createShapes(copiesOf(ordered, DUPLICATE_OFFSET / this._camera.z, 0), true)
  }

  deleteSelected() {
    if (this._selected.size === 0) return
    this.store.remove(this._selected)
  }

  // ---------- z-order ----------

  /**
   * New back-to-front order with the selection moved one step: `forward` puts each selected
   * shape just above the next unselected shape it overlaps (so the step is always visible),
   * `backward` just below the previous one; `front` / `back` go all the way. Null = no change.
   */
  private reorder(dir: 'forward' | 'backward' | 'front' | 'back'): ShapeId[] | null {
    const sel = this._selected
    if (sel.size === 0) return null
    const all = this.store.getAll()
    const ids = all.map((s) => s.id)
    let next: ShapeId[]
    if (dir === 'front' || dir === 'back') {
      const picked = ids.filter((id) => sel.has(id))
      const rest = ids.filter((id) => !sel.has(id))
      next = dir === 'front' ? [...rest, ...picked] : [...picked, ...rest]
    } else {
      // The selection moves as one block (a group stays together, in its own order), one step:
      // just past the nearest object in that direction that overlaps any of it. Objects that
      // don't overlap it don't count as a step, since moving past them changes nothing visible.
      const up = dir === 'forward'
      const picked = ids.filter((id) => sel.has(id))
      const boxes = picked.map((id) => getBounds(this.store.get(id)!))
      const overlaps = (id: ShapeId) => {
        const b = getBounds(this.store.get(id)!)
        return boxes.some((x) => boxesOverlap(x, b))
      }
      const edge = up ? Math.max(...picked.map((id) => ids.indexOf(id))) : Math.min(...picked.map((id) => ids.indexOf(id)))
      let target = -1
      for (let k = up ? edge + 1 : edge - 1; up ? k < ids.length : k >= 0; k += up ? 1 : -1) {
        if (!sel.has(ids[k]) && overlaps(ids[k])) {
          target = k
          break
        }
      }
      if (target < 0) return null
      const rest = ids.filter((id) => !sel.has(id))
      const at = rest.indexOf(ids[target]) + (up ? 1 : 0)
      next = [...rest.slice(0, at), ...picked, ...rest.slice(at)]
    }
    return next.every((id, i) => id === ids[i]) ? null : next
  }

  /** Can the selection move in that direction (for disabling menu items)? */
  canReorder(dir: 'forward' | 'backward') {
    return this.reorder(dir) !== null
  }

  bringForward() { this.applyOrder(this.reorder('forward')) }
  sendBackward() { this.applyOrder(this.reorder('backward')) }
  bringToFront() { this.applyOrder(this.reorder('front')) }
  sendToBack() { this.applyOrder(this.reorder('back')) }

  private applyOrder(order: ShapeId[] | null) {
    if (order) this.store.setOrder(order)
  }

  // ---------- groups ----------

  /** Can the selection be grouped (two or more objects, not already exactly one group)? */
  canGroup() {
    const sel = this.getSelectedShapes()
    if (sel.length < 2) return false
    const g = sel[0].groupId
    return !g || sel.some((s) => s.groupId !== g)
  }

  /** Does the selection contain a group? */
  canUngroup() {
    return this.getSelectedShapes().some((s) => s.groupId)
  }

  /**
   * Group the selection (groups inside it merge into the new one). Its members are stacked
   * together where the topmost of them was, so the group sits in one place in the layer order.
   */
  group() {
    if (!this.canGroup()) return
    const groupId = createId()
    const sel = this._selected
    const ids = this.store.getAll().map((s) => s.id)
    const top = ids.reduce((acc, id, i) => (sel.has(id) ? i : acc), -1)
    const members = ids.filter((id) => sel.has(id))
    const below = ids.slice(0, top + 1).filter((id) => !sel.has(id))
    const above = ids.slice(top + 1)
    this.store.begin()
    this.store.put(this.getSelectedShapes().map((s) => ({ ...s, groupId })))
    this.store.setOrder([...below, ...members, ...above])
    this.store.commit()
    this.changed()
  }

  /** Split the selected groups back into separate objects (they stay selected). */
  ungroup() {
    const grouped = this.getSelectedShapes().filter((s) => s.groupId)
    if (!grouped.length) return
    this.store.put(grouped.map((s) => ({ ...s, groupId: undefined })))
  }

  /** Two or more selected objects a boolean operation can take (closed shapes, regions, loops). */
  canBoolean() {
    if (this._selected.size < 2) return false
    return this.getSelectedShapes().filter(isBooleanOperand).length >= 2
  }

  /**
   * A vector boolean operation (see boolean.ts) on the selected closed objects: they become one
   * region, in the bottom one's place in the layer order, selected. Labels stay as text beside
   * it. Objects it can't take (text, stickers, pictures, lines) are left as they are. One undo
   * step. False when nothing would be left (e.g. intersecting shapes that don't overlap).
   */
  booleanSelection(op: BooleanOp): boolean {
    const order = this.store.getAll().map((s) => s.id)
    const sel = this.getSelectedShapes().sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
    const operands = booleanOperands(sel, this._dark)
    if (operands.length < 2) return false
    const { result, replaces, extras } = applyBoolean(op, operands)
    if (!result) return false
    this.store.begin()
    const at = Math.min(...replaces.map((id) => order.indexOf(id)))
    this.store.remove(replaces)
    this.store.put([result, ...extras])
    // In the bottom operand's place in the layer order (labels just above it).
    const rest = this.store.getAll().map((s) => s.id).filter((id) => id !== result.id && !extras.some((e) => e.id === id))
    const before = order.slice(0, at).filter((id) => rest.includes(id))
    const after = rest.filter((id) => !before.includes(id))
    this.store.setOrder([...before, result.id, ...extras.map((e) => e.id), ...after])
    this.store.commit()
    this.select([result.id])
    return true
  }

  /** Something selected that Split would break apart: a group, or a shape the eraser cut into parts. */
  canSplit() {
    return this.getSelectedShapes().some((s) => s.groupId || isCompoundFill(s))
  }

  /**
   * Ungroup / Split: groups come apart into their objects, and shapes the eraser cut into
   * separate parts (one compound shape until now) become a standalone shape per part, each in
   * the original's place in the layer order. Everything that came apart stays selected. One
   * undo step.
   */
  splitSelection() {
    const sel = this.getSelectedShapes()
    if (!sel.some((s) => s.groupId || isCompoundFill(s))) return
    this.store.begin()
    const added = new Map<ShapeId, ShapeId[]>()
    const out: Shape[] = []
    for (const s of sel) {
      const base = s.groupId ? { ...s, groupId: undefined } : s
      if (isCompoundFill(base)) {
        const parts = splitFill(base)
        added.set(s.id, parts.slice(1).map((p) => p.id))
        out.push(...parts)
      } else if (base !== s) out.push(base)
    }
    this.store.put(out)
    if (added.size) {
      // New parts sit right above the shape they came from.
      const newIds = new Set([...added.values()].flat())
      const order = this.store.getAll().map((s) => s.id).filter((id) => !newIds.has(id))
      this.store.setOrder(order.flatMap((id) => [id, ...(added.get(id) ?? [])]))
    }
    this.store.commit()
    this.select(out.map((s) => s.id).concat(sel.filter((s) => !out.some((o) => o.id === s.id)).map((s) => s.id)))
  }

  /**
   * Mirror the selection left↔right ('h') or top↔bottom ('v') in place, about its own centre
   * (a group flips as a whole). One undo step.
   */
  flip(axis: 'h' | 'v') {
    const sel = this.getSelectedShapes()
    const b = this.getSelectionBounds()
    if (!sel.length || !b) return
    const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
    this.store.put(sel.map((s) => flipShape(s, axis, c)))
  }

  /** Turn the selection by `angle` (radians, clockwise) about its centre. One undo step. */
  rotateSelection(angle: number) {
    const sel = this.getSelectedShapes()
    const b = this.getSelectionBounds()
    if (!sel.length || !b) return
    const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    const apply = (q: Vec): Vec => ({ x: c.x + (q.x - c.x) * cos - (q.y - c.y) * sin, y: c.y + (q.x - c.x) * sin + (q.y - c.y) * cos })
    this.store.put(sel.map((s) => transformShape(s, { k: 1, angle, apply })))
  }

  /**
   * Line up the selected objects (a group moves as one unit) along their left / centre / right
   * edges, or top / middle / bottom, as the selection's own outer edge or centre. One undo step.
   */
  alignSelection(edge: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom') {
    const sel = this.getSelectedShapes()
    const all = this.getSelectionBounds()
    if (sel.length < 2 || !all) return
    const units = new Map<string, Shape[]>()
    for (const s of sel) {
      const k = s.groupId ?? s.id
      units.set(k, [...(units.get(k) ?? []), s])
    }
    const moved: Shape[] = []
    for (const members of units.values()) {
      const b = unionBoxes(members.map(getBounds))!
      let dx = 0
      let dy = 0
      if (edge === 'left') dx = all.x - b.x
      if (edge === 'right') dx = all.x + all.w - (b.x + b.w)
      if (edge === 'hcenter') dx = all.x + all.w / 2 - (b.x + b.w / 2)
      if (edge === 'top') dy = all.y - b.y
      if (edge === 'bottom') dy = all.y + all.h - (b.y + b.h)
      if (edge === 'vcenter') dy = all.y + all.h / 2 - (b.y + b.h / 2)
      if (dx || dy) moved.push(...members.map((s) => ({ ...s, x: s.x + dx, y: s.y + dy })))
    }
    if (moved.length) this.store.put(moved)
  }

  /**
   * Replace handwriting (pen strokes) with typed text: one text block where the writing was,
   * one paragraph per recognised line, sized like the handwriting and in its colour. The new
   * text is selected. One undo step.
   */
  replaceWithText(strokeIds: ShapeId[], lines: string[], angle = 0) {
    const strokes = strokeIds.map((id) => this.store.get(id)).filter((s): s is Shape => !!s)
    const text = lines.map((l) => l.trim()).filter(Boolean).join('\n')
    if (!strokes.length || !text) return
    const whole = unionBoxes(strokes.map(getBounds))!
    // Writing at an angle: measure it level (turned back about its centre), and turn the text
    // to match, so it sits where the writing was, as big as it was.
    const c = { x: whole.x + whole.w / 2, y: whole.y + whole.h / 2 }
    let b = whole
    if (angle) {
      const pts: Vec[] = []
      for (const s of strokes) {
        const sb = getBounds(s)
        for (const q of [{ x: sb.x, y: sb.y }, { x: sb.x + sb.w, y: sb.y }, { x: sb.x, y: sb.y + sb.h }, { x: sb.x + sb.w, y: sb.y + sb.h }]) {
          pts.push(rotatePoint(q, c, -angle))
        }
        // Stroke points are tighter than their (turned) boxes.
        if (s.type === 'draw' || s.type === 'highlight') {
          for (let i = 0; i < s.points.length; i += 2) pts.push(rotatePoint({ x: s.x + s.points[i], y: s.y + s.points[i + 1] }, c, -angle))
        }
      }
      const xs = pts.map((q) => q.x)
      const ys = pts.map((q) => q.y)
      b = boxFromPoints({ x: Math.min(...xs), y: Math.min(...ys) }, { x: Math.max(...xs), y: Math.max(...ys) })
    }
    // Lines of writing: what was recognised, but never more than the ink itself spans (a
    // stray mark read as a line of its own mustn't shrink the text).
    const heights = strokes.map((s) => getBounds(s).h).sort((p, q) => p - q)
    const typical = heights[Math.floor(heights.length / 2)] || b.h
    const inkLines = Math.max(1, Math.round(b.h / (typical * 1.25)))
    const count = Math.max(1, Math.min(text.split('\n').length, inkLines))
    const fontSize = handwrittenFontSize(text, b, count, this._font)
    const ids = this.store.getAll().map((s) => s.id)
    const first = ids.findIndex((id) => strokeIds.includes(id))
    let shape: TextShape = {
      id: createId(),
      type: 'text',
      x: b.x,
      y: b.y + (b.h - count * fontSize * LINE_HEIGHT) / 2,
      w: b.w,
      autoWidth: true,
      text,
      fontSize,
      font: this._font,
      style: { ...strokes[0].style, size: this._style.size },
    }
    if (angle) {
      // Centred on the writing (the box's centre, turned back), turned with it.
      const mid = rotatePoint({ x: b.x + b.w / 2, y: b.y + b.h / 2 }, c, angle)
      const l = getTextLayout(shape)
      shape = { ...shape, x: mid.x - l.width / 2, y: mid.y - l.height / 2, rotation: angle }
    }
    this.store.begin()
    this.store.remove(strokeIds)
    this.store.put([shape])
    // Keep its place in the stacking order.
    const rest = this.store.getAll().map((s) => s.id).filter((id) => id !== shape.id)
    this.store.setOrder([...rest.slice(0, first), shape.id, ...rest.slice(first)])
    this.store.commit()
    this.select([shape.id])
  }

  /** Overall transparency (0–1) of the selected objects only; `mergeKey` for a slider drag. */
  setSelectionOpacity(opacity: number, mergeKey?: string) {
    const sel = this.getSelectedShapes()
    // All the way down to 0 (invisible, still there: it can be tapped and selected).
    const v = clamp(opacity, 0, 1)
    if (sel.length) this.store.put(sel.map((s) => ({ ...s, style: { ...s.style, opacity: v } })), mergeKey)
  }

  /**
   * The selected shapes whose outline ('line') or fill ('fill') can have its own opacity: shapes
   * with an outline / a fill, and filled regions (cut shapes keep their outline).
   */
  partOpacityTargets(part: 'line' | 'fill'): (GeoShape | FillShape)[] {
    return this.getSelectedShapes().filter((s): s is GeoShape | FillShape =>
      s.type === 'geo'
        ? part === 'line' ? !s.noStroke : s.style.fill !== 'none'
        : s.type === 'fill' && (part === 'fill' || !!s.outlineColor),
    )
  }

  /** The outline's or the fill's own opacity (0–1) for the selected shapes; `mergeKey` for a slider drag. */
  setSelectionPartOpacity(part: 'line' | 'fill', opacity: number, mergeKey?: string) {
    const key = part === 'line' ? 'lineOpacity' : 'fillOpacity'
    const v = clamp(opacity, 0, 1)
    const sel = this.partOpacityTargets(part)
    if (!sel.length) return
    this.store.put(
      sel.map((s) => {
        const next = { ...s } as GeoShape | FillShape
        if (v >= 1) delete next[key]
        else next[key] = v
        return next
      }),
      mergeKey,
    )
  }

  /**
   * Recolour the selected objects that have a colour of their own (ink, shapes' outlines,
   * lines, text, fill regions; not notes or media). An outline that was turned off comes back.
   */
  setSelectionColor(color: string, mergeKey?: string) {
    const sel = this.getSelectedShapes().filter(hasOwnColor)
    if (!sel.length) return
    this.store.put(sel.map((s) => ({ ...s, style: { ...s.style, color }, ...(s.type === 'geo' && s.noStroke ? { noStroke: undefined } : {}) })), mergeKey)
  }

  /**
   * Line thickness of the selected strokes, lines, arrows and outlines (the same size scale as
   * the pen: highlighter ink comes out proportionally wider, as when drawing); `mergeKey` for a
   * slider drag.
   */
  setSelectionSize(size: number, mergeKey?: string) {
    const sel = this.getSelectedShapes().filter(hasStroke)
    if (sel.length) this.store.put(sel.map((s) => ({ ...s, style: { ...s.style, size } })), mergeKey)
  }

  /** Line style (solid, dashed, dotted) of the selected strokes, lines, arrows and shape outlines. */
  setSelectionDash(dash: DashStyle) {
    const sel = this.getSelectedShapes().filter(hasDash)
    if (sel.length) this.store.put(sel.map((s) => ({ ...s, style: { ...s.style, dash } })))
  }

  // ---------- checklists ----------

  /**
   * If the freehand stroke `s` is a small box drawn just left of a line of text (roughly the
   * size of that text; hand-drawn, so it may be wobbly, rounded or not quite closed), make that
   * line a checklist item and return true; the caller removes the stroke. The text doesn't
   * move: the box takes its place in a gutter left of the text.
   */
  makeTaskFromStroke(s: DrawShape): boolean {
    if (s.points.length < 8) return false
    const b = getBounds(s)
    const side = Math.max(b.w, b.h)
    if (Math.min(b.w, b.h) < side * 0.35) return false
    let len = 0
    for (let i = 2; i < s.points.length; i += 2) len += Math.hypot(s.points[i] - s.points[i - 2], s.points[i + 1] - s.points[i - 1])
    const n = s.points.length
    const gap = Math.hypot(s.points[n - 2] - s.points[0], s.points[n - 1] - s.points[1])
    // Roughly a closed loop: goes most of the way round (a box drawn as three sides and a bit counts).
    if (len < side * 2.2 || gap > side * 0.85 || len > side * 7) return false
    // Straight sides and real corners: a round loop (an "o" written beside the text) isn't a box.
    const pts: Vec[] = []
    for (let i = 0; i < s.points.length; i += 2) pts.push({ x: s.x + s.points[i], y: s.y + s.points[i + 1] })
    if (!looksLikeBox(pts, 1 / this._camera.z)) return false

    const cx = b.x + b.w / 2
    const cy = b.y + b.h / 2
    let best: { t: TextShape; para: number; score: number } | null = null
    for (const t of this.store.getAll()) {
      if (t.type !== 'text' || t.rotation || !t.text.trim()) continue
      const lh = t.fontSize * LINE_HEIGHT
      if (side < lh * 0.3 || side > lh * 3) continue
      const layout = getTextLayout(t)
      // The line whose middle is nearest the box's middle (the box may sit a little high or low).
      const line = clamp(Math.floor((cy - t.y) / lh), 0, layout.lines.length - 1)
      const lineMid = t.y + line * lh + lh / 2
      if (Math.abs(cy - lineMid) > Math.max(lh * 0.9, side * 0.6)) continue
      const textLeft = t.x + layout.gutter
      const gapX = textLeft - (b.x + b.w)
      if (gapX < -t.fontSize * 1.2 || gapX > t.fontSize * 4 || cx > textLeft + t.fontSize * 0.4) continue
      const para = layout.paras[line]
      if (t.tasks?.[para] != null) continue
      const score = Math.abs(gapX) + Math.abs(cy - lineMid)
      if (!best || score < best.score) best = { t, para, score }
    }
    if (!best) return false
    const { t, para } = best
    const tasks = [...(t.tasks ?? [])]
    while (tasks.length <= para) tasks.push(null)
    tasks[para] = false
    const next: TextShape = { ...t, tasks }
    const added = textGutter(next) - textGutter(t)
    // Grow the box leftwards so the text itself stays put.
    this.store.put([{ ...next, x: t.x - added, w: t.autoWidth ? t.w : t.w + added }])
    return true
  }

  /**
   * If the freehand stroke `s` is a tick (or a cross, or any short mark) drawn on an empty
   * checklist box, check that item (its strike-through animates in) and return true; the
   * caller removes the stroke. The mark must really be on the box: crossing a good part of its
   * width and its height, partly drawn inside it (see `tickHitsBox`), and not much bigger than
   * it; a mark beside the box, above it or through the writing doesn't count.
   */
  tickTaskFromStroke(s: DrawShape): boolean {
    const b = getBounds(s)
    if (boxStrokeSide(s)) return false
    for (const t of this.getHitOrder()) {
      // A handwritten checklist box.
      if (isChecklistBox(t) && t.checklist === 'open') {
        const box = getBounds(t)
        if (Math.max(b.w, b.h) <= Math.max(box.w, box.h) * 2.2 && tickHitsBox(s, box)) {
          this.toggleTask(t.id, 0)
          return true
        }
      }
      if (t.type !== 'text' || !t.tasks?.some((x) => x === false)) continue
      const layout = getTextLayout(t)
      if (!layout.gutter) continue
      // The mark in the text's own (unturned, unmirrored) space, where its boxes are laid out.
      const centre = boxCenter({ x: t.x, y: t.y, w: layout.width, h: layout.height })
      const local = (q: Vec) => unmirror(t, centre, t.rotation ? rotatePoint(q, centre, -t.rotation) : q)
      const pts: number[] = []
      for (let i = 0; i < s.points.length; i += 2) {
        const q = local({ x: s.x + s.points[i], y: s.y + s.points[i + 1] })
        pts.push(q.x, q.y)
      }
      const mark: DrawShape = { ...s, x: 0, y: 0, points: pts, rotation: undefined } as DrawShape
      for (let i = 0; i < layout.lines.length; i++) {
        const para = layout.paras[i]
        if (t.tasks[para] !== false || (i > 0 && layout.paras[i - 1] === para)) continue
        const box = taskBox(t, i)
        if (Math.max(b.w, b.h) > box.w * 3.2 || !tickHitsBox(mark, box)) continue
        this.toggleTask(t.id, para)
        return true
      }
    }
    return false
  }

  /**
   * Handwritten checklists. After pen stroke `s` is drawn:
   *  - if it's a small box with handwriting to its right on the same line, it becomes a
   *    checklist box (returns true: the caller drops the stroke, it's been replaced);
   *  - if it's handwriting with such a box (a box stroke, or a small plain rectangle) just to its
   *    left, that box becomes a checklist box (returns false: the stroke stays).
   * The order doesn't matter: box first then words, or words first then the box.
   */
  linkHandwritingChecklist(s: DrawShape): boolean {
    const all = this.store.getAll()
    const side = boxStrokeSide(s)
    if (side !== null) {
      const b = getBounds(s)
      const row = checklistRow(b, all, new Set([s.id]))
      // Only beside writing: a box next to a star, an arrow or a doodle stays a box.
      if (!row.some((r) => fitsHandwriting(getBounds(r).h, side)) || !looksLikeWriting(row, side) || !startsChecklistLine(b, all, new Set([s.id]))) return false
      this.store.put([checklistBoxFrom(s)])
      return true
    }
    const sb = getBounds(s)
    for (const c of all) {
      if (c.id === s.id) continue
      const isBox = c.type === 'draw' ? boxStrokeSide(c) !== null : c.type === 'geo' && c.geo === 'rectangle' && !c.checklist && !c.text?.trim() && !c.rotation
      if (!isBox) continue
      const cb = getBounds(c)
      const cSide = Math.max(cb.w, cb.h)
      if (cb.x > sb.x || sb.x - (cb.x + cb.w) > cSide * 2.5 || !fitsHandwriting(sb.h, cSide)) continue
      const row = checklistRow(cb, all, new Set([c.id]))
      if (!row.some((r) => r.id === s.id) || !looksLikeWriting(row, cSide) || !startsChecklistLine(cb, all, new Set([c.id]))) continue
      if (c.type === 'draw') this.store.put([checklistBoxFrom(c)])
      else if (c.type === 'geo') this.store.put([{ ...c, checklist: 'open' }])
      return false
    }
    return false
  }

  /** The checklist box under a page point (with a pointer-sized tolerance), if any. */
  taskAt(page: Vec, type: PointerKind): { id: ShapeId; para: number } | null {
    const tol = this.hitTolerance(type)
    for (const s of this.getHitOrder()) {
      // A handwritten checklist box: anywhere on it (plus the pointer's tolerance).
      if (isChecklistBox(s) && boxContainsPoint(expandBox(getBounds(s), tol + 4 / this._camera.z), page)) return { id: s.id, para: 0 }
      if (s.type !== 'text' || !s.tasks || !boxContainsPoint(expandBox(getBounds(s), tol), page)) continue
      const layout = getTextLayout(s)
      if (!layout.gutter) continue
      const centre = boxCenter({ x: s.x, y: s.y, w: layout.width, h: layout.height })
      const p = unmirror(s, centre, s.rotation ? rotatePoint(page, centre, -s.rotation) : page)
      for (let i = 0; i < layout.lines.length; i++) {
        const para = layout.paras[i]
        if (s.tasks[para] == null || (i > 0 && layout.paras[i - 1] === para)) continue
        // The whole gutter row counts, plus the tolerance: boxes are small targets.
        const box = taskBox(s, i)
        const row = { x: s.x, y: box.y, w: layout.gutter, h: box.h }
        if (boxContainsPoint(expandBox(row, tol), p) || dist(p, boxCenter(box)) < tol + box.w) return { id: s.id, para }
      }
    }
    return null
  }

  /** Tick or untick a checklist item (its strike-through animates). */
  toggleTask(id: ShapeId, para: number) {
    const s = this.store.get(id)
    if (s && isChecklistBox(s)) {
      startTaskAnim(id, 0)
      this.store.put([{ ...s, checklist: s.checklist === 'done' ? 'open' : 'done' }])
      return
    }
    if (s?.type !== 'text' || s.tasks?.[para] == null) return
    const tasks = [...s.tasks]
    tasks[para] = !tasks[para]
    startTaskAnim(id, para)
    this.store.put([{ ...s, tasks }])
  }

  /** Remove every checkbox from a text shape (its text stays where it is). */
  clearTasks(id: ShapeId) {
    const s = this.store.get(id)
    if (s?.type !== 'text' || !s.tasks) return
    const gutter = textGutter(s) - textGutter({ ...s, tasks: undefined })
    this.store.put([{ ...s, tasks: undefined, x: s.x + gutter, w: s.autoWidth ? s.w : Math.max(s.fontSize, s.w - gutter) }])
  }

  // ---------- paint bucket ----------

  /**
   * Fill whatever encloses page point `page` with the current colour (one undo step):
   *  - a fill region already there is recoloured;
   *  - an area enclosed by strokes gets a new fill region, placed under those strokes;
   *  - the inside of a shape (when nothing inside it divides it up) gets the shape's fill.
   * Returns false when the point isn't inside anything closed.
   */
  fillAt(page: Vec): boolean {
    const color = this._style.color
    const opacity = this._style.opacity
    const order = this.getHitOrder()
    // What's directly under the point: a fill region, or a shape whose inside contains it.
    const under = order.find(
      (s) =>
        (s.type === 'fill' && pointInFill(s, page)) || (s.type === 'geo' && insideOutline(s, page)) || isHtmlShape(s) && hitTest(s, page, 0),
    )
    if (under?.type === 'fill') {
      this.store.put([{ ...under, style: { ...under.style, color, opacity } }])
      return true
    }
    if (under && isHtmlShape(under)) return false
    const geo = under?.type === 'geo' ? under : null
    const fillGeo = (g: GeoShape) => {
      this.store.put([{ ...g, fillColor: color, style: { ...g.style, fill: 'solid' } }])
      return true
    }

    const canvasShapes = this.store.getAll().filter((s) => !isHtmlShape(s) && s.type !== 'fill' && s.type !== 'text')
    const region = findEnclosedRegion(canvasShapes, page, this.getViewportPageBounds(), this._camera.z)
    if (!region) return geo ? fillGeo(geo) : false
    // The whole inside of a shape: colour the shape itself (stays exact when it's resized).
    if (geo && region.area >= geo.w * geo.h * geoAreaRatio(geo) * 0.85) return fillGeo(geo)

    const o = region.rings[0][0]
    const points: number[] = []
    const breaks: number[] = []
    for (const ring of region.rings) {
      if (points.length) breaks.push(points.length)
      for (const p of ring) points.push(Math.round((p.x - o.x) * 100) / 100, Math.round((p.y - o.y) * 100) / 100)
    }
    const fill: FillShape = {
      id: createId(),
      type: 'fill',
      x: o.x,
      y: o.y,
      points,
      ...(breaks.length ? { breaks } : {}),
      style: { ...this._style, fill: 'solid' },
    }
    // Under the strokes around it, but above any filled shape it sits on.
    const ids = this.store.getAll().map((s) => s.id)
    let index = ids.length
    let floor = 0
    for (const [i, id] of ids.entries()) {
      const s = this.store.get(id)!
      if (isHtmlShape(s)) continue
      const covering = (s.type === 'geo' && s.style.fill !== 'none' && insideOutline(s, page)) || (s.type === 'fill' && pointInFill(s, page))
      if (covering) floor = i + 1
      else if (index === ids.length && (s.type !== 'text' && boxesOverlap(getBounds(s), region.bounds))) index = i
    }
    index = Math.max(index, floor)
    this.store.begin()
    this.store.put([fill])
    this.store.setOrder([...ids.slice(0, index), fill.id, ...ids.slice(index)])
    this.store.commit()
    return true
  }

  undo() {
    this.stopEditing()
    this.store.undo()
  }

  redo() {
    this.stopEditing()
    this.store.redo()
  }

  // ---------- editing (text, notes, embeds, video) ----------

  /** Text and notes are typed into; embeds, video and link cards become interactive. */
  canEdit(s: Shape) {
    return (
      s.type === 'text' || s.type === 'note' || s.type === 'geo' ||
      s.type === 'embed' || s.type === 'video' || s.type === 'bookmark'
    )
  }

  /** Side of a new sticky note: a comfortable size on screen at the current zoom. */
  newNoteSize() {
    const short = Math.min(this.viewport.w, this.viewport.h) || 600
    const px = clamp(short * NOTE_SCREEN_SHARE, NOTE_SCREEN_MIN, NOTE_SCREEN_MAX)
    return pageSizeFor(px, this._camera.z)
  }

  /**
   * A text box (see NoteShape.bare): `box` is its frame, or, from a tap, a page point it starts
   * at (a comfortable default frame, the same size on screen at any zoom). Its text fits itself
   * to the frame. Typed: editing starts right away (an empty box left behind is dropped).
   * Dictated (`text`): placed with that text and selected.
   */
  createTextBox(at: Vec | Box, text?: string) {
    this.stopEditing()
    const frame: Box =
      'w' in at
        ? at
        : (() => {
            const w = pageSizeFor(TEXT_BOX_SIZE.w, this._camera.z)
            const h = pageSizeFor(TEXT_BOX_SIZE.h, this._camera.z)
            // The tap marks where the first line goes.
            return { x: at.x, y: at.y - h * 0.3, w, h }
          })()
    const shape: NoteShape = {
      id: createId(),
      type: 'note',
      bare: true,
      ...frame,
      text: text ?? '',
      noteColor: this._noteColor,
      font: this._font,
      style: { ...this._style, opacity: this._style.opacity ?? 1 },
    }
    if (text !== undefined) {
      if (!text.trim()) return
      this.store.put([shape])
      this.select([shape.id])
      return
    }
    this.store.begin()
    this.store.put([shape])
    this.beginEditing(shape, true)
  }

  /** A text box just framed with the text tool (inside the tool's gesture): typing starts in it. */
  editCreatedTextBox(id: ShapeId) {
    const s = this.store.get(id)
    if (!s) return this.store.commit()
    this.beginEditing(s, true)
  }

  /** The text box being dragged out with the text tool (inside the tool's gesture). */
  sizeTextBox(id: ShapeId, frame: Box) {
    const s = this.store.get(id)
    if (s?.type === 'note') this.store.put([{ ...s, ...frame }])
  }

  createNoteAt(page: Vec) {
    this.stopEditing()
    const side = this.newNoteSize()
    const shape: NoteShape = {
      id: createId(),
      type: 'note',
      x: page.x - side / 2,
      y: page.y - side / 2,
      w: side,
      h: side,
      text: '',
      noteColor: this._noteColor,
      font: this._font,
      style: { ...this._style, opacity: 1 },
    }
    // No keyboard right away: the new note is selected, which shows its format bar (text,
    // colours, font). Double-tap it, or use the bar's text field, to type.
    this.store.put([shape])
    this.select([shape.id])
  }

  startEditing(id: ShapeId) {
    const s = this.store.get(id)
    if (this._editingId === id || !s || !this.canEdit(s)) return
    this.stopEditing()
    this.store.begin()
    this.beginEditing(s, false)
  }

  private beginEditing(s: Shape, created: boolean) {
    this._editingId = s.id
    this.editingCreated = created
    this._selected = new Set([s.id])
    this._hoveredId = null
    // Focus now, inside the user's gesture, or the mobile keyboard won't open.
    if (s.type === 'text' || s.type === 'geo') this.textInput?.focus({ preventScroll: true })
    this.changed()
  }

  /** Replace the edited shape's text (text shapes and notes). */
  updateText(text: string) {
    const s = this._editingId ? this.store.get(this._editingId) : undefined
    if ((s?.type === 'text' || s?.type === 'note' || s?.type === 'geo') && s.text !== text) this.store.put([{ ...s, text }])
  }

  /** Finish editing: the whole edit is one undo step; a text block left empty is deleted. */
  stopEditing() {
    const id = this._editingId
    if (!id) return
    this._editingId = null
    const s = this.store.get(id)
    // Text left empty (a text block, or a text box) is dropped.
    const empty = (s?.type === 'text' || (s?.type === 'note' && !!s.bare)) && s.text.trim() === ''
    // A shape's label left blank is dropped, so "no text" stays absent rather than ''.
    if (s?.type === 'geo' && s.text !== undefined && !s.text.trim()) this.store.put([{ ...s, text: undefined }])
    if (empty && this.editingCreated) {
      this.store.cancel()
    } else {
      if (empty) this.store.remove([id])
      this.store.commit()
    }
    this.textInput?.blur()
    this.changed()
  }
}
