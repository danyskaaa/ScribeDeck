import { bendThrough, sampleLinear } from './curves'
import { dist, distToSegment, type Box, type Vec } from './math'
import { getGeoOutline, starPolygon } from './paths'
import type { GeoKind } from './types'

/*
 * Shape recognition for "hold to straighten": a freehand stroke becomes a clean line, arrow
 * (straight or curved) or closed shape when the pen pauses at its end.
 *
 * Closed shapes are recognised by fitting: every candidate shape (ellipse, rectangle, triangle,
 * diamond, pentagon, hexagon, octagon, star, heart) is laid over the stroke at its best
 * rotation, using the exact outline the canvas will draw, and the closest fit wins if it is
 * close enough. Fitting the whole outline (rather than counting corners) is what makes it
 * tolerant of hand tremor, rounded corners, overshoot at the closing point, or a shape started
 * in the middle of a side.
 */

export type ClosedKind = Extract<GeoKind, 'ellipse' | 'rectangle' | 'triangle' | 'diamond' | 'pentagon' | 'hexagon' | 'octagon' | 'star' | 'heart'>

export type Recognized =
  /** `bend` as on LinearShape (absent = straight). */
  | { kind: 'line' | 'arrow'; start: Vec; end: Vec; bend?: number }
  /** `box` is the unrotated box; `rotation` (radians, clockwise about its centre) if turned. */
  | { kind: ClosedKind; box: Box; rotation?: number; starPoints?: number }

const pathLength = (pts: readonly Vec[]) => {
  let len = 0
  for (let i = 1; i < pts.length; i++) len += dist(pts[i - 1], pts[i])
  return len
}

const maxDeviation = (pts: readonly Vec[], a: Vec, b: Vec) => {
  let m = 0
  for (const p of pts) m = Math.max(m, distToSegment(p, a, b))
  return m
}

/** Ramer–Douglas–Peucker simplification. */
export function simplify(pts: readonly Vec[], eps: number): Vec[] {
  if (pts.length < 3) return [...pts]
  const a = pts[0]
  const b = pts[pts.length - 1]
  let idx = 0
  let max = 0
  for (let i = 1; i < pts.length - 1; i++) {
    const d = distToSegment(pts[i], a, b)
    if (d > max) {
      max = d
      idx = i
    }
  }
  if (max <= eps) return [a, b]
  const left = simplify(pts.slice(0, idx + 1), eps)
  return [...left.slice(0, -1), ...simplify(pts.slice(idx), eps)]
}

const boundsOf = (pts: readonly Vec[]): Box => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const p of pts) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y)
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

/** The sample at fraction `f` (0–1) of the path's length. */
function pointAtLength(pts: readonly Vec[], f: number): Vec {
  const target = pathLength(pts) * f
  let acc = 0
  for (let i = 1; i < pts.length; i++) {
    const d = dist(pts[i - 1], pts[i])
    if (acc + d >= target) {
      const t = d ? (target - acc) / d : 0
      return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t }
    }
    acc += d
  }
  return pts[pts.length - 1]
}

/** `n` points evenly spaced along the path (closed: around the loop back to the start). */
function resample(pts: readonly Vec[], n: number, closed: boolean): Vec[] {
  const path = closed ? [...pts, pts[0]] : pts
  const total = pathLength(path)
  if (total === 0) return Array.from({ length: n }, () => pts[0])
  const step = total / (closed ? n : n - 1)
  const out: Vec[] = [path[0]]
  let acc = 0
  let i = 1
  let prev = path[0]
  while (out.length < n && i < path.length) {
    const d = dist(prev, path[i])
    if (acc + d >= step) {
      const t = (step - acc) / d
      prev = { x: prev.x + (path[i].x - prev.x) * t, y: prev.y + (path[i].y - prev.y) * t }
      out.push(prev)
      acc = 0
    } else {
      acc += d
      prev = path[i]
      i++
    }
  }
  while (out.length < n) out.push(path[path.length - 1])
  return out
}

/**
 * Fit one smooth arc (the curve a bent line/arrow draws) from a to b through the stroke.
 * Returns its bend (0 = straight), or null if the stroke wanders too far from any such arc
 * (an S-curve, a scribble).
 */
function fitArc(pts: readonly Vec[], a: Vec, b: Vec, tolerance: number): number | null {
  const bend = bendThrough(a, b, pointAtLength(pts, 0.5))
  const curve = sampleLinear({ id: '', type: 'line', x: a.x, y: a.y, end: { x: b.x - a.x, y: b.y - a.y }, bend, style: null! }, 24)
  for (const p of pts) {
    let d = Infinity
    for (let i = 1; i < curve.length; i++) d = Math.min(d, distToSegment(p, curve[i - 1], curve[i]))
    if (d > tolerance) return null
  }
  return Math.abs(bend) < tolerance ? 0 : bend
}

/** Interior angle at b (degrees). */
function angleAt(a: Vec, b: Vec, c: Vec) {
  const v1 = { x: a.x - b.x, y: a.y - b.y }
  const v2 = { x: c.x - b.x, y: c.y - b.y }
  const cos = (v1.x * v2.x + v1.y * v2.y) / ((Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y)) || 1)
  return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI
}

/**
 * Drop the samples piled up where the pen rested (hand tremor during the hold, or a dot at
 * the start): within `r` of the stroke's first/last point. They would add a tiny scribble.
 */
function trimRest(pts: readonly Vec[], r: number): Vec[] {
  let end = pts.length - 1
  while (end > 1 && dist(pts[end - 1], pts[pts.length - 1]) < r) end--
  let start = 0
  while (start < end - 1 && dist(pts[start + 1], pts[0]) < r) start++
  const out = pts.slice(start, end)
  out.push(pts[pts.length - 1])
  if (start > 0) out[0] = pts[0]
  return out
}

/**
 * @param pts page-space samples of the stroke
 * @param zoom camera zoom, so "too small to recognise" is judged on screen
 */
export function recognizeStroke(input: readonly Vec[], zoom: number): Recognized | null {
  if (input.length < 3) return null
  const px = 1 / zoom
  const pts = trimRest(input, 4 * px)
  if (pts.length < 3) return null
  const len = pathLength(pts)
  // Only a dot or a tiny tick is too small; small shapes are recognised like big ones.
  if (len * zoom < MIN_STROKE_PX) return null
  const start = pts[0]
  const end = pts[pts.length - 1]
  const chord = dist(start, end)

  // Straight line: every sample stays close to the start→end chord.
  if (chord > len * 0.8 && maxDeviation(pts, start, end) < Math.max(chord * 0.07, 6 * px)) {
    return { kind: 'line', start, end }
  }

  const arrow = recognizeArrow(pts, px) ?? recognizeHeadedShaft(pts, px)
  if (arrow) return arrow

  // Open curve: one smooth arc from start to end becomes a curved line.
  if (chord > len * 0.45) {
    const bend = fitArc(pts, start, end, Math.max(chord * 0.08, 6 * px))
    if (bend !== null) return bend ? { kind: 'line', start, end, bend } : { kind: 'line', start, end }
  }

  return recognizeClosed(pts, zoom)
}

/**
 * Arrow drawn in one stroke: a shaft (straight or one smooth arc) to the point farthest from
 * the start, then one or two barbs that turn back near the tip. Barbs may be long relative to
 * the shaft (short arrows), and needn't be neat.
 */
function recognizeArrow(pts: readonly Vec[], px: number): Recognized | null {
  const start = pts[0]
  let far = 0
  for (const p of pts) far = Math.max(far, dist(start, p))
  // The tip is where the shaft first gets (about) that far: going back to the tip between two
  // barbs, or wobbling there, mustn't make the first barb part of the shaft.
  let tipIdx = pts.findIndex((p) => dist(start, p) >= far - Math.max(far * 0.03, 3 * px))
  while (tipIdx < pts.length - 1 && dist(start, pts[tipIdx + 1]) > dist(start, pts[tipIdx])) tipIdx++
  const tip = pts[tipIdx]
  const shaft = pts.slice(0, tipIdx + 1)
  const tail = pts.slice(tipIdx)
  if (tipIdx < 2 || tail.length < 3) return null
  const shaftLen = dist(start, tip)
  // Direction the shaft arrives at the tip (curved shafts too): from a point near its end.
  const before = pointAtLength(shaft, 0.8)
  const inLen = dist(before, tip) || 1
  const dir = { x: (tip.x - before.x) / inLen, y: (tip.y - before.y) / inLen }
  const tailLen = pathLength(tail)
  const bend = fitArc(shaft, start, tip, Math.max(shaftLen * 0.1, 6 * px))
  if (bend === null) return null
  const reach = Math.max(...tail.map((q) => dist(q, tip)))
  const nearTip = reach < shaftLen * 0.8
  // Barbs go backwards from the tip (a little sideways wobble is fine).
  const pointsBack = tail.slice(1).every((q) => (q.x - tip.x) * dir.x + (q.y - tip.y) * dir.y <= 0.35 * dist(q, tip) + 2 * px)
  const bigEnough = reach > Math.max(shaftLen * 0.05, 5 * px)
  if (nearTip && pointsBack && bigEnough && tailLen < shaftLen * 2.4) {
    return bend ? { kind: 'arrow', start, end: tip, bend } : { kind: 'arrow', start, end: tip }
  }
  return null
}

/**
 * Arrow as a straight shaft followed by any kind of head that stays around the shaft's end:
 * open barbs, a scribbled or a closed (triangle) head. This is what tells an arrow from a
 * triangle: a triangle's later sides go all the way back to where it started, an arrow's head
 * never strays far from the tip.
 */
function recognizeHeadedShaft(pts: readonly Vec[], px: number): Recognized | null {
  const box = boundsOf(pts)
  const diag = Math.hypot(box.w, box.h)
  const verts = simplify(pts, Math.max(diag * 0.06, 4 * px))
  if (verts.length < 3) return null
  const start = pts[0]
  const elbow = verts[1]
  const shaft = dist(start, elbow)
  if (shaft < diag * 0.55) return null
  const head = pts.slice(pts.indexOf(elbow))
  if (!head.every((q) => dist(q, elbow) < shaft * 0.5)) return null
  if (pathLength(head) < shaft * 0.12) return null
  const dir = { x: (elbow.x - start.x) / shaft, y: (elbow.y - start.y) / shaft }
  // The head spreads to the side of the shaft (not just a wobble along it).
  const lateral = Math.max(...head.map((q) => Math.abs((q.x - elbow.x) * dir.y - (q.y - elbow.y) * dir.x)))
  if (lateral < Math.max(shaft * 0.06, 4 * px)) return null
  // The tip: as far along the shaft as the head reaches.
  const reach = Math.max(...head.map((q) => (q.x - start.x) * dir.x + (q.y - start.y) * dir.y))
  return { kind: 'arrow', start, end: { x: start.x + dir.x * reach, y: start.y + dir.y * reach } }
}

/**
 * Is this closed stroke a hand-drawn box (straight-ish sides, four real corners), rather than a
 * round loop such as a handwritten "o" or "d"? Corners are found with a fine tolerance, so a
 * round loop breaks into many gentle bends and fails, while a wobbly box keeps four corners.
 */
export function looksLikeBox(input: readonly Vec[], px: number): boolean {
  // Ignore the jitter where the pen rested at the end (or start).
  const pts = trimRest(input, 4 * px)
  if (pts.length < 5) return false
  const b = boundsOf(pts)
  const side = Math.max(b.w, b.h)
  let c = simplify(pts, Math.max(side * 0.07, 1.5 * px))
  if (c.length > 2 && dist(c[0], c[c.length - 1]) < side * 0.3) c = c.slice(0, -1)
  // Drop bends that aren't corners (a wobble in a side).
  for (let changed = true; changed && c.length > 3; ) {
    changed = false
    for (let i = 0; i < c.length; i++) {
      if (angleAt(c[(i + c.length - 1) % c.length], c[i], c[(i + 1) % c.length]) > 150) {
        c.splice(i, 1)
        changed = true
        break
      }
    }
  }
  if (c.length < 4 || c.length > 5) return false
  const square = c.filter((p, i) => {
    const a = angleAt(c[(i + c.length - 1) % c.length], p, c[(i + 1) % c.length])
    return a > 50 && a < 130
  })
  return square.length >= 3
}

/**
 * A "V" (an arrowhead drawn on its own): two roughly straight arms meeting at a sharp apex.
 * Returns the apex and the direction the V opens toward (unit vector).
 */
export function recognizeChevron(input: readonly Vec[], zoom: number): { apex: Vec; opens: Vec; size: number } | null {
  const px = 1 / zoom
  const pts = trimRest(input, 4 * px)
  if (pts.length < 3) return null
  const len = pathLength(pts)
  if (len * zoom < 14) return null
  const corners = simplify(pts, Math.max(len * 0.07, 3 * px))
  if (corners.length !== 3) return null
  const [a, apex, b] = corners
  const la = dist(a, apex)
  const lb = dist(b, apex)
  if (Math.min(la, lb) < Math.max(la, lb) * 0.3) return null
  const angle = angleAt(a, apex, b)
  if (angle < 15 || angle > 125) return null
  const m = { x: (a.x + b.x) / 2 - apex.x, y: (a.y + b.y) / 2 - apex.y }
  const ml = Math.hypot(m.x, m.y) || 1
  return { apex, opens: { x: m.x / ml, y: m.y / ml }, size: Math.max(la, lb) }
}

// ---------- closed shapes ----------

const LOOP_SAMPLES = 56
/**
 * Closed shapes smaller than this on screen (their larger side) aren't recognised. Small: a
 * shape snaps only when the pen is held still at the end, which writing doesn't do, and an
 * "o" among handwriting is still left alone (see the letter check in the pen tool).
 */
const MIN_CLOSED_PX = 10
/** Thinner than this (px), a closed loop is a squiggle, not a shape. */
const MIN_CLOSED_THIN_PX = 4
/** Strokes shorter than this on screen (px) are dots and ticks. */
const MIN_STROKE_PX = 12
const OUTLINE_SAMPLES = 112

/** Kinds, with their rotational symmetry (search range) and how readily they're picked. */
const CLOSED: { kind: ClosedKind; period: number; bias: number; regular?: number }[] = [
  // `regular`: width/height of the perfectly regular shape (proportions snap to it when close).
  { kind: 'ellipse', period: Math.PI, bias: 1, regular: 1 },
  { kind: 'rectangle', period: Math.PI / 2, bias: 1.05, regular: 1 },
  { kind: 'diamond', period: 0, bias: 1.05 },
  { kind: 'triangle', period: Math.PI * 2, bias: 1.05, regular: 2 / Math.sqrt(3) },
  { kind: 'pentagon', period: (Math.PI * 2) / 5, bias: 1.12, regular: 1.0515 },
  { kind: 'hexagon', period: Math.PI / 3, bias: 1.15, regular: 1.1547 },
  { kind: 'octagon', period: Math.PI / 4, bias: 1.08, regular: 1 },
  { kind: 'star', period: (Math.PI * 2) / 5, bias: 1.05, regular: 1.0515 },
  { kind: 'heart', period: 0, bias: 1.05, regular: 1.1 },
]

/** How far (relative to the stroke's diagonal) the fit may be off on average and still snap. */
const CLOSED_MAX_SCORE = 0.045

const rot = (p: Vec, c: Vec, a: number): Vec => {
  if (!a) return p
  const cos = Math.cos(a)
  const sin = Math.sin(a)
  return { x: c.x + (p.x - c.x) * cos - (p.y - c.y) * sin, y: c.y + (p.x - c.x) * sin + (p.y - c.y) * cos }
}

/** Mean distance from each point of `a` to the nearest point of `b`. */
function meanNearest(a: readonly Vec[], b: readonly Vec[]) {
  let sum = 0
  for (const p of a) {
    let best = Infinity
    for (const q of b) {
      const dx = p.x - q.x
      const dy = p.y - q.y
      const d = dx * dx + dy * dy
      if (d < best) best = d
    }
    sum += Math.sqrt(best)
  }
  return sum / a.length
}

interface Fit {
  kind: ClosedKind
  box: Box
  rotation: number
  score: number
}

/** The shape `kind`, turned by `angle` about the stroke's centre `g`, fitted to the stroke's extent. */
function fitAt(kind: ClosedKind, loop: readonly Vec[], g: Vec, angle: number, diag: number, aspect?: number): Fit {
  const un = angle ? loop.map((p) => rot(p, g, -angle)) : loop
  const b = boundsOf(un)
  let w = Math.max(b.w, 1)
  let h = Math.max(b.h, 1)
  // Close to regular proportions (a square, a circle, an equilateral triangle…): make it exact.
  if (aspect && Math.abs(w / h / aspect - 1) < 0.16) {
    const area = Math.sqrt(w * h)
    w = area * Math.sqrt(aspect)
    h = area / Math.sqrt(aspect)
  }
  const cu = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
  const outline = resample(getGeoOutline(kind, w, h).outline, OUTLINE_SAMPLES, true).map((p) =>
    rot({ x: p.x + cu.x - w / 2, y: p.y + cu.y - h / 2 }, g, angle),
  )
  const score = Math.max(meanNearest(loop, outline), meanNearest(outline, loop)) / diag
  const c = rot(cu, g, angle)
  return { kind, box: { x: c.x - w / 2, y: c.y - h / 2, w, h }, rotation: angle, score }
}

/** Best rotation of `kind` for the stroke: a coarse sweep over its symmetry, then a refinement. */
function bestFit(kind: ClosedKind, period: number, loop: readonly Vec[], g: Vec, diag: number, aspect?: number): Fit {
  if (!period) {
    // Upright-only shapes (diamond, heart) may still lean a little.
    let best = fitAt(kind, loop, g, 0, diag, aspect)
    for (const a of [-0.35, -0.18, 0.18, 0.35]) {
      const f = fitAt(kind, loop, g, a, diag, aspect)
      if (f.score < best.score) best = f
    }
    return best
  }
  const steps = Math.max(6, Math.round(period / (Math.PI / 18)))
  const step = period / steps
  let best = fitAt(kind, loop, g, 0, diag, aspect)
  for (let i = 1; i < steps; i++) {
    const f = fitAt(kind, loop, g, i * step, diag, aspect)
    if (f.score < best.score) best = f
  }
  const around = best.rotation
  for (const d of [-0.5, -0.25, 0.25, 0.5]) {
    const f = fitAt(kind, loop, g, around + d * step, diag, aspect)
    if (f.score < best.score) best = f
  }
  return best
}

/**
 * A star: four or more sharp points (spikes) at about the same distance from the centre,
 * spread evenly around it. Works for outlines (points and notches) and for a pentagram drawn
 * in one go (crossing lines). The number of points and the tilt come from the spikes.
 */
function recognizeStar(loop: readonly Vec[], g: Vec, diag: number): Recognized | null {
  let corners = simplify(loop, diag * 0.05)
  if (corners.length > 2 && dist(corners[0], corners[corners.length - 1]) < diag * 0.12) corners = corners.slice(0, -1)
  const n = corners.length
  if (n < 4) return null
  const spikes = corners.filter((c, i) => angleAt(corners[(i + n - 1) % n], c, corners[(i + 1) % n]) < 75)
  const m = spikes.length
  if (m < 4 || m > 12) return null
  // Same distance from the centre…
  const radii = spikes.map((c) => dist(c, g))
  const R = radii.reduce((a, b) => a + b, 0) / m
  const sd = Math.sqrt(radii.reduce((a, r) => a + (r - R) ** 2, 0) / m)
  if (sd / R > 0.22) return null
  // …and evenly around it.
  const angles = spikes.map((c) => Math.atan2(c.y - g.y, c.x - g.x)).sort((a, b) => a - b)
  const even = (Math.PI * 2) / m
  for (let i = 0; i < m; i++) {
    const gap = i < m - 1 ? angles[i + 1] - angles[i] : angles[0] + Math.PI * 2 - angles[m - 1]
    if (gap < even * 0.5 || gap > even * 1.6) return null
  }
  // Other corners (the notches between points) are well inside.
  if (corners.some((c) => !spikes.includes(c) && dist(c, g) > R * 0.85)) return null
  // Tilt: the turn that best lines the points up with an upright star.
  let sx = 0
  let sy = 0
  for (const a of angles) {
    sx += Math.cos(m * (a + Math.PI / 2))
    sy += Math.sin(m * (a + Math.PI / 2))
  }
  let rotation = Math.atan2(sy, sx) / m
  if (Math.abs(rotation) < (8 * Math.PI) / 180) rotation = 0
  // The geo box is the upright star's bounding box, placed so the star's centre lands on g.
  const t = boundsOf(starPolygon(m).map((p) => ({ x: p.x * R, y: p.y * R })))
  const bc = rot({ x: t.x + t.w / 2, y: t.y + t.h / 2 }, { x: 0, y: 0 }, rotation)
  const box = { x: g.x + bc.x - t.w / 2, y: g.y + bc.y - t.h / 2, w: t.w, h: t.h }
  return { kind: 'star', box, ...(rotation ? { rotation } : {}), ...(m !== 5 ? { starPoints: m } : {}) }
}

/**
 * A rectangle or square at any angle, however roughly drawn: four corners of roughly 90°
 * (a skewed one is still meant as a rectangle). The tilt comes from the sides themselves, its
 * size from the averages of opposite sides. Accepted when a rectangle fits the stroke better
 * than an ellipse (so a rough oval with four "corners" stays an oval).
 */
/**
 * A box's ink runs in two perpendicular directions: at least this share of it (the rest is the
 * pen coming back after a side ran past its corner, or a rounded corner), within…
 */
const BOX_AXES_SHARE = 0.6
/** …this far of one of them (radians), … */
const BOX_AXES_TOLERANCE = (12 * Math.PI) / 180
/** …measured on the outline resampled to this many points. */
const BOX_AXES_SAMPLES = 96

/**
 * A rectangle or square, judged by direction rather than outline: nearly all of a box's ink
 * runs along two perpendicular directions, however roughly it's drawn (sides overshooting their
 * corners and crossing, a corner rounded or looped, the end running past the start), while a
 * circle's ink points every way and a triangle's or a polygon's in three or more. Its four sides
 * are placed where most of their ink is (the median), so over-runs past the corners don't widen
 * it. Null when it isn't clearly a box (another shape is tried then).
 */
function recognizeBoxByAxes(raw: readonly Vec[]): Recognized | null {
  // Directions are read at a scale of a few percent of the outline: sampled a pixel apart, a
  // hand's tremor would decide each tiny step's direction.
  const loop = resample(raw, BOX_AXES_SAMPLES, false)
  // Lengths of ink in each direction (mod 90°: the two axes of a box are one direction here).
  const segs: { a: number; full: number; len: number; m: Vec }[] = []
  let total = 0
  for (let i = 1; i < loop.length; i++) {
    const dx = loop[i].x - loop[i - 1].x
    const dy = loop[i].y - loop[i - 1].y
    const len = Math.hypot(dx, dy)
    if (len < 1e-9) continue
    const full = Math.atan2(dy, dx)
    const a = ((full % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2)
    segs.push({ a, full, len, m: { x: (loop[i].x + loop[i - 1].x) / 2, y: (loop[i].y + loop[i - 1].y) / 2 } })
    total += len
  }
  if (!total) return null
  const off = (a: number, t: number) => {
    const d = Math.abs(a - t) % (Math.PI / 2)
    return Math.min(d, Math.PI / 2 - d)
  }
  // The direction (0–90°) that most of the ink follows.
  let best = 0
  let bestShare = 0
  for (let k = 0; k < 90; k++) {
    const t = (k * Math.PI) / 180
    let along = 0
    for (const s of segs) if (off(s.a, t) <= BOX_AXES_TOLERANCE) along += s.len
    if (along > bestShare) {
      bestShare = along
      best = t
    }
  }
  if (bestShare / total < BOX_AXES_SHARE) return null
  // In the box's own frame: which ink runs across (top / bottom sides), which up and down.
  const c = Math.cos(-best)
  const sn = Math.sin(-best)
  const local = (p: Vec) => ({ x: p.x * c - p.y * sn, y: p.x * sn + p.y * c })
  const across: { x: number; y: number; len: number }[] = []
  const down: { x: number; y: number; len: number }[] = []
  for (const s of segs) {
    if (off(s.a, best) > BOX_AXES_TOLERANCE) continue
    const q = local(s.m)
    // In the box's frame: running across (a top or bottom side) or up and down (left, right)?
    const rel = s.full - best
    ;(Math.abs(Math.cos(rel)) >= Math.abs(Math.sin(rel)) ? across : down).push({ ...q, len: s.len })
  }
  const sum = (v: { len: number }[]) => v.reduce((a, q) => a + q.len, 0)
  // Both kinds of side, with real length: a box, not one line drawn back and forth.
  if (sum(across) < total * 0.2 || sum(down) < total * 0.2) return null
  const midY = weightedMedian(across.map((q) => ({ v: q.y, w: q.len })))
  const midX = weightedMedian(down.map((q) => ({ v: q.x, w: q.len })))
  const top = across.filter((q) => q.y < midY)
  const bottom = across.filter((q) => q.y >= midY)
  const left = down.filter((q) => q.x < midX)
  const right = down.filter((q) => q.x >= midX)
  if (![top, bottom, left, right].every((side) => side.length)) return null
  const y0 = weightedMedian(top.map((q) => ({ v: q.y, w: q.len })))
  const y1 = weightedMedian(bottom.map((q) => ({ v: q.y, w: q.len })))
  const x0 = weightedMedian(left.map((q) => ({ v: q.x, w: q.len })))
  const x1 = weightedMedian(right.map((q) => ({ v: q.x, w: q.len })))
  const w = x1 - x0
  const h = y1 - y0
  if (w <= 0 || h <= 0) return null
  // All four sides there (most of their length): not an "L", a "U", a zigzag, a triangle (two
  // sides at most) or an octagon (its straight sides short of its width)…
  if (sum(top) < w * 0.5 || sum(bottom) < w * 0.5 || sum(left) < h * 0.5 || sum(right) < h * 0.5) return null
  // …and between them most of the way round.
  if (sum(across) + sum(down) < (w + h) * 2 * 0.8) return null
  // Back to the page: its centre, size and turn (the turn kept within ±45°).
  let rot = best
  let bw = w
  let bh = h
  if (rot > Math.PI / 4) {
    rot -= Math.PI / 2
    ;[bw, bh] = [bh, bw]
  }
  const cl = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }
  const cc = Math.cos(best)
  const cs = Math.sin(best)
  const centre = { x: cl.x * cc - cl.y * cs, y: cl.x * cs + cl.y * cc }
  // A square turned about 45°: a diamond (its box is the square's corners).
  if (Math.abs(Math.abs(rot) - Math.PI / 4) < (8 * Math.PI) / 180 && Math.abs(bw / bh - 1) < 0.2) {
    const d = ((bw + bh) / 2) * Math.SQRT2
    return { kind: 'diamond', box: { x: centre.x - d / 2, y: centre.y - d / 2, w: d, h: d } }
  }
  // Nearly upright: upright (drawn boxes are rarely meant a few degrees off).
  if (Math.abs(rot) < (4 * Math.PI) / 180) rot = 0
  // Nearly square: square.
  if (Math.max(bw, bh) / Math.min(bw, bh) < SQUARE_ASSIST) bw = bh = Math.sqrt(bw * bh)
  const box = { x: centre.x - bw / 2, y: centre.y - bh / 2, w: bw, h: bh }
  return rot ? { kind: 'rectangle', box, rotation: rot } : { kind: 'rectangle', box }
}

/** Median of weighted values. */
function weightedMedian(vals: { v: number; w: number }[]): number {
  const sorted = [...vals].sort((a, b) => a.v - b.v)
  const half = sorted.reduce((a, q) => a + q.w, 0) / 2
  let acc = 0
  for (const q of sorted) {
    acc += q.w
    if (acc >= half) return q.v
  }
  return sorted[sorted.length - 1]?.v ?? 0
}

function recognizeQuad(loop: readonly Vec[], samples: readonly Vec[], g: Vec, diag: number): Recognized | null {
  let c = simplify(loop, diag * 0.07)
  if (c.length > 2 && dist(c[0], c[c.length - 1]) < diag * 0.15) c = c.slice(0, -1)
  // Drop corners that aren't (a side that wobbled, or two points of one corner).
  for (let changed = true; changed && c.length > 4; ) {
    changed = false
    for (let i = 0; i < c.length; i++) {
      const a = c[(i + c.length - 1) % c.length]
      const b = c[(i + 1) % c.length]
      if (angleAt(a, c[i], b) > 150 || dist(a, c[i]) < diag * 0.08) {
        c.splice(i, 1)
        changed = true
        break
      }
    }
  }
  if (c.length !== 4) return null
  for (let i = 0; i < 4; i++) if (Math.abs(angleAt(c[(i + 3) % 4], c[i], c[(i + 1) % 4]) - 90) > 25) return null
  // Tilt: the sides' common direction (four-fold mean, so all four sides vote).
  let sx = 0
  let sy = 0
  const edges = [0, 1, 2, 3].map((i) => ({ x: c[(i + 1) % 4].x - c[i].x, y: c[(i + 1) % 4].y - c[i].y }))
  for (const e of edges) {
    const a = Math.atan2(e.y, e.x)
    const len = Math.hypot(e.x, e.y)
    sx += Math.cos(4 * a) * len
    sy += Math.sin(4 * a) * len
  }
  let rotation = Math.atan2(sy, sx) / 4
  if (Math.abs(rotation) < (7 * Math.PI) / 180) rotation = 0
  // Width: the pair of opposite sides running along the tilt; height: the other pair.
  const along = (e: Vec) => Math.abs(e.x * Math.cos(rotation) + e.y * Math.sin(rotation))
  const across = (e: Vec) => Math.abs(-e.x * Math.sin(rotation) + e.y * Math.cos(rotation))
  let w = (along(edges[0]) + along(edges[1]) + along(edges[2]) + along(edges[3])) / 2
  let h = (across(edges[0]) + across(edges[1]) + across(edges[2]) + across(edges[3])) / 2
  if (Math.max(w, h) / Math.min(w, h) < SQUARE_ASSIST) w = h = Math.sqrt(w * h)
  const centre = { x: (c[0].x + c[1].x + c[2].x + c[3].x) / 4, y: (c[0].y + c[1].y + c[2].y + c[3].y) / 4 }
  // A square turned ~45° is a diamond.
  if (w === h && Math.abs(Math.abs(rotation) - Math.PI / 4) < 0.18) {
    const s = w * Math.SQRT2
    return { kind: 'diamond', box: { x: centre.x - s / 2, y: centre.y - s / 2, w: s, h: s } }
  }
  const rect = fitAt('rectangle', samples, g, rotation, diag)
  const oval = bestFit('ellipse', Math.PI, samples, g, diag, 1)
  if (rect.score > CLOSED_MAX_SCORE * 1.3 || rect.score > oval.score) return null
  const box = { x: centre.x - w / 2, y: centre.y - h / 2, w, h }
  return rotation ? { kind: 'rectangle', box, rotation } : { kind: 'rectangle', box }
}

/** Normalise to (−π, π]. */
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

function recognizeClosed(pts: readonly Vec[], zoom: number): Recognized | null {
  let loop = [...pts]
  const len = pathLength(loop)
  // Overshoot past the starting point: cut the stroke where it comes closest to its start.
  const startAt = loop[0]
  let closeIdx = loop.length - 1
  let closeDist = dist(loop[closeIdx], startAt)
  let acc = 0
  for (let i = 1; i < loop.length; i++) {
    acc += dist(loop[i - 1], loop[i])
    if (acc < len * 0.6) continue
    const d = dist(loop[i], startAt)
    if (d < closeDist) {
      closeDist = d
      closeIdx = i
    }
  }
  loop = loop.slice(0, closeIdx + 1)
  const loopLen = pathLength(loop)
  const box = boundsOf(loop)
  const diag = Math.hypot(box.w, box.h)
  // Closed means the ends meet, judged against the shape's size as well as the stroke's
  // length (an arrow's barb ending near its short shaft's start is not a closed shape).
  // Only a speck is too small to be a shape.
  if (closeDist > loopLen * 0.25 || closeDist > diag * 0.3 || Math.max(box.w, box.h) * zoom < MIN_CLOSED_PX || Math.min(box.w, box.h) * zoom < MIN_CLOSED_THIN_PX) return null

  const samples = resample(loop, LOOP_SAMPLES, true)
  const g = { x: 0, y: 0 }
  for (const p of samples) {
    g.x += p.x / samples.length
    g.y += p.y / samples.length
  }

  // Stars first: their sharp points are distinctive, however roughly the rest is drawn.
  const star = recognizeStar(loop, g, diag)
  if (star) return star
  // A box drawn the usual way (sides running past the corners, a corner rounded, an end
  // overshooting): told by its ink running in two square directions (see recognizeBoxByAxes).
  const byAxes = recognizeBoxByAxes(loop)
  if (byAxes) return byAxes
  const quad = recognizeQuad(loop, samples, g, diag)
  if (quad) return quad

  let best: Fit | null = null
  let bestRank = Infinity
  for (const c of CLOSED) {
    const f = bestFit(c.kind, c.period, samples, g, diag, c.regular)
    const rank = f.score * c.bias
    if (rank < bestRank) {
      best = f
      bestRank = rank
    }
  }
  if (!best || best.score > CLOSED_MAX_SCORE) return null
  // A rounded square or rectangle (how most are drawn) fits an ellipse about as well as a
  // rectangle; what tells them apart is how much of its tightest box the outline fills: an
  // ellipse π/4 (0.785) however it's drawn, a box with even well-rounded corners far more.
  if (best.kind === 'ellipse' && boxFill(samples) >= BOX_FILL) {
    const rect = CLOSED.find((c) => c.kind === 'rectangle')!
    best = bestFit('rectangle', rect.period, samples, g, diag, rect.regular)
  }

  const { kind } = best
  const spec = CLOSED.find((c) => c.kind === kind)!
  const b = best.box
  const rotation = wrap(best.rotation)
  // A square turned ~45° is a diamond.
  if (kind === 'rectangle' && Math.abs(Math.abs(rotation) - Math.PI / 4) < 0.2 && Math.abs(b.w / b.h - 1) < 0.2) {
    return { kind: 'diamond', box: fitAt('diamond', samples, g, 0, diag, 1).box }
  }
  // Prefer an upright shape (or, for triangles, one pointing straight left/right/down) when it
  // fits nearly as well: drawn shapes are rarely meant to be tilted by a few degrees.
  const step = kind === 'triangle' ? Math.PI / 2 : spec.period || Math.PI * 2
  let chosen = best
  for (let k = 0; k * step < Math.PI * 2 - 1e-9; k++) {
    const f = fitAt(kind, samples, g, k * step, diag, spec.regular)
    if (f.score <= Math.max(best.score * 1.25, best.score + 0.004) && (chosen === best || f.score < chosen.score)) chosen = f
  }
  let r = wrap(chosen.rotation)
  // Rectangles and ellipses turned a quarter are the same shape with width and height swapped.
  const sym = kind === 'rectangle' || kind === 'ellipse' ? Math.PI / 2 : spec.period
  if (sym && Math.abs(wrap(r - Math.round(r / sym) * sym)) < 1e-9) r = 0
  // A circle has no orientation.
  if (kind === 'ellipse' && Math.abs(b.w / b.h - 1) < 0.05) r = 0
  const f = r === chosen.rotation ? chosen : fitAt(kind, samples, g, r, diag, spec.regular)
  // Nearly round / nearly square: a true circle or square (see `evenUp`).
  if (kind === 'ellipse' || kind === 'rectangle') {
    const even = evenUp(kind, f.box, samples)
    if (even) return kind === 'rectangle' && r ? { kind, box: even, rotation: r } : { kind, box: even }
  }
  return r ? { kind, box: f.box, rotation: r } : { kind, box: f.box }
}

/**
 * A closed outline filling at least this much of its tightest box is a (rounded) rectangle, not
 * an ellipse: an ellipse fills π/4 ≈ 0.785 (hand-drawn ones 0.77–0.80); a square with corners
 * rounded to 30 % of its side still about 0.92, to 40 % about 0.86 (less when sloppy).
 */
const BOX_FILL = 0.83

/**
 * How much of its tightest enclosing box (at whatever angle) the closed outline fills: its area
 * over the box's. The box is found by trying every 3° of a quarter turn.
 */
function boxFill(pts: readonly Vec[]): number {
  const angles = Array.from({ length: 30 }, (_, i) => (i * Math.PI) / 60)
  let area = 0
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    area += a.x * b.y - b.x * a.y
  }
  area = Math.abs(area) / 2
  let tightest = Infinity
  for (const ang of angles) {
    const c = Math.cos(-ang)
    const s = Math.sin(-ang)
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const p of pts) {
      const x = p.x * c - p.y * s
      const y = p.x * s + p.y * c
      x0 = Math.min(x0, x)
      y0 = Math.min(y0, y)
      x1 = Math.max(x1, x)
      y1 = Math.max(y1, y)
    }
    tightest = Math.min(tightest, (x1 - x0) * (y1 - y0))
  }
  return tightest > 0 ? area / tightest : 0
}

/** Ellipses this close to round (ratio of the axes) become circles… */
const CIRCLE_ASSIST = 1.2
/** …and rectangles this close to square, squares. Subtle: clearly oblong shapes stay oblong. */
const SQUARE_ASSIST = 1.15

/**
 * Proportion assist: a hand-drawn circle or square is rarely exact, and its bounding box
 * exaggerates that (an overshoot, a wobble). How round it really is comes from its whole shape
 * (the spread of its outline along its two main axes); when close to even, the box becomes a
 * true circle or square of the same area, centred where it was. Null: leave it as fitted.
 */
function evenUp(kind: 'ellipse' | 'rectangle', box: Box, samples: readonly Vec[]): Box | null {
  const fitted = Math.max(box.w, box.h) / Math.max(1e-9, Math.min(box.w, box.h))
  if (fitted < 1 + 1e-9) return null
  // Principal axes of the outline: their spread ratio is the shape's true aspect.
  const n = samples.length
  const mx = samples.reduce((a, q) => a + q.x, 0) / n
  const my = samples.reduce((a, q) => a + q.y, 0) / n
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (const q of samples) {
    sxx += (q.x - mx) ** 2
    syy += (q.y - my) ** 2
    sxy += (q.x - mx) * (q.y - my)
  }
  const tr = sxx + syy
  const det = sxx * syy - sxy * sxy
  const gap = Math.sqrt(Math.max(0, (tr * tr) / 4 - det))
  const major = tr / 2 + gap
  const minor = Math.max(1e-9, tr / 2 - gap)
  const aspect = Math.sqrt(major / minor)
  const limit = kind === 'ellipse' ? CIRCLE_ASSIST : SQUARE_ASSIST
  // Either measure close to even is enough (the box can be skewed by a stray end, the axes by
  // an uneven pen speed), but never when the fitted shape is clearly oblong.
  if (Math.min(aspect, fitted) > limit || fitted > limit * 1.25) return null
  const side = Math.sqrt(box.w * box.h)
  const c = { x: box.x + box.w / 2, y: box.y + box.h / 2 }
  return { x: c.x - side / 2, y: c.y - side / 2, w: side, h: side }
}
