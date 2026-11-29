import type { Editor } from './editor'
import { curveMidpoint } from './curves'
import { getLocalBox, getStrokeWidth, rotatePoint } from './geometry'
import { add, dist, expandBox, type Box, type Vec } from './math'
import { cornerRadiusAt, getGeoOutline, ROUNDABLE } from './paths'
import { isRotatable, type GeoShape, type ShapeId } from './types'

export type BoxHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'
/** Line/arrow handles: its two ends, and `mid`, dragged to bend it. */
export type LineHandle = 'start' | 'end' | 'mid'

/**
 * What the selection looks like on screen, in screen coordinates. Shared by the renderer
 * (to draw it) and the select tool (to hit-test handles), so they can never disagree.
 */
/**
 * Corner-rounding handle: a dot just inside one convex corner of a selected rectangle/polygon,
 * at the centre of that corner's rounding circle. Dragging it along the corner's bisector sets
 * the corner radius: of every corner, or, once a dot has been tapped (highlighted), of that
 * corner alone.
 */
export interface RadiusHandle {
  /** The corner's index in the shape's unrounded outline (see `GeoShape.cornerRadii`). */
  index: number
  /** This corner is the highlighted one: dragging rounds it alone. */
  active: boolean
  /** Screen position. */
  p: Vec
  /** The corner (page space) and the inward unit bisector of its angle. */
  vertex: Vec
  bisector: Vec
  /** sin and tan of half the corner's angle. */
  sinHalf: number
  tanHalf: number
  /** Largest cut-back along either side (half the shorter side): caps the radius here. */
  maxCut: number
}

/**
 * Distance (screen px) of a radius handle from its corner when the corner is sharp: none, the
 * dot sits right on the corner (and moves in along the corner's bisector as it rounds).
 */
export const RADIUS_HANDLE_INSET = 0

/**
 * Resize handles sit this far (screen px) outside the selection box, so pressing on the object
 * itself, even a small one, always moves it; only a press outside the box resizes.
 */
export const HANDLE_OUTSET = 12
/**
 * Radius handles show only on shapes at least this big on screen: on smaller ones they would
 * cover the inside, and a finger pressing there must move the shape.
 */
const RADIUS_HANDLE_MIN = 110
/** Radius dots are small: they're grabbed within this share of the usual handle radius. */
const RADIUS_GRAB = 0.65

/**
 * The selection box's own frame: page-space box (unrotated) and its turn about its centre.
 * A single turned shape gets a box turned with it (handles too); otherwise it's axis-aligned.
 */
export interface SelectionFrame {
  box: Box
  rotation: number
}

/**
 * Distance (screen px) of the rotation handle from the box's right edge. It sits on the right,
 * where the object menu (above or below the selection) never covers it.
 */
export const ROTATE_HANDLE_OFFSET = 44

export type SelectionUi =
  | {
      kind: 'box'
      /** Screen-space box before rotation (its centre is the rotation centre). */
      box: Box
      frame: SelectionFrame
      /** The box's four corners on screen (turned with the frame). */
      corners: Vec[]
      handles: { id: BoxHandle; p: Vec }[]
      /** Rotation handle (screen), and the middle of the right edge it hangs from. */
      rotate: { p: Vec; anchor: Vec } | null
      radius: RadiusHandle[]
    }
  | { kind: 'line'; shapeId: ShapeId; handles: { id: LineHandle; p: Vec }[] }

/** Edge handles appear only when the box is at least this big on screen. */
const EDGE_HANDLE_MIN = 48

export function getSelectionUi(editor: Editor): SelectionUi | null {
  // Shown with any tool: fingers select while the pen keeps its tool (see input.ts).
  if (editor.editingId) return null
  const shapes = editor.getSelectedShapes()
  if (shapes.length === 0) return null

  const only = shapes[0]
  if (shapes.length === 1 && (only.type === 'line' || only.type === 'arrow')) {
    const start = { x: only.x, y: only.y }
    return {
      kind: 'line',
      shapeId: only.id,
      handles: [
        { id: 'start', p: editor.pageToScreen(start) },
        { id: 'end', p: editor.pageToScreen(add(start, only.end)) },
        { id: 'mid', p: editor.pageToScreen(curveMidpoint(only)) },
      ],
    }
  }

  // A single turned shape: the box turns with it.
  let frame: SelectionFrame
  // Moving as a picture (a big selection): the box follows the live transform.
  const live = editor.liveTransform
  if (live) frame = live.frame
  else if (shapes.length === 1 && isRotatable(only) && only.rotation) {
    const local = getLocalBox(only)
    frame = { box: only.type === 'geo' ? expandBox(local, getStrokeWidth(only) / 2) : local, rotation: only.rotation }
  } else {
    frame = { box: editor.getSelectionBounds()!, rotation: 0 }
  }
  const b = frame.box
  const z = editor.camera.z
  const centre = editor.pageToScreen({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
  const box = { x: centre.x - (b.w * z) / 2, y: centre.y - (b.h * z) / 2, w: b.w * z, h: b.h * z }
  const { x, y, w, h } = box
  // Turned with the shape, and with the view.
  const turn = (p: Vec) => rotatePoint(p, centre, frame.rotation + editor.rotation)
  const o = HANDLE_OUTSET
  const handles: { id: BoxHandle; p: Vec }[] = [
    { id: 'nw', p: { x: x - o, y: y - o } },
    { id: 'ne', p: { x: x + w + o, y: y - o } },
    { id: 'se', p: { x: x + w + o, y: y + h + o } },
    { id: 'sw', p: { x: x - o, y: y + h + o } },
  ]
  // Free-form text has only corners: dragging one scales the text (side handles would give it
  // a fixed wrap width instead, which free text doesn't have).
  if (!shapes.every((s) => s.type === 'text' && s.autoWidth)) {
    if (w >= EDGE_HANDLE_MIN) handles.push({ id: 'n', p: { x: x + w / 2, y: y - o } }, { id: 's', p: { x: x + w / 2, y: y + h + o } })
    if (h >= EDGE_HANDLE_MIN) handles.push({ id: 'e', p: { x: x + w + o, y: y + h / 2 } }, { id: 'w', p: { x: x - o, y: y + h / 2 } })
  }
  const radius =
    shapes.length === 1 && only.type === 'geo' && ROUNDABLE.has(only.geo) && Math.min(w, h) >= RADIUS_HANDLE_MIN
      ? radiusHandles(editor, only)
      : []
  const side = { x: x + w, y: y + h / 2 }
  return {
    kind: 'box',
    box,
    frame,
    corners: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }].map(turn),
    handles: handles.map((hd) => ({ ...hd, p: turn(hd.p) })),
    rotate: { p: turn({ x: side.x + ROTATE_HANDLE_OFFSET, y: side.y }), anchor: turn(side) },
    radius,
  }
}

/** Rounding handles for the convex corners of a straight-sided shape. */
function radiusHandles(editor: Editor, s: GeoShape): RadiusHandle[] {
  const c = { x: s.x + s.w / 2, y: s.y + s.h / 2 }
  const poly = getGeoOutline(s.geo, s.w, s.h, 0, s.starPoints).outline.map((q) =>
    rotatePoint({ x: s.x + (s.flipX ? s.w - q.x : q.x), y: s.y + (s.flipY ? s.h - q.y : q.y) }, c, s.rotation ?? 0),
  )
  const n = poly.length
  let area = 0
  for (let i = 0; i < n; i++) area += poly[i].x * poly[(i + 1) % n].y - poly[(i + 1) % n].x * poly[i].y
  const inset = RADIUS_HANDLE_INSET / editor.camera.z
  const out: RadiusHandle[] = []
  for (let i = 0; i < n; i++) {
    const v = poly[i]
    const a = poly[(i + n - 1) % n]
    const b = poly[(i + 1) % n]
    // Convex corners only (same turn as the polygon's orientation).
    const cross = (v.x - a.x) * (b.y - v.y) - (v.y - a.y) * (b.x - v.x)
    if (cross * area <= 0) continue
    const la = dist(a, v)
    const lb = dist(b, v)
    const u = { x: (a.x - v.x) / la, y: (a.y - v.y) / la }
    const w = { x: (b.x - v.x) / lb, y: (b.y - v.y) / lb }
    const half = Math.acos(Math.max(-1, Math.min(1, u.x * w.x + u.y * w.y))) / 2
    if (half < 0.05 || half > Math.PI / 2 - 0.05) continue
    const bl = Math.hypot(u.x + w.x, u.y + w.y)
    const bisector = { x: (u.x + w.x) / bl, y: (u.y + w.y) / bl }
    const sinHalf = Math.sin(half)
    const tanHalf = Math.tan(half)
    const maxCut = Math.min(la, lb) / 2
    const r = Math.min(cornerRadiusAt(s, i), maxCut * tanHalf)
    const d = inset + r / sinHalf
    const p = editor.pageToScreen({ x: v.x + bisector.x * d, y: v.y + bisector.y * d })
    const active = editor.activeCorner?.id === s.id && editor.activeCorner.index === i
    out.push({ index: i, active, p, vertex: v, bisector, sinHalf, tanHalf, maxCut })
  }
  return out
}

/** The rounding handle within `radius` screen px of `p` (closest), as an index into `ui.radius`. */
export function hitRadiusHandle(ui: SelectionUi, p: Vec, radius: number): number | null {
  if (ui.kind !== 'box') return null
  let best: number | null = null
  let bestDist = radius
  ui.radius.forEach((h, i) => {
    const d = dist(h.p, p)
    if (d <= radius * RADIUS_GRAB && d <= bestDist) {
      best = i
      bestDist = d
    }
  })
  return best
}

/** The corner radius for a rounding handle dragged to page point `page`. */
export function radiusFromHandle(h: RadiusHandle, page: Vec, zoom: number): number {
  const along = (page.x - h.vertex.x) * h.bisector.x + (page.y - h.vertex.y) * h.bisector.y
  const r = Math.max(0, along - RADIUS_HANDLE_INSET / zoom) * h.sinHalf
  return Math.min(r, h.maxCut * h.tanHalf)
}

/**
 * The closest handle within `radius` screen pixels of `p`, if any ('radius' = a corner-rounding
 * dot; see `hitRadiusHandle` for which one).
 */
export function hitSelectionHandle(ui: SelectionUi, p: Vec, radius: number): BoxHandle | LineHandle | 'radius' | 'rotate' | null {
  let best: BoxHandle | LineHandle | 'radius' | 'rotate' | null = null
  let bestDist = radius
  if (ui.kind === 'box' && insideCorners(ui.corners, p)) {
    // On the object itself: it moves (or, right at a corner, rounds it), never resizes.
    for (const h of ui.radius) {
      const d = dist(h.p, p)
      if (d <= radius * RADIUS_GRAB && d <= bestDist) {
        best = 'radius'
        bestDist = d
      }
    }
    return best
  }
  // Outside the box: the resize handles and the rotation handle.
  if (ui.kind === 'box' && ui.rotate && dist(ui.rotate.p, p) <= bestDist) {
    best = 'rotate'
    bestDist = dist(ui.rotate.p, p)
  }
  for (const h of ui.handles) {
    const d = dist(h.p, p)
    if (d <= bestDist) {
      best = h.id
      bestDist = d
    }
  }
  return best
}

/** Is `p` inside the (possibly turned) box with these four corners? */
function insideCorners(c: readonly Vec[], p: Vec): boolean {
  let sign = 0
  for (let i = 0; i < 4; i++) {
    const a = c[i]
    const b = c[(i + 1) % 4]
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
    if (cross === 0) continue
    if (sign === 0) sign = Math.sign(cross)
    else if (Math.sign(cross) !== sign) return false
  }
  return true
}

export const HANDLE_CURSORS: Record<BoxHandle | LineHandle | 'radius' | 'rotate', string> = {
  radius: 'pointer',
  rotate: 'grab',
  nw: 'nwse-resize',
  se: 'nwse-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  start: 'crosshair',
  end: 'crosshair',
  mid: 'move',
}
