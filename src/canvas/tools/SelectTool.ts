import { bendThrough } from '../curves'
import type { Editor } from '../editor'
import { getStrokeWidth, isAspectLocked, resizeShape, rotatePoint, translateShape } from '../geometry'
import { transformShape } from '../transform'
import { cornerRadiusAt, getGeoOutline } from '../paths'
import { add, boxContainsPoint, dist, mapBox, snapAngle, sub, type Affine, type Box, type Vec } from '../math'
import {
  getSelectionUi,
  hitRadiusHandle,
  hitSelectionHandle,
  radiusFromHandle,
  HANDLE_CURSORS,
  type RadiusHandle,
  type SelectionFrame,
  type BoxHandle,
  type LineHandle,
} from '../selection'
import { isHtmlShape, type GeoShape, type LinearShape, type Shape, type ShapeId } from '../types'
import { exceedsDrag, handleRadius, type PointerInfo, type Tool } from './types'

type State =
  | { kind: 'idle' }
  /** Pressed on a selected shape (or inside the selection); becomes `translating` once it moves. */
  | { kind: 'pointing'; originScreen: Vec; originPage: Vec; hitId: ShapeId | null; wasSelected: boolean }
  /** Pressed on an unselected shape: a tap selects it; a drag draws a lasso instead of moving it. */
  | { kind: 'pointing-unselected'; originScreen: Vec; originPage: Vec; hitId: ShapeId; additive: boolean }
  /** `start`: the selection's bounds when the move began (for alignment guides). */
  /** `proxy`: a big selection, moved as a picture until release (see `asPicture`); `d` the move so far. */
  | { kind: 'translating'; originPage: Vec; initial: Shape[]; start: Box | null; proxy: boolean; d: Vec }
  | {
      kind: 'lassoing'
      originScreen: Vec
      loop: Vec[]
      base: ShapeId[]
      /** The selection before this press (put back if the gesture is interrupted). */
      prior: ShapeId[]
      moved: boolean
    }
  /** `frame`: the selection box (page, unrotated) and its turn: resizing happens in that frame. */
  | {
      kind: 'resizing'
      handle: BoxHandle
      originPage: Vec
      frame: SelectionFrame
      initial: Shape[]
      proxy: boolean
      /** The selection's bounds when it began, and the last scale shown (picture mode). */
      bounds: Box | null
      last: { kx: number; ky: number; cx: number; cy: number } | null
    }
  /** Turning the selection with the rotation handle, about `centre`. */
  | { kind: 'rotating'; centre: Vec; startAngle: number; baseRotation: number; initial: Shape[]; proxy: boolean; frame: SelectionFrame; angle: number }
  | { kind: 'dragging-end'; handle: LineHandle; initial: LinearShape }
  /**
   * Pressed a corner-rounding dot. A tap highlights that corner (or un-highlights it); a drag
   * rounds every corner, or only its own while a corner is highlighted.
   */
  | { kind: 'rounding'; handle: RadiusHandle; initial: GeoShape; originScreen: Vec; moved: boolean }

/** `s` with corner `index` rounded by `r`, the others as they were. */
export function withCornerRadius(s: GeoShape, index: number, r: number): GeoShape {
  const n = getGeoOutline(s.geo, s.w, s.h, 0, s.starPoints).outline.length
  const radii = Array.from({ length: n }, (_, i) => cornerRadiusAt(s, i))
  radii[index] = r
  // All the same again: back to one radius for the whole shape.
  if (radii.every((x) => Math.abs(x - radii[0]) < 1e-9)) return { ...s, cornerRadius: radii[0] || undefined, cornerRadii: undefined }
  return { ...s, cornerRadii: radii }
}

/**
 * A selection this big (shapes, or stroke points in all) moves, resizes and turns as one
 * picture: drawn once into a bitmap, then only that bitmap is moved each frame; the strokes
 * themselves change once, on release. Smaller ones are edited live (exact outlines, snapping
 * against their real outline, text re-wrapping as it resizes).
 */
const PICTURE_MIN_SHAPES = 24
const PICTURE_MIN_POINTS = 3000

function asPicture(shapes: readonly Shape[]): boolean {
  if (!shapes.length || shapes.some(isHtmlShape)) return false
  if (shapes.length >= PICTURE_MIN_SHAPES) return true
  let points = 0
  for (const s of shapes) points += 'points' in s ? s.points.length / 2 : 8
  return points >= PICTURE_MIN_POINTS
}

/** Turn points by `angle` about `c`. */
const rotator = (c: Vec, angle: number) => {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return (q: Vec): Vec => ({ x: c.x + (q.x - c.x) * cos - (q.y - c.y) * sin, y: c.y + (q.x - c.x) * sin + (q.y - c.y) * cos })
}

const rotationAbout = (c: Vec, angle: number): Affine => {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  return [cos, sin, -sin, cos, c.x - c.x * cos + c.y * sin, c.y - c.x * sin - c.y * cos]
}

/** Smallest scale factor, so a box can be flipped through zero without collapsing. */
const MIN_SCALE = 0.01
const nonZero = (s: number) => (Math.abs(s) < MIN_SCALE ? (s < 0 ? -MIN_SCALE : MIN_SCALE) : s)

/**
 * Select / move / resize, as a small state machine:
 *
 *   idle ─down on handle──────────────▶ resizing | dragging-end ─up─▶ idle
 *   idle ─down on selected shape/box──▶ pointing ─drag─▶ translating ─up─▶ idle
 *   idle ─down on unselected shape────▶ pointing-unselected ─up─▶ select it
 *                                                            └drag─▶ lassoing
 *
 * So dragging only ever moves what is already selected: touching a shape and dragging never
 * yanks it around by accident; it starts a selection loop instead.
 *   idle ─down on empty canvas────▶ lassoing ─up─▶ idle   (selects what the loop fully encloses)
 *
 * Every state that edits shapes runs inside one store gesture: the whole drag is one undo
 * step, and cancelling restores the shapes exactly.
 */
export class SelectTool implements Tool {
  readonly id = 'select'
  readonly cursor = 'default'
  private state: State = { kind: 'idle' }
  private readonly editor: Editor
  /** Picture mode: the latest pointer move, applied once per animation frame. */
  private pending: PointerInfo | null = null
  private moveFrame = 0

  constructor(editor: Editor) {
    this.editor = editor
  }

  onPointerDown(e: PointerInfo) {
    const ed = this.editor
    ed.setHovered(null)

    const ui = getSelectionUi(ed)
    const handle = ui && hitSelectionHandle(ui, e.screen, handleRadius(e.pointerType))
    if (ui && handle) {
      ed.store.begin()
      if (handle === 'rotate' && ui.kind === 'box') {
        const b = ui.frame.box
        const centre = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
        this.state = {
          kind: 'rotating',
          centre,
          startAngle: Math.atan2(e.page.y - centre.y, e.page.x - centre.x),
          baseRotation: ui.frame.rotation,
          initial: ed.getSelectedShapes(),
          proxy: false,
          frame: ui.frame,
          angle: 0,
        }
        this.state.proxy = asPicture(this.state.initial)
      } else if (handle === 'radius') {
        const i = hitRadiusHandle(ui, e.screen, handleRadius(e.pointerType))!
        const only = ed.getSelectedShapes()[0] as GeoShape
        this.state = { kind: 'rounding', handle: (ui as Extract<typeof ui, { kind: 'box' }>).radius[i], initial: only, originScreen: e.screen, moved: false }
      } else if (ui.kind === 'line') {
        this.state = { kind: 'dragging-end', handle: handle as LineHandle, initial: ed.store.get(ui.shapeId) as LinearShape }
      } else {
        const frame = (ui as Extract<typeof ui, { kind: 'box' }>).frame
        const initial = ed.getSelectedShapes()
        const box = handle as BoxHandle
        const corner = /[ns]/.test(box) && /[ew]/.test(box)
        // As a picture only where it scales like one: a straight box, freehand ink if it's a
        // single shape (shapes keep their outline width), text only from a corner (else it re-wraps).
        const proxy =
          asPicture(initial) &&
          !frame.rotation &&
          (initial.length > 1 || ['draw', 'highlight', 'fill'].includes(initial[0].type)) &&
          (corner || !initial.some((s) => s.type === 'text'))
        this.state = { kind: 'resizing', handle: box, originPage: e.page, frame, initial, proxy, bounds: ed.getSelectionBounds(), last: null }
      }
      return
    }

    const hit = ed.pickShape(e.page, e.pointerType)
    if (hit && ed.selectedIds.has(hit.id)) {
      this.state = { kind: 'pointing', originScreen: e.screen, originPage: e.page, hitId: hit.id, wasSelected: true }
      return
    }
    if (hit) {
      this.state = { kind: 'pointing-unselected', originScreen: e.screen, originPage: e.page, hitId: hit.id, additive: e.shift }
      return
    }

    // Pressing inside the current selection's box drags the whole selection.
    const bounds = ed.getSelectionBounds()
    if (bounds && !e.shift && boxContainsPoint(bounds, e.page)) {
      this.state = { kind: 'pointing', originScreen: e.screen, originPage: e.page, hitId: null, wasSelected: true }
      return
    }

    // Empty canvas: nothing is deselected yet. A tap (no movement) deselects when it lifts; a
    // drag draws a selection loop; a second finger makes it a pan / zoom, which keeps the
    // selection as it was.
    this.state = { kind: 'lassoing', originScreen: e.screen, loop: [e.page], base: e.shift ? [...ed.selectedIds] : [], prior: [...ed.selectedIds], moved: false }
  }

  onPointerMove(e: PointerInfo) {
    const st = this.state
    // A picture moves at most once per frame (pens report up to 240 moves a second).
    if ((st.kind === 'translating' || st.kind === 'resizing' || st.kind === 'rotating') && st.proxy && typeof requestAnimationFrame === 'function') {
      this.pending = e
      this.moveFrame ||= requestAnimationFrame(() => this.flushMove())
      return
    }
    this.move(e)
  }

  /** Apply the move waiting for this frame (also right before a release, so it lands where shown). */
  private flushMove() {
    if (this.moveFrame) cancelAnimationFrame(this.moveFrame)
    this.moveFrame = 0
    const e = this.pending
    this.pending = null
    if (e) this.move(e)
  }

  private dropMove() {
    if (this.moveFrame) cancelAnimationFrame(this.moveFrame)
    this.moveFrame = 0
    this.pending = null
  }

  private move(e: PointerInfo) {
    const ed = this.editor
    const st = this.state
    switch (st.kind) {
      case 'pointing': {
        if (!exceedsDrag(e, st.originScreen)) return
        ed.store.begin()
        const initial = ed.getSelectedShapes()
        const start = ed.getSelectionBounds()
        this.state = { kind: 'translating', originPage: st.originPage, initial, start, proxy: !!start && asPicture(initial), d: { x: 0, y: 0 } }
        this.move(e)
        return
      }
      case 'pointing-unselected': {
        if (!exceedsDrag(e, st.originScreen)) return
        const prior = [...ed.selectedIds]
        if (!st.additive) ed.selectNone()
        this.state = { kind: 'lassoing', originScreen: st.originScreen, loop: [st.originPage], base: [...ed.selectedIds], prior, moved: true }
        this.onPointerMove(e)
        return
      }
      case 'translating': {
        let d = sub(e.page, st.originPage)
        if (e.shift) d = Math.abs(d.x) > Math.abs(d.y) ? { x: d.x, y: 0 } : { x: 0, y: d.y }
        // Smart guides: line up edges and centres with other objects (Alt turns it off).
        // A single line or arrow moved: its ends snap onto what's drawn (whichever end is
        // nearer to something); otherwise, smart guides line up edges and centres with other
        // objects (Alt turns both off).
        const line = st.initial.length === 1 && (st.initial[0].type === 'line' || st.initial[0].type === 'arrow') ? (st.initial[0] as LinearShape) : null
        let endSnapped = false
        if (line && !e.alt && !e.shift) {
          const ends = [
            { x: line.x + d.x, y: line.y + d.y },
            { x: line.x + line.end.x + d.x, y: line.y + line.end.y + d.y },
          ]
          let best: { shift: Vec; snap: NonNullable<ReturnType<typeof ed.snapPlacedPoint>> } | null = null
          for (const q of ends) {
            const hit = ed.snapPlacedPoint(q, { exclude: [line.id], grid: false, show: false })
            if (hit && (!best || Math.hypot(hit.p.x - q.x, hit.p.y - q.y) < Math.hypot(best.shift.x, best.shift.y))) best = { shift: sub(hit.p, q), snap: hit }
          }
          if (best) {
            d = add(d, best.shift)
            ed.setPointSnap(best.snap)
            ed.setGuides([])
    ed.clearPointSnap()
            endSnapped = true
          } else ed.clearPointSnap()
        }
        if (st.start && !e.alt && !endSnapped) {
          const snap = ed.alignMove(st.start, d)
          d = e.shift ? { x: d.x && snap.d.x, y: d.y && snap.d.y } : snap.d
          ed.setGuides(snap.guides)
        }
        if (st.proxy) {
          st.d = d
          const b = st.start!
          ed.setLiveTransform({ shapes: st.initial, ids: new Set(st.initial.map((s) => s.id)), m: [1, 0, 0, 1, d.x, d.y], frame: { box: { ...b, x: b.x + d.x, y: b.y + d.y }, rotation: 0 } })
        } else ed.store.put(st.initial.map((s) => translateShape(s, d.x, d.y)))
        return
      }
      case 'lassoing': {
        if (!st.moved && !exceedsDrag(e, st.originScreen)) return
        st.moved = true
        // Keep samples ~2 screen px apart: smooth loop, cheap containment tests.
        const minGap = 2 / ed.camera.z
        for (const p of e.samples) if (dist(p, st.loop[st.loop.length - 1]) >= minGap) st.loop.push(p)
        ed.setLasso([...st.loop])
        // Live preview: what the loop would select if released now (closing it back to the start).
        const hits = ed.getShapesInLasso(st.loop).map((s) => s.id)
        ed.select(st.base.length ? [...new Set([...st.base, ...hits])] : hits)
        return
      }
      case 'resizing':
        this.resize(st, e)
        return
      case 'rotating': {
        let angle = Math.atan2(e.page.y - st.centre.y, e.page.x - st.centre.x) - st.startAngle
        // The resulting orientation snaps to 15° steps when close (always with Shift).
        const step = Math.PI / 12
        const result = st.baseRotation + angle
        const snapped = Math.round(result / step) * step
        if (e.shift || Math.abs(result - snapped) < (3 * Math.PI) / 180) angle = snapped - st.baseRotation
        const c = st.centre
        if (st.proxy) {
          st.angle = angle
          ed.setLiveTransform({
            shapes: st.initial,
            ids: new Set(st.initial.map((s) => s.id)),
            m: rotationAbout(c, angle),
            frame: { box: st.frame.box, rotation: st.baseRotation + angle },
          })
          return
        }
        ed.store.put(st.initial.map((s) => transformShape(s, { k: 1, angle, apply: rotator(c, angle) })))
        return
      }
      case 'rounding': {
        if (!st.moved && !exceedsDrag(e, st.originScreen)) return
        st.moved = true
        // Smooth and live; back near the corner it snaps to a sharp corner again.
        const raw = radiusFromHandle(st.handle, e.page, ed.camera.z)
        const r = raw > 1 / ed.camera.z ? raw : 0
        const s0 = st.initial
        if (ed.activeCorner) {
          // One corner on its own (the dragged one becomes the highlighted one).
          if (ed.activeCorner.index !== st.handle.index) ed.setActiveCorner({ id: s0.id, index: st.handle.index })
          ed.store.put([withCornerRadius(s0, st.handle.index, r)])
        } else {
          ed.store.put([{ ...s0, cornerRadius: r || undefined, cornerRadii: undefined }])
        }
        return
      }
      case 'dragging-end': {
        const s = st.initial
        const start = { x: s.x, y: s.y }
        const end = add(start, s.end)
        // The point dragged snaps onto what's drawn (a corner, another line's end, a crossing,
        // an outline) or the grid; Shift keeps 15° steps instead, Alt places it freely.
        const place = (q: Vec) => (e.alt ? (ed.clearPointSnap(), q) : (ed.snapPlacedPoint(q, { exclude: [s.id] })?.p ?? q))
        if (st.handle === 'mid') {
          // Drag the middle to curve it (through the snapped point); back near the straight
          // line it snaps straight again.
          const bend = bendThrough(start, end, place(e.page))
          const straight = Math.abs(bend) < 6 / ed.camera.z
          ed.store.put([{ ...s, bend: straight ? undefined : bend }])
        } else if (st.handle === 'end') {
          const p = e.shift ? snapAngle(start, e.page) : place(e.page)
          ed.store.put([{ ...s, end: sub(p, start) }])
        } else {
          const p = e.shift ? snapAngle(end, e.page) : place(e.page)
          ed.store.put([{ ...s, x: p.x, y: p.y, end: sub(end, p) }])
        }
        return
      }
    }
  }

  private resize(st: Extract<State, { kind: 'resizing' }>, e: PointerInfo) {
    const { frame, handle } = st
    const b = frame.box
    // Work in the box's own frame (turned with a turned shape), then turn back.
    const C = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
    const r = frame.rotation
    const unturn = (p: Vec) => (r ? rotatePoint(p, C, -r) : p)
    const turn = (p: Vec) => (r ? rotatePoint(p, C, r) : p)
    const d = sub(unturn(e.page), unturn(st.originPage))
    const west = handle.includes('w')
    const east = handle.includes('e')
    const north = handle.includes('n')
    const south = handle.includes('s')

    let sx = east ? (b.w + d.x) / (b.w || 1) : west ? (b.w - d.x) / (b.w || 1) : 1
    let sy = south ? (b.h + d.y) / (b.h || 1) : north ? (b.h - d.y) / (b.h || 1) : 1
    // Corners keep proportions with Shift, and always for text and media (which would look distorted).
    const corner = (east || west) && (north || south)
    if (corner && (e.shift || st.initial.some(isAspectLocked))) {
      const k = Math.max(Math.abs(sx), Math.abs(sy))
      sx = Math.sign(sx || 1) * k
      sy = Math.sign(sy || 1) * k
    }
    // Scale about the opposite edge/corner, which stays put.
    const ax = west ? b.x + b.w : b.x
    const ay = north ? b.y + b.h : b.y

    // Smart guides (straight boxes; Alt turns them off): the dragged edges snap to other
    // objects' edges and centres, or to their width / height.
    const ed = this.editor
    const snapped: ('x' | 'y')[] = []
    let target: { x?: number; y?: number } = {}
    // A single shape's corner dragged freely snaps onto what's drawn first (another shape's
    // corner, a line's end, a crossing, an outline): its outline's corner lands exactly there.
    let pointSnapped = false
    const single = st.initial.length === 1 ? st.initial[0] : null
    if (!r && !e.alt && corner && single && !(e.shift || isAspectLocked(single))) {
      const inset = single.type === 'geo' || single.type === 'line' || single.type === 'arrow' ? getStrokeWidth(single) / 2 : 0
      const dirX = west ? -1 : 1
      const dirY = north ? -1 : 1
      const at = { x: ax + dirX * b.w * sx - dirX * inset, y: ay + dirY * b.h * sy - dirY * inset }
      const hit = ed.snapPlacedPoint(at, { exclude: [single.id], grid: false })
      if (hit) {
        target = { x: hit.p.x + dirX * inset, y: hit.p.y + dirY * inset }
        sx = ((target.x! - ax) * dirX) / (b.w || 1)
        sy = ((target.y! - ay) * dirY) / (b.h || 1)
        snapped.push('x', 'y')
        pointSnapped = true
      }
    } else ed.clearPointSnap()
    if (!r && !e.alt && !pointSnapped) {
      const locked = corner && (e.shift || st.initial.some(isAspectLocked))
      const edgeX = east || west ? ax + (west ? -1 : 1) * b.w * sx : null
      const edgeY = north || south ? ay + (north ? -1 : 1) * b.h * sy : null
      const toX = edgeX === null ? null : ed.snapResizeEdge('x', edgeX, ax)
      const toY = edgeY === null ? null : ed.snapResizeEdge('y', edgeY, ay)
      target = { ...(toX !== null ? { x: toX } : {}), ...(toY !== null ? { y: toY } : {}) }
      const kx = toX === null ? null : ((toX - ax) * (west ? -1 : 1)) / (b.w || 1)
      const ky = toY === null ? null : ((toY - ay) * (north ? -1 : 1)) / (b.h || 1)
      if (locked) {
        // One scale for both: whichever axis is closer to a snap decides it.
        const dx = toX === null ? Infinity : Math.abs(toX - edgeX!)
        const dy = toY === null ? Infinity : Math.abs(toY - edgeY!)
        if (kx !== null && dx <= dy) {
          sy = (sy / sx) * kx
          sx = kx
          snapped.push('x')
        } else if (ky !== null) {
          sx = (sx / sy) * ky
          sy = ky
          snapped.push('y')
        }
      } else {
        if (kx !== null) {
          sx = kx
          snapped.push('x')
        }
        if (ky !== null) {
          sy = ky
          snapped.push('y')
        }
      }
    }
    sx = nonZero(sx)
    sy = nonZero(sy)
    // A group resized as a whole scales like one picture, line thickness included.
    const group = st.initial.length > 1
    // A single shape keeps its outline width, so it scales about the outline's centre line,
    // half the width inside the box: the side that should stay put then stays exactly put.
    const only = st.initial.length === 1 ? st.initial[0] : null
    const half = only && (only.type === 'geo' || only.type === 'line' || only.type === 'arrow') ? getStrokeWidth(only) / 2 : 0
    const cx = ax + (west ? -half : half)
    const cy = ay + (north ? -half : half)
    const apply = (kx: number, ky: number): Box => {
      if (st.proxy && st.bounds) {
        // As a picture: only the transform changes (r is 0 here).
        st.last = { kx, ky, cx, cy }
        const m: Affine = [kx, 0, 0, ky, cx - cx * kx, cy - cy * ky]
        const box = mapBox(m, st.bounds)
        ed.setLiveTransform({ shapes: st.initial, ids: new Set(st.initial.map((s) => s.id)), m, frame: { box, rotation: 0 } })
        return box
      }
      const m = (p: Vec): Vec => {
        const q = unturn(p)
        return turn({ x: cx + (q.x - cx) * kx, y: cy + (q.y - cy) * ky })
      }
      ed.store.put(st.initial.map((s) => resizeShape(s, m, kx, ky, group)))
      return ed.getSelectionBounds()!
    }
    let got = apply(sx, sy)
    if (snapped.length) {
      // Outlines keep their width when one shape is resized, so the edge isn't exactly where
      // the scale puts the box: correct it (the edge moves linearly with the scale).
      const edgeOf = (bx: Box, axis: 'x' | 'y') =>
        axis === 'x' ? (west ? bx.x : bx.x + bx.w) : north ? bx.y : bx.y + bx.h
      let kx = sx
      let ky = sy
      for (const axis of snapped) {
        const want = axis === 'x' ? target.x : target.y
        if (want === undefined) continue
        const k = axis === 'x' ? sx : sy
        if (Math.abs(k - 1) < 1e-6) continue
        const slope = (edgeOf(got, axis) - edgeOf(b, axis)) / (k - 1)
        if (!slope) continue
        const fixed = nonZero(1 + (want - edgeOf(b, axis)) / slope)
        if (axis === 'x') kx = fixed
        else ky = fixed
      }
      // Proportions kept: both axes follow the one that snapped.
      if (corner && (e.shift || st.initial.some(isAspectLocked))) {
        if (snapped[0] === 'x') ky = (sy / sx) * kx
        else kx = (sx / sy) * ky
      }
      got = apply(kx, ky)
    }
    ed.setGuides(snapped.length ? ed.resizeGuides(got, snapped) : [])
  }

  onPointerUp(e: PointerInfo) {
    const ed = this.editor
    if (this.pending) this.flushMove()
    const st = this.state
    this.state = { kind: 'idle' }
    ed.setGuides([])
    // A tap on a checklist box ticks it (and leaves the selection alone).
    if ((st.kind === 'pointing-unselected' || st.kind === 'pointing') && !e.shift) {
      const task = ed.taskAt(st.originPage, e.pointerType)
      if (task) {
        ed.toggleTask(task.id, task.para)
        return
      }
    }
    switch (st.kind) {
      case 'pointing-unselected': {
        // Several objects stacked here: let the user choose rather than guess.
        const stacked = st.additive ? [] : ed.shapesAt(st.originPage, e.pointerType)
        if (stacked.length >= 2) {
          ed.openOverlapPicker(stacked.map((s) => s.id), st.originScreen)
          return
        }
        ed.select(st.additive ? [...ed.selectedIds, st.hitId] : [st.hitId])
        return
      }
      case 'pointing':
        // A click without a drag refines the selection.
        if (st.hitId === null) ed.selectNone()
        else if (e.shift && st.wasSelected) {
          // Shift-tapping a selected object deselects it (with its whole group).
          const g = ed.store.get(st.hitId)?.groupId
          ed.select([...ed.selectedIds].filter((id) => id !== st.hitId && (!g || ed.store.get(id)?.groupId !== g)))
        }
        else if (!e.shift && st.wasSelected) ed.select([st.hitId])
        return
      case 'rounding':
        if (!st.moved) {
          // A tap on a dot: highlight that corner to round it alone; tap it again for all corners.
          ed.store.cancel()
          ed.setActiveCorner(st.handle.active ? null : { id: st.initial.id, index: st.handle.index })
        } else {
          ed.store.commit()
        }
        return
      case 'translating':
      case 'resizing':
      case 'rotating':
        // A picture: the shapes take their final place now, once (one undo step as before).
        if (st.proxy) this.bake(st)
        ed.store.commit()
        return
      case 'dragging-end':
        ed.store.commit()
        return
      case 'lassoing':
        ed.setLasso(null)
        // A tap on empty canvas (no drag): deselect.
        if (!st.moved && !e.shift) ed.selectNone()
        return
    }
  }

  /** Apply a picture-mode gesture's final transform to the shapes themselves. */
  private bake(st: Extract<State, { kind: 'translating' | 'resizing' | 'rotating' }>) {
    const ed = this.editor
    ed.setLiveTransform(null)
    if (st.kind === 'translating') {
      if (st.d.x || st.d.y) ed.store.put(st.initial.map((s) => translateShape(s, st.d.x, st.d.y)))
    } else if (st.kind === 'resizing') {
      const l = st.last
      if (!l) return
      const m = (p: Vec): Vec => ({ x: l.cx + (p.x - l.cx) * l.kx, y: l.cy + (p.y - l.cy) * l.ky })
      ed.store.put(st.initial.map((s) => resizeShape(s, m, l.kx, l.ky, st.initial.length > 1)))
    } else if (st.angle) {
      ed.store.put(st.initial.map((s) => transformShape(s, { k: 1, angle: st.angle, apply: rotator(st.centre, st.angle) })))
    }
  }

  onCancel() {
    this.dropMove()
    this.editor.setLiveTransform(null)
    const st = this.state
    this.state = { kind: 'idle' }
    this.editor.setGuides([])
    this.editor.clearPointSnap()
    if (st.kind === 'translating' || st.kind === 'resizing' || st.kind === 'rotating' || st.kind === 'dragging-end' || st.kind === 'rounding') {
      this.editor.store.cancel()
    }
    if (st.kind === 'lassoing') {
      this.editor.setLasso(null)
      // Interrupted (it became a pan / zoom with two fingers…): the selection as it was.
      if (st.moved) this.editor.select(st.prior)
    }
  }

  onHover(e: PointerInfo) {
    const ed = this.editor
    const ui = getSelectionUi(ed)
    const handle = ui && hitSelectionHandle(ui, e.screen, handleRadius(e.pointerType))
    if (handle) {
      ed.setHovered(null)
      ed.setCursor(HANDLE_CURSORS[handle])
      return
    }
    const hit = ed.pickShape(e.page, e.pointerType)
    ed.setHovered(hit?.id ?? null)
    ed.setCursor(hit ? 'move' : this.cursor)
  }

  /**
   * Double tap: edit text and notes, interact with embeds and video. A one-finger double tap
   * on empty canvas is the Redo gesture (a two-finger single tap = Undo, see input.ts).
   */
  onDoubleTap(e: PointerInfo) {
    const ed = this.editor
    const hit = ed.pickShape(e.page, e.pointerType)
    if (hit && ed.canEdit(hit)) ed.startEditing(hit.id)
    else if (!hit && e.pointerType === 'touch') ed.redo()
  }
}
