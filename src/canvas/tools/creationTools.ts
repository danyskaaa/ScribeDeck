import type { Editor } from '../editor'
import { getBounds, segmentHitsShape } from '../geometry'
import { boxContainsPoint, boxesOverlap, dist, expandBox, snapAngle, sub, type Vec } from '../math'
import { eraseAlong, eraseFillPath, eraseMaskPath, geoParts, isCuttable, type CuttableShape } from '../erase'
import { isMaskable } from '../mask'
import { startSnapAnim } from '../anim'
import { endTangentAngle } from '../curves'
import { recognizeChevron, recognizeStroke } from '../recognize'
import { PRESSURE_STYLE } from '../paths'
import { createId, type DrawShape, type GeoShape, type LinearShape, type Shape, type ShapeId } from '../types'
import { exceedsDrag, type PointerInfo, type Tool } from './types'

/*
 * Tools that create or remove shapes. Each one wraps its whole press-drag-release in a store
 * gesture, so a shape is one undo step and a cancelled gesture leaves nothing behind. All of
 * them stay active afterwards: drawing a rectangle or an arrow never switches tools.
 */

/** Pause this long without moving at the end of a stroke to straighten it into a shape. */
export const HOLD_TO_SNAP_MS = 500
/**
 * Movement (screen px) that still counts as "holding still". Generous: nobody holds a stylus
 * perfectly still, and fingers wobble even more.
 */
const HOLD_JITTER = { touch: 16, other: 11 }
/** Pulling the pen this far (screen px) after a checklist box snapped starts dragging out its area. */
const ZONE_DRAG_PX = 10
/** The stillest a hold need be (px): a held pen's tremor. */
const HOLD_JITTER_MIN = 3

/**
 * After a hold, the pen still down: the predicted shape is previewed over the stroke, and
 * moving the pen resizes and turns it live, in one motion: a shape scales about its centre with
 * the pen's distance from it and turns with the pen's angle around it; a line or arrow's end
 * follows the pen. It replaces the stroke when the pen lifts.
 */
interface Snapped {
  initial: Shape
  /** The previewed shape as it is now (after any resizing). */
  current: Shape
  /** Pen position (page) when the shape snapped. */
  anchor: Vec
  anchorScreen: Vec
  resizing: boolean
  /** The pen has turned the shape past the dead zone: from now on it turns freely. */
  turning: boolean
}

/**
 * Freehand pen and highlighter.
 *
 * Hold to straighten: if the pointer stays (nearly) still for a moment before lifting, the
 * stroke is recognised (line, arrow, ellipse, rectangle, polygon, star, heart…) and the clean
 * shape it will become is previewed faintly over it. Keep holding and move to resize it. On
 * release the stroke turns into that shape (same style, highlighter ink included) with a short
 * cross-fade, and the shape is selected so its colours can be changed right away.
 * Unrecognised strokes stay as drawn. Either way it's one undo step.
 *
 * Pen strokes also drive checklists: a small box left of a line of text makes it a checklist
 * item, and a tick drawn on a checkbox checks it.
 */
export class DrawTool implements Tool {
  readonly cursor = 'crosshair'
  readonly id: 'draw' | 'highlight'
  private readonly editor: Editor
  private shapeId: ShapeId | null = null
  private last: Vec = { x: 0, y: 0 }
  private holdTimer = 0
  private holdAnchor: Vec = { x: 0, y: 0 }
  /** The stroke's extent on screen so far (px): small strokes need a stiller hold. */
  private screenBox = { x0: 0, y0: 0, x1: 0, y1: 0 }
  private jitter = HOLD_JITTER.other
  /** Set once the stroke turned into a shape (or a checklist action); the rest of the gesture resizes it. */
  private snapped: Snapped | null = null
  /** The stroke was used up by a checklist action: nothing is left to select. */
  private consumed = false
  /**
   * The stroke just snapped into a checklist box: pulling the pen on (still down) drags out the
   * item's own area, from the box to the pen.
   */
  private zoneFor: { id: ShapeId; from: Vec; dragging: boolean } | null = null

  constructor(editor: Editor, type: 'draw' | 'highlight') {
    this.editor = editor
    this.id = type
  }

  /** Recording pen pressure for this stroke (stylus, pressure on, the pen in its hand-drawn style). */
  private pressure = false
  private lastPressure = 0.5
  /** This stroke's raw readings (to learn the usual writing pressure from). */
  private rawPressures: number[] = []

  /**
   * A pressure reading, mapped so the usual pressure draws at the chosen thickness, rounded;
   * 0 (some pens report it on the first contact) keeps the last one.
   */
  private reading(p: number | undefined) {
    if (p !== undefined && p > 0) {
      this.rawPressures.push(p)
      this.lastPressure = Math.round(this.editor.normalizePressure(p) * 100) / 100
    }
    return this.lastPressure
  }

  onPointerDown(e: PointerInfo) {
    const ed = this.editor
    ed.store.begin()
    // Only the inking pen in its first line style (hand-drawn) follows pressure.
    this.pressure = this.id === 'draw' && ed.style.dash === PRESSURE_STYLE && ed.pressureEnabled && !!e.pressures
    this.lastPressure = 0.5
    this.rawPressures = []
    const shape: DrawShape = {
      id: createId(),
      type: this.id,
      x: e.page.x,
      y: e.page.y,
      style: { ...ed.style },
      points: [0, 0],
      ...(this.pressure ? { pressures: [this.reading(e.pressures![0])] } : {}),
      // The Chalk pen: the same stroke, drawn with a chalk texture.
      ...(this.id === 'draw' && ed.penKind === 'chalk' ? { chalk: true } : {}),
    }
    ed.store.put([shape])
    this.shapeId = shape.id
    this.last = e.page
    this.snapped = null
    this.consumed = false
    this.jitter = e.pointerType === 'touch' ? HOLD_JITTER.touch : HOLD_JITTER.other
    this.screenBox = { x0: e.screen.x, y0: e.screen.y, x1: e.screen.x, y1: e.screen.y }
    this.armHold(e.screen)
  }

  onPointerMove(e: PointerInfo) {
    if (this.zoneFor) return this.dragZone(e)
    if (this.snapped) return this.resizeSnapped(e)
    if (!this.shapeId || this.consumed) return
    const ed = this.editor
    const s = ed.store.get(this.shapeId) as DrawShape | undefined
    if (!s) return
    const sb = this.screenBox
    sb.x0 = Math.min(sb.x0, e.screen.x)
    sb.y0 = Math.min(sb.y0, e.screen.y)
    sb.x1 = Math.max(sb.x1, e.screen.x)
    sb.y1 = Math.max(sb.y1, e.screen.y)
    // Holding still = staying within a small radius. For a small drawing that radius shrinks
    // with it (a sixth of its size, from 3 px): otherwise drawing a small circle, the pen never
    // leaves the radius and the shape would snap half drawn.
    const extent = Math.max(sb.x1 - sb.x0, sb.y1 - sb.y0)
    const still = Math.min(this.jitter, Math.max(HOLD_JITTER_MIN, extent / 6))
    if (dist(e.screen, this.holdAnchor) > still) this.armHold(e.screen)
    // Skip samples closer than ~1 screen pixel: invisible, but they'd bloat the document.
    const minDist = 1 / ed.camera.z
    const added: number[] = []
    const addedPressure: number[] = []
    e.samples.forEach((p, i) => {
      if (dist(p, this.last) < minDist) return
      added.push(p.x - s.x, p.y - s.y)
      if (this.pressure) addedPressure.push(this.reading(e.pressures?.[i]))
      this.last = p
    })
    if (!added.length) return
    ed.store.put([
      { ...s, points: s.points.concat(added), ...(this.pressure && s.pressures ? { pressures: s.pressures.concat(addedPressure) } : {}) },
    ])
  }

  /**
   * Dragging out a checklist item's area right after its box snapped: from the box's top-left
   * corner to the pen (never smaller than the box itself), shown live (the dashed outline, and
   * the strike-through of a checked item follows). Barely wider than the box = no area.
   */
  private dragZone(e: PointerInfo) {
    const z = this.zoneFor!
    const ed = this.editor
    if (!z.dragging && dist(e.screen, z.from) < ZONE_DRAG_PX) return
    z.dragging = true
    const box = ed.store.get(z.id)
    if (!box || box.type !== 'geo') return
    const x0 = box.x
    const y0 = Math.min(box.y, e.page.y)
    const x1 = Math.max(box.x + box.w, e.page.x)
    const y1 = Math.max(box.y + box.h, e.page.y)
    const zone = x1 - x0 < box.w * 2 ? undefined : { x: 0, y: y0 - box.y, w: x1 - x0, h: y1 - y0 }
    ed.store.put([{ ...box, checklistZone: zone }])
    ed.setZoneEdit(z.id)
  }

  private armHold(anchor: Vec) {
    this.holdAnchor = anchor
    clearTimeout(this.holdTimer)
    this.holdTimer = window.setTimeout(() => this.snapToShape(), HOLD_TO_SNAP_MS)
  }

  private snapToShape() {
    const ed = this.editor
    const s = this.shapeId ? (ed.store.get(this.shapeId) as DrawShape | undefined) : undefined
    if (!s || this.snapped || this.consumed) return
    // Checklists first: a tick on a checkbox, or a box drawn next to a line of text.
    if (this.id === 'draw' && (ed.tickTaskFromStroke(s) || ed.makeTaskFromStroke(s))) {
      ed.store.remove([s.id])
      this.consumed = true
      return
    }
    // A box drawn next to handwriting becomes its checklist box (held or not).
    if (this.id === 'draw' && ed.linkHandwritingChecklist(s)) {
      this.consumed = true
      // Keep the pen down and pull: that drags out the item's area (see dragZone).
      this.zoneFor = { id: s.id, from: this.holdAnchor, dragging: false }
      return
    }
    const pts = strokePoints(s)
    // An arrowhead drawn on its own at the end of a line turns that line into an arrow.
    if (attachArrowHead(ed, s, pts)) {
      this.consumed = true
      return
    }
    // The stroke's own geometry only: what's drawn around it doesn't matter (holding the pen
    // still at the end is the request to straighten it).
    const r = recognizeStroke(pts, ed.camera.z)
    if (!r) return
    const style = { ...s.style }
    const marker = this.id === 'highlight' ? { highlighter: true } : {}
    // A straightened line's ends snap onto what's drawn, or the grid (not to its own stroke).
    if (!('box' in r)) {
      r.start = ed.snapPlacedPoint(r.start, { exclude: [s.id], show: false })?.p ?? r.start
      r.end = ed.snapPlacedPoint(r.end, { exclude: [s.id] })?.p ?? r.end
    }
    const shape: Shape =
      'box' in r
        ? { id: createId(), type: 'geo', geo: r.kind, ...r.box, ...(r.rotation ? { rotation: r.rotation } : {}), ...(r.starPoints ? { starPoints: r.starPoints } : {}), style, ...marker, ...(this.id === 'draw' ? ed.newShapeFill() : {}) }
        : { id: createId(), type: r.kind, x: r.start.x, y: r.start.y, end: sub(r.end, r.start), ...(r.bend ? { bend: r.bend } : {}), style, ...marker }
    // Preview only: the stroke stays (dimmed) until the pen lifts.
    ed.setSnapPreview({ shape, strokeId: s.id })
    this.snapped = { initial: shape, current: shape, anchor: this.lastPage(s), anchorScreen: this.holdAnchor, resizing: false, turning: false }
  }

  private lastPage(s: DrawShape): Vec {
    const n = s.points.length
    return { x: s.x + s.points[n - 2], y: s.y + s.points[n - 1] }
  }

  /** Pen still down after a snap: resize the new shape with it. */
  private resizeSnapped(e: PointerInfo) {
    const sn = this.snapped!
    if (!sn.resizing) {
      // Tremor while holding mustn't wobble the shape: start only on a deliberate move.
      if (dist(e.screen, sn.anchorScreen) <= this.jitter) return
      sn.resizing = true
    }
    const s = sn.initial
    let next: Shape | null = null
    if (s.type === 'line' || s.type === 'arrow') {
      const start = { x: s.x, y: s.y }
      const at = this.editor.snapPlacedPoint(e.page, { exclude: [this.shapeId ?? ''] })?.p ?? e.page
      const end = sub(at, start)
      const before = Math.hypot(s.end.x, s.end.y) || 1
      const k = Math.hypot(end.x, end.y) / before
      next = { ...s, end, ...(s.bend ? { bend: s.bend * k } : {}) }
    } else if (s.type === 'geo') {
      const c = { x: s.x + s.w / 2, y: s.y + s.h / 2 }
      const k = Math.min(40, Math.max(0.05, dist(e.page, c) / (dist(sn.anchor, c) || 1)))
      const w = Math.max(4, s.w * k)
      const h = Math.max(4, s.h * k)
      next = { ...s, x: c.x - w / 2, y: c.y - h / 2, w, h }
      const rotation = snapRotation(s, c, sn.anchor, e.page, this.editor.camera.z, sn.turning)
      if (rotation !== s.rotation) sn.turning = true
      if (rotation === undefined) delete (next as GeoShape).rotation
      else (next as GeoShape).rotation = rotation
    }
    if (!next || !this.shapeId) return
    sn.current = next
    this.editor.setSnapPreview({ shape: next, strokeId: this.shapeId })
  }

  onPointerUp() {
    clearTimeout(this.holdTimer)
    this.editor.clearPointSnap()
    if (this.zoneFor) {
      this.zoneFor = null
      this.editor.setZoneEdit(null)
    }
    if (!this.shapeId) return
    const ed = this.editor
    const id = this.shapeId
    // A pen that doesn't really sense pressure reports the same value throughout: an even line.
    const drawn = ed.store.get(id) as DrawShape | undefined
    // (Judged on the raw readings: a soft sensitivity flattens the stored ones on purpose.)
    if (drawn?.pressures && !this.snapped) {
      const ps = this.rawPressures.length ? this.rawPressures : drawn.pressures
      if (Math.max(...ps) - Math.min(...ps) < 0.02) {
        const { pressures: _even, ...rest } = drawn
        void _even
        ed.store.put([rest])
      }
    }
    if (this.pressure) ed.learnPressure(this.rawPressures)
    this.rawPressures = []
    const snapped = this.snapped
    this.shapeId = null
    this.snapped = null
    if (!snapped && !this.consumed && this.id === 'draw') {
      const s = ed.store.get(id) as DrawShape | undefined
      // A small box drawn just left of a line of text turns that line into a checklist item;
      // a tick on a checkbox checks it.
      if (s && (ed.tickTaskFromStroke(s) || ed.makeTaskFromStroke(s))) ed.store.remove([id])
      // Handwritten checklists: a box beside handwriting, or handwriting beside a box.
      else if (s) ed.linkHandwritingChecklist(s)
    }
    if (snapped) {
      // The stroke becomes the previewed shape, with a short cross-fade.
      const stroke = ed.store.get(id)
      ed.setSnapPreview(null)
      ed.store.remove([id])
      ed.store.put([snapped.current])
      if (stroke) startSnapAnim(snapped.current.id, stroke)
    }
    ed.store.commit()
    // The new shape is selected, so its format bar (line and fill colour) shows right away.
    if (snapped) ed.select([snapped.current.id], { soft: true })
  }

  onCancel() {
    clearTimeout(this.holdTimer)
    this.editor.clearPointSnap()
    this.zoneFor = null
    this.editor.setZoneEdit(null)
    if (!this.shapeId) return
    this.shapeId = null
    this.snapped = null
    this.editor.setSnapPreview(null)
    this.editor.store.cancel()
  }
}

/** Until the shape starts turning, turns smaller than this (radians) are ignored: resizing alone mustn't tilt it. */
const ROTATE_DEADZONE = (7 * Math.PI) / 180
/** The turned shape snaps to multiples of this… */
const ROTATE_STEP = Math.PI / 12
/** …when within this of one (radians). */
const ROTATE_SNAP = (4 * Math.PI) / 180
/** Turning needs the pen at least this far (screen px) from the centre, or the angle is jittery. */
const ROTATE_MIN_RADIUS = 24

/**
 * The rotation of a previewed shape whose pen moved from `anchor` to `pen` around centre `c`:
 * its own turn plus the pen's turn around the centre, snapping to 15° steps (0° included) when
 * close. Small wobbles are ignored until it has started turning (`free`). Undefined = not
 * turned at all.
 */
export function snapRotation(s: GeoShape, c: Vec, anchor: Vec, pen: Vec, zoom: number, free = false): number | undefined {
  const base = s.rotation ?? 0
  const reach = ROTATE_MIN_RADIUS / zoom
  if (dist(anchor, c) < reach || dist(pen, c) < reach) return s.rotation
  let turn = Math.atan2(pen.y - c.y, pen.x - c.x) - Math.atan2(anchor.y - c.y, anchor.x - c.x)
  turn = Math.atan2(Math.sin(turn), Math.cos(turn)) // -π…π
  if (!free && Math.abs(turn) < ROTATE_DEADZONE) return s.rotation
  let r = base + turn
  const snapped = Math.round(r / ROTATE_STEP) * ROTATE_STEP
  if (Math.abs(r - snapped) < ROTATE_SNAP) r = snapped
  r = Math.atan2(Math.sin(r), Math.cos(r))
  return Math.abs(r) < 1e-9 ? undefined : r
}

const strokePoints = (s: DrawShape): Vec[] => {
  const pts: Vec[] = []
  for (let i = 0; i < s.points.length; i += 2) pts.push({ x: s.x + s.points[i], y: s.y + s.points[i + 1] })
  return pts
}

/**
 * If the stroke is a "V" whose point sits on the end of a line (a snapped line, or a straight
 * or gently curved pen stroke) and opens back along it, make that line an arrow and drop the V.
 */
function attachArrowHead(ed: Editor, s: DrawShape, pts: Vec[]): boolean {
  const v = recognizeChevron(pts, ed.camera.z)
  if (!v) return false
  const reach = Math.max(v.size * 0.7, 14 / ed.camera.z)
  let best: { shape: LinearShape; replaces: ShapeId; d: number } | null = null
  for (const other of ed.store.getAll()) {
    if (other.id === s.id || !boxContainsPoint(expandBox(getBounds(other), reach), v.apex)) continue
    let line: LinearShape | null = null
    if (other.type === 'line') line = other
    else if ((other.type === 'draw' || other.type === 'highlight') && other.type === s.type) {
      const r = recognizeStroke(strokePoints(other), ed.camera.z)
      if (r?.kind === 'line') {
        line = { id: other.id, type: 'line', x: r.start.x, y: r.start.y, end: sub(r.end, r.start), style: other.style, ...(r.bend ? { bend: r.bend } : {}) }
        if (other.type === 'highlight') line.highlighter = true
      }
    }
    if (!line) continue
    const a = { x: line.x, y: line.y }
    const b = { x: line.x + line.end.x, y: line.y + line.end.y }
    for (const [tipAtEnd, tip] of [[true, b], [false, a]] as const) {
      const d = dist(tip, v.apex)
      if (d > reach || (best && d >= best.d)) continue
      // Direction the line arrives at that end; the V must open back along it.
      const oriented: LinearShape = tipAtEnd ? line : { ...line, x: b.x, y: b.y, end: sub(a, b), ...(line.bend ? { bend: -line.bend } : {}) }
      const ang = endTangentAngle(oriented)
      if (Math.cos(ang) * v.opens.x + Math.sin(ang) * v.opens.y > -0.6) continue
      best = { shape: { ...oriented, type: 'arrow' }, replaces: other.id, d }
    }
  }
  if (!best) return false
  ed.store.remove([s.id])
  ed.store.put([best.shape])
  return true
}

/** Geometric shapes (the kind comes from `editor.geo`): drag a box (Shift = square, Alt = from centre); tap = default size. */
export class GeoTool implements Tool {
  readonly id = 'geo'
  readonly cursor = 'crosshair'
  private readonly editor: Editor
  private origin: { page: Vec; screen: Vec } | null = null
  private shapeId: ShapeId | null = null

  constructor(editor: Editor) {
    this.editor = editor
  }

  onPointerDown(e: PointerInfo) {
    const ed = this.editor
    ed.store.begin()
    // The first corner snaps onto what's drawn, or the grid (Alt: freely).
    const start = e.alt ? e.page : (ed.snapPlacedPoint(e.page)?.p ?? e.page)
    this.origin = { page: start, screen: e.screen }
    this.shapeId = null
  }

  onPointerMove(e: PointerInfo) {
    const o = this.origin
    if (!o) return
    if (!this.shapeId && !exceedsDrag(e, o.screen)) return
    // The dragged corner snaps too (not with Shift, which keeps it square, or Alt).
    const ed = this.editor
    const at = e.shift || e.alt ? (ed.clearPointSnap(), e.page) : (ed.snapPlacedPoint(e.page, { exclude: this.shapeId ? [this.shapeId] : [] })?.p ?? e.page)
    let dx = at.x - o.page.x
    let dy = at.y - o.page.y
    if (e.shift) {
      const side = Math.max(Math.abs(dx), Math.abs(dy))
      dx = Math.sign(dx || 1) * side
      dy = Math.sign(dy || 1) * side
    }
    const x0 = e.alt ? o.page.x - dx : o.page.x
    const y0 = e.alt ? o.page.y - dy : o.page.y
    const x1 = o.page.x + dx
    const y1 = o.page.y + dy
    this.put({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.max(1, Math.abs(x1 - x0)), h: Math.max(1, Math.abs(y1 - y0)) })
  }

  onPointerUp() {
    this.editor.clearPointSnap()
    const o = this.origin
    if (!o) return
    if (!this.shapeId) {
      const size = 140
      this.put({ x: o.page.x - size / 2, y: o.page.y - size / 2, w: size, h: size })
    }
    this.origin = null
    this.shapeId = null
    this.editor.store.commit()
  }

  onCancel() {
    this.editor.clearPointSnap()
    if (!this.origin) return
    this.origin = null
    this.shapeId = null
    this.editor.store.cancel()
  }

  private put(box: { x: number; y: number; w: number; h: number }) {
    const ed = this.editor
    this.shapeId ??= createId()
    const shape: GeoShape = { id: this.shapeId, type: 'geo', geo: ed.geo, style: { ...ed.style }, ...ed.newShapeFill(), ...box }
    ed.store.put([shape])
  }
}

/** Line and arrow: drag from start to end (Shift snaps to 15°). A tap creates nothing. */
export class LinearTool implements Tool {
  readonly cursor = 'crosshair'
  readonly id: 'line' | 'arrow'
  private readonly editor: Editor
  private origin: { page: Vec; screen: Vec } | null = null
  private shapeId: ShapeId | null = null

  constructor(editor: Editor, type: 'line' | 'arrow') {
    this.editor = editor
    this.id = type
  }

  onPointerDown(e: PointerInfo) {
    const ed = this.editor
    ed.store.begin()
    // The start snaps onto what's drawn (a corner, a line's end, a crossing, an outline) or the
    // grid; Alt places it freely.
    const start = e.alt ? e.page : (ed.snapPlacedPoint(e.page)?.p ?? e.page)
    this.origin = { page: start, screen: e.screen }
    this.shapeId = null
  }

  onPointerMove(e: PointerInfo) {
    const o = this.origin
    if (!o) return
    if (!this.shapeId && !exceedsDrag(e, o.screen)) return
    const ed = this.editor
    this.shapeId ??= createId()
    // The end: Shift keeps 15° steps; otherwise it snaps like the start (not to the line itself).
    const end = e.shift
      ? snapAngle(o.page, e.page)
      : e.alt
        ? (ed.clearPointSnap(), e.page)
        : (ed.snapPlacedPoint(e.page, { exclude: [this.shapeId] })?.p ?? e.page)
    const shape: LinearShape = {
      id: this.shapeId,
      type: this.id,
      x: o.page.x,
      y: o.page.y,
      style: { ...ed.style },
      end: sub(end, o.page),
    }
    ed.store.put([shape])
  }

  onPointerUp() {
    this.editor.clearPointSnap()
    if (!this.origin) return
    const created = this.shapeId !== null
    this.origin = null
    this.shapeId = null
    if (created) this.editor.store.commit()
    else this.editor.store.cancel()
  }

  onCancel() {
    this.editor.clearPointSnap()
    if (!this.origin) return
    this.origin = null
    this.shapeId = null
    this.editor.store.cancel()
  }
}

/**
 * Base for tools that act on a tap, on release (text, note). Acting on release matters on
 * mobile: focusing a text field only opens the keyboard inside a "user activation", and for
 * touch that's pointerup, not pointerdown.
 */
abstract class TapTool implements Tool {
  abstract readonly id: 'text' | 'note' | 'fill'
  abstract readonly cursor: string
  protected readonly editor: Editor
  private down: Vec | null = null

  constructor(editor: Editor) {
    this.editor = editor
  }

  onPointerDown(e: PointerInfo) {
    this.down = e.screen
  }

  onPointerMove() {}

  onPointerUp(e: PointerInfo) {
    const down = this.down
    this.down = null
    if (!down || exceedsDrag(e, down)) return
    this.onTap(e)
  }

  onCancel() {
    this.down = null
  }

  protected abstract onTap(e: PointerInfo): void
}

/**
 * Text: text boxes, like stickers without the paper (see NoteShape.bare). Tap to place one
 * (a default frame, typing starts), or drag to draw its frame first; either way the text
 * wraps and sizes itself to the frame, and follows it when the frame is resized. Tapping
 * existing text or a text box selects it (double-tap edits it); a checklist box toggles.
 */
export class TextTool implements Tool {
  readonly id = 'text'
  readonly cursor = 'text'
  private readonly editor: Editor
  private down: { screen: Vec; page: Vec } | null = null
  /** The text box being dragged out. */
  private dragged: ShapeId | null = null

  constructor(editor: Editor) {
    this.editor = editor
  }

  onPointerDown(e: PointerInfo) {
    this.down = { screen: e.screen, page: e.page }
    this.dragged = null
  }

  onPointerMove(e: PointerInfo) {
    const d = this.down
    if (!d) return
    const ed = this.editor
    if (!this.dragged) {
      if (!exceedsDrag(e, d.screen)) return
      // Dragging: a text box framed by the drag (typing starts once it's let go).
      ed.stopEditing()
      ed.store.begin()
      const shape: Shape = {
        id: createId(),
        type: 'note',
        bare: true,
        ...frameOf(d.page, e.page, ed.camera.z),
        text: '',
        noteColor: ed.noteColor,
        font: ed.font,
        style: { ...ed.style, opacity: ed.style.opacity ?? 1 },
      }
      ed.store.put([shape])
      this.dragged = shape.id
      return
    }
    ed.sizeTextBox(this.dragged, frameOf(d.page, e.page, ed.camera.z))
  }

  onPointerUp(e: PointerInfo) {
    const d = this.down
    const id = this.dragged
    this.down = null
    this.dragged = null
    if (!d) return
    const ed = this.editor
    if (id) {
      // The frame is drawn: type into it.
      ed.editCreatedTextBox(id)
      return
    }
    if (exceedsDrag(e, d.screen)) return
    const task = ed.taskAt(e.page, e.pointerType)
    if (task) return ed.toggleTask(task.id, task.para)
    const hit = ed.pickShape(e.page, e.pointerType)
    // Tapping existing text selects it (format bar); double-tap edits it in place.
    if (hit?.type === 'text' || (hit?.type === 'note' && hit.bare)) ed.select([hit.id])
    // The pen asks first: type it, or say it (no keyboard popping up unasked).
    else if (e.pointerType === 'pen' && ed.offerVoiceForText) ed.openTextPrompt(e.screen, e.page)
    else ed.createTextBox(e.page)
  }

  onCancel() {
    if (this.dragged) this.editor.store.cancel()
    this.down = null
    this.dragged = null
  }
}

/**
 * A path (pen stroke, line…) cut along every segment of the eraser's path in turn; null when
 * none of it was touched.
 */
function cutAlong(s: CuttableShape, path: readonly Vec[], radius: number): Shape[] | null {
  let pieces: Shape[] = [s]
  let touched = false
  const segs = path.length > 1 ? path.length - 1 : 1
  for (let i = 0; i < segs; i++) {
    const a = path[i]
    const b = path[Math.min(i + 1, path.length - 1)]
    const next: Shape[] = []
    for (const piece of pieces) {
      const cut = isCuttable(piece) ? eraseAlong(piece, a, b, radius) : null
      if (cut) touched = true
      next.push(...(cut ?? [piece]))
    }
    pieces = next
    if (!pieces.length) break
  }
  return touched ? pieces : null
}

/** A text box's frame from a drag (either direction), never smaller than a short line on screen. */
function frameOf(a: Vec, b: Vec, z: number) {
  const minW = 60 / z
  const minH = 28 / z
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.max(minW, Math.abs(b.x - a.x)), h: Math.max(minH, Math.abs(b.y - a.y)) }
}

/** Sticky note: tap to place a note (in `editor.noteColor`); it's selected so its format bar shows. */
export class NoteTool extends TapTool {
  readonly id = 'note'
  readonly cursor = 'crosshair'

  protected onTap(e: PointerInfo) {
    const ed = this.editor
    const hit = ed.pickShape(e.page, e.pointerType)
    // Tapping a note selects it (format bar); double-tap edits it in place.
    if (hit?.type === 'note') ed.select([hit.id])
    else ed.createNoteAt(e.page)
  }
}

/**
 * Eraser, in two modes (`editor.eraserMode`), with an adjustable size (`editor.eraserSize`,
 * shown as a circle under the pen):
 *  - stroke ("eraser as a brush", the default), vector style: a true cutter. Exactly what lies
 *    under it is removed, from every object there (through all the layers), and nothing else
 *    moves. Pen strokes, highlights, lines and arrows are cut along its path; filled shapes and
 *    fill regions lose the area it passes over and keep their fill, with the outline following
 *    the cut; unfilled shapes' outlines are cut into exact paths; a shape's inner lines and its
 *    label stay (see erase.ts). Text, notes and media are left alone.
 *  - object: every object the eraser touches (only the topmost at each point) fades while
 *    dragging and is deleted on release.
 * Either way the whole drag is one undo step.
 */
export class EraserTool implements Tool {
  readonly id = 'eraser'
  readonly cursor = 'cell'
  private readonly editor: Editor
  private last: Vec | null = null
  private mode: 'object' | 'stroke' = 'object'

  constructor(editor: Editor) {
    this.editor = editor
  }

  /**
   * Eraser radius in page units: the size set in the eraser menu, on the canvas itself, like a
   * real eraser. It covers the same part of the drawing at any zoom (its circle on screen grows
   * as you zoom in and shrinks as you zoom out).
   */
  private radius(_e: PointerInfo) {
    return this.editor.eraserSize
  }

  onPointerDown(e: PointerInfo) {
    this.mode = this.editor.eraserMode
    this.last = e.page
    if (this.mode === 'stroke') this.editor.store.begin()
    this.sweep(e, [e.page])
  }

  onPointerMove(e: PointerInfo) {
    if (this.last) this.sweep(e, e.samples)
  }

  /** A hovering pen shows the eraser's size where it would erase. */
  onHover(e: PointerInfo) {
    this.editor.setEraserCursor({ p: e.page, r: this.radius(e) })
  }

  private sweep(e: PointerInfo, samples: Vec[]) {
    const ed = this.editor
    const radius = this.radius(e)
    ed.setEraserCursor({ p: samples[samples.length - 1], r: radius })
    if (this.mode === 'stroke') return this.cut(samples, radius)
    const hits = new Set(ed.erasingIds)
    const order = ed.getShapesTopDown()
    for (const p of samples) {
      const a = this.last ?? p
      // Only the topmost object here. Ones already fading still count as being on top, so a
      // single pass can't reach what's under them.
      const top = order.find((s) => segmentHitsShape(s, a, p, radius))
      if (top) hits.add(top.id)
      this.last = p
    }
    if (hits.size !== ed.erasingIds.size) ed.setErasing(hits)
  }

  /**
   * Brush mode: a true cutter. Wherever it passes, every object under it is cut (not only the
   * top one: it goes through all the layers), and only there: paths are sliced, filled areas
   * lose what it covered, and a shape is taken apart exactly as drawn (see erase.ts), so
   * nothing that remains moves. A shape it only passes near is left untouched.
   */
  private cut(samples: Vec[], radius: number) {
    const ed = this.editor
    if (!samples.length) return
    // This move's samples (from where the last one left off) as one path, cut in one go per
    // object: smooth even with a pen sending hundreds of samples a second.
    const path = [this.last ?? samples[0], ...samples]
    this.last = samples[samples.length - 1]
    const xs = path.map((p) => p.x)
    const ys = path.map((p) => p.y)
    const reach = expandBox({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }, radius)
    for (const s of ed.getShapesTopDown()) {
      // Out of reach: not even looked at.
      if (!boxesOverlap(getBounds(s), reach)) continue
      const pieces = this.cutShape(s, path, radius)
      if (!pieces) continue
      if (!pieces.some((x) => x.id === s.id)) ed.store.remove([s.id])
      if (pieces.length) ed.store.put(pieces)
    }
  }

  /** What's left of `s` after the eraser passes along `path`, or null when it isn't touched. */
  private cutShape(s: Shape, path: readonly Vec[], radius: number): Shape[] | null {
    const ed = this.editor
    let pieces: Shape[] | null = null
    if (isCuttable(s)) pieces = cutAlong(s, path, radius)
    else if (s.type === 'fill') pieces = eraseFillPath(s, path, radius)
    // Text, stickers, text boxes, pictures, videos, cards: masked where it passes (mask.ts).
    else if (isMaskable(s)) return eraseMaskPath(s, path, radius)
    else if (s.type === 'geo') {
      // Its parts (area or outline, inner lines, label), each cut on its own; it's only taken
      // apart if one of them was really cut.
      const parts = geoParts(s, ed.isDark)
      let touched = false
      const left: Shape[] = []
      for (const part of parts) {
        const cut = part.type === 'fill' ? eraseFillPath(part, path, radius) : isCuttable(part) ? cutAlong(part, path, radius) : null
        if (cut) touched = true
        left.push(...(cut ?? [part]))
      }
      if (!touched) return null
      pieces = left
    }
    if (!pieces) return null
    // A shape, outline or line cut in two or more stays one object (its pieces grouped) until
    // Ungroup / Split breaks it apart; cut fill regions stay one compound region the same way.
    // Pen and highlighter ink just splits.
    const vector = s.type === 'geo' || s.type === 'line' || s.type === 'arrow' || (s.type === 'draw' && !!s.vector)
    if (vector && pieces.length > 1 && !s.groupId) {
      const groupId = createId()
      pieces = pieces.map((x) => ({ ...x, groupId }))
    }
    return pieces
  }

  onPointerUp() {
    const ed = this.editor
    this.last = null
    ed.setEraserCursor(null)
    if (this.mode === 'stroke') {
      ed.store.commit()
      return
    }
    const ids = [...ed.erasingIds]
    ed.setErasing(new Set())
    if (ids.length) ed.store.remove(ids)
  }

  onCancel() {
    const ed = this.editor
    if (this.last && this.mode === 'stroke') ed.store.cancel()
    this.last = null
    ed.setEraserCursor(null)
    ed.setErasing(new Set())
  }
}

/**
 * Eyedropper: press, aim with the magnifier (it shows the pixels under the point and, in its
 * ring, the colour that will be taken), lift on an object to take on its look for what you
 * draw next (colour, opacity, stroke width, line style, fill; font for text and notes; a
 * picture gives the colour of the pixel), then go back to the previous tool.
 */
export class EyedropperTool implements Tool {
  readonly id = 'eyedropper'
  readonly cursor = 'crosshair'
  private readonly editor: Editor
  private active = false

  constructor(editor: Editor) {
    this.editor = editor
  }

  onPointerDown(e: PointerInfo) {
    this.active = true
    this.editor.showLoupe(e.screen, e.page, e.pointerType)
  }

  onPointerMove(e: PointerInfo) {
    if (this.active) this.editor.showLoupe(e.screen, e.page, e.pointerType)
  }

  onPointerUp(e: PointerInfo) {
    if (!this.active) return
    this.active = false
    this.editor.hideLoupe()
    this.editor.eyedropAt(e.page, e.screen, e.pointerType)
  }

  onCancel() {
    this.active = false
    this.editor.hideLoupe()
  }
}

/**
 * Paint bucket: tap inside an enclosed area to fill it with the current colour. A shape's
 * inside gets that shape's fill colour; an area enclosed by strokes (one or several, small
 * gaps forgiven) gets a filled region under them; tapping a filled region recolours it.
 */
export class FillTool extends TapTool {
  readonly id = 'fill'
  readonly cursor = 'crosshair'

  protected onTap(e: PointerInfo) {
    this.editor.fillAt(e.page)
  }
}

/** Laser pointer: a glowing trail that fades; never changes the document. */
export class LaserTool implements Tool {
  readonly id = 'laser'
  readonly cursor = 'crosshair'
  private readonly editor: Editor
  private active = false

  constructor(editor: Editor) {
    this.editor = editor
  }

  onPointerDown(e: PointerInfo) {
    this.active = true
    this.editor.addLaserPoints([e.page])
  }

  onPointerMove(e: PointerInfo) {
    if (this.active) this.editor.addLaserPoints(e.samples)
  }

  onPointerUp() {
    this.active = false
  }

  onCancel() {
    this.active = false
  }
}

/** Hand: drag to pan. */
export class HandTool implements Tool {
  readonly id = 'hand'
  readonly cursor = 'grab'
  private readonly editor: Editor
  private last: Vec | null = null

  constructor(editor: Editor) {
    this.editor = editor
  }

  onPointerDown(e: PointerInfo) {
    this.last = e.screen
    this.editor.setCursor('grabbing')
  }

  onPointerMove(e: PointerInfo) {
    if (!this.last) return
    this.editor.panBy(e.screen.x - this.last.x, e.screen.y - this.last.y)
    this.last = e.screen
  }

  onPointerUp() {
    this.onCancel()
  }

  onCancel() {
    this.last = null
    this.editor.setCursor(this.cursor)
  }
}
