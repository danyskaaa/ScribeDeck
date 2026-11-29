import { arrowHeadPoints, fillRings, getStrokeWidth, rotatePoint } from './geometry'
import { curveControl, isBent, sampleLinear } from './curves'
import type { Vec } from './math'
import { pressureFactor } from './pressure'
import type { DrawShape, FillShape, GeoKind, GeoShape, LinearShape, Shape } from './types'

/*
 * Shape outlines as SVG path data (absolute page coordinates). One source of truth for the
 * canvas renderer (`new Path2D(d)`) and SVG export, so both always draw the same thing.
 */

// ---------- geo outlines (relative to the shape's box) ----------

export interface GeoOutline {
  /** Closed outline polygon: drawing, filling and hit-testing. */
  outline: Vec[]
  /** Extra open strokes drawn on top (x-box cross, check mark). */
  extras: Vec[][]
}

const sample = (n: number, fn: (t: number) => Vec) => Array.from({ length: n }, (_, i) => fn((i / n) * Math.PI * 2))

/** Scale points so their bounding box is exactly w × h at (0, 0). */
function fit(points: Vec[], w: number, h: number): Vec[] {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const p of points) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y)
  }
  const sx = w / (maxX - minX || 1)
  const sy = h / (maxY - minY || 1)
  return points.map((p) => ({ x: (p.x - minX) * sx, y: (p.y - minY) * sy }))
}

const regular = (n: number, w: number, h: number, start: number) =>
  fit(Array.from({ length: n }, (_, i) => {
    const a = start + (i / n) * Math.PI * 2
    return { x: Math.cos(a), y: Math.sin(a) }
  }), w, h)

function blockArrow(w: number, h: number): Vec[] {
  // Pointing right; the others are mirrored / transposed from this.
  const head = Math.min(w * 0.5, h)
  return [
    { x: 0, y: h * 0.25 }, { x: w - head, y: h * 0.25 }, { x: w - head, y: 0 }, { x: w, y: h / 2 },
    { x: w - head, y: h }, { x: w - head, y: h * 0.75 }, { x: 0, y: h * 0.75 },
  ]
}

const outlineCache = new Map<string, GeoOutline>()

/** Inner radius of an n-pointed star relative to its points (5: the classic star). */
export const starInnerRatio = (n: number) => (n === 5 ? 0.42 : n === 4 ? 0.4 : n === 6 ? 0.55 : 0.6)

/** An n-pointed star on the unit circle, one point straight up. */
export function starPolygon(n: number): Vec[] {
  const inner = starInnerRatio(n)
  return Array.from({ length: n * 2 }, (_, i) => {
    const a = -Math.PI / 2 + (i / (n * 2)) * Math.PI * 2
    const r = i % 2 === 0 ? 1 : inner
    return { x: Math.cos(a) * r, y: Math.sin(a) * r }
  })
}

/** Kinds made of straight sides, whose corners can be rounded (`cornerRadius`). */
export const ROUNDABLE: ReadonlySet<GeoKind> = new Set<GeoKind>([
  'rectangle', 'triangle', 'diamond', 'pentagon', 'hexagon', 'octagon', 'star',
  'rhombus', 'rhombus-2', 'trapezoid', 'x-box', 'check-box',
  'arrow-left', 'arrow-up', 'arrow-down', 'arrow-right',
])

/** The corners of a roundable kind's outline (its polygon before any rounding). */
export const geoCorners = (geo: GeoKind, w: number, h: number): Vec[] => getGeoOutline(geo, w, h).outline

/**
 * Outline of a geometric shape in a w × h box. `radius` rounds the corners of the straight-sided
 * kinds (each corner as large as fits, up to `radius`; never more than half of either side).
 */
export function getGeoOutline(geo: GeoKind, w: number, h: number, radius: number | readonly number[] = 0, starPoints = 5): GeoOutline {
  const r = !ROUNDABLE.has(geo) ? 0 : typeof radius === 'number' ? Math.max(0, radius) : radius.map((x) => Math.max(0, x || 0))
  const n = geo === 'star' ? Math.round(Math.min(12, Math.max(4, starPoints))) : 5
  const key = `${geo}|${w}|${h}|${typeof r === 'number' ? r : r.join(',')}|${n}`
  const hit = outlineCache.get(key)
  if (hit) return hit
  const rect = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }]
  const o = Math.min(w * 0.25, h * 0.5)
  let outline: Vec[]
  let extras: Vec[][] = []
  switch (geo) {
    case 'rectangle': outline = rect; break
    case 'ellipse': outline = sample(72, (t) => ({ x: w / 2 + Math.cos(t) * w / 2, y: h / 2 + Math.sin(t) * h / 2 })); break
    case 'oval': {
      // Stadium: straight sides with semicircular ends along the long axis.
      const r = Math.min(w, h) / 2
      const pts: Vec[] = []
      const arc = (cx: number, cy: number, from: number) => {
        for (let i = 0; i <= 24; i++) {
          const a = from + (i / 24) * Math.PI
          pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r })
        }
      }
      if (w >= h) { arc(w - r, r, -Math.PI / 2); arc(r, r, Math.PI / 2) }
      else { arc(r, h - r, 0); arc(r, r, Math.PI) }
      outline = pts
      break
    }
    case 'triangle': outline = [{ x: w / 2, y: 0 }, { x: w, y: h }, { x: 0, y: h }]; break
    case 'diamond': outline = [{ x: w / 2, y: 0 }, { x: w, y: h / 2 }, { x: w / 2, y: h }, { x: 0, y: h / 2 }]; break
    case 'pentagon': outline = regular(5, w, h, -Math.PI / 2); break
    case 'hexagon': outline = regular(6, w, h, 0); break
    case 'octagon': outline = regular(8, w, h, Math.PI / 8); break
    case 'star':
      outline = fit(starPolygon(n), w, h)
      break
    case 'heart':
      outline = fit(sample(96, (t) => ({
        x: 16 * Math.sin(t) ** 3,
        y: -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)),
      })), w, h)
      break
    case 'cloud':
      outline = fit(sample(120, (t) => {
        const r = 1 + 0.12 * Math.abs(Math.sin(t * 4))
        return { x: Math.cos(t) * r * 1.25, y: Math.sin(t) * r }
      }), w, h)
      break
    case 'rhombus': outline = [{ x: o, y: 0 }, { x: w, y: 0 }, { x: w - o, y: h }, { x: 0, y: h }]; break
    case 'rhombus-2': outline = [{ x: 0, y: 0 }, { x: w - o, y: 0 }, { x: w, y: h }, { x: o, y: h }]; break
    case 'trapezoid': outline = [{ x: o, y: 0 }, { x: w - o, y: 0 }, { x: w, y: h }, { x: 0, y: h }]; break
    case 'x-box':
      outline = rect
      extras = [[{ x: 0, y: 0 }, { x: w, y: h }], [{ x: w, y: 0 }, { x: 0, y: h }]]
      break
    case 'check-box': {
      outline = rect
      const s = Math.min(w, h)
      const cx = w / 2 - s / 2
      const cy = h / 2 - s / 2
      extras = [[{ x: cx + s * 0.25, y: cy + s * 0.52 }, { x: cx + s * 0.45, y: cy + s * 0.72 }, { x: cx + s * 0.78, y: cy + s * 0.3 }]]
      break
    }
    case 'arrow-right': outline = blockArrow(w, h); break
    case 'arrow-left': outline = blockArrow(w, h).map((p) => ({ x: w - p.x, y: p.y })); break
    case 'arrow-down': outline = blockArrow(h, w).map((p) => ({ x: p.y, y: p.x })); break
    case 'arrow-up': outline = blockArrow(h, w).map((p) => ({ x: p.y, y: h - p.x })); break
  }
  if (typeof r === 'number' ? r > 0 : r.some((x) => x > 0)) outline = roundCorners(outline, r)
  const result = { outline, extras }
  if (outlineCache.size > 2000) outlineCache.clear()
  outlineCache.set(key, result)
  return result
}

/**
 * Fillet every corner of a closed polygon with radius up to `r` (one radius for all, or one per
 * corner): the corner is cut back along both sides and replaced by a circular arc tangent to
 * them (reflex corners too).
 */
export function roundCorners(poly: readonly Vec[], radius: number | readonly number[]): Vec[] {
  const n = poly.length
  const out: Vec[] = []
  for (let i = 0; i < n; i++) {
    const v = poly[i]
    const r = typeof radius === 'number' ? radius : radius[i] ?? 0
    if (!(r > 0)) {
      out.push(v)
      continue
    }
    const a = poly[(i + n - 1) % n]
    const b = poly[(i + 1) % n]
    const la = Math.hypot(a.x - v.x, a.y - v.y)
    const lb = Math.hypot(b.x - v.x, b.y - v.y)
    if (!la || !lb) {
      out.push(v)
      continue
    }
    const u = { x: (a.x - v.x) / la, y: (a.y - v.y) / la }
    const w = { x: (b.x - v.x) / lb, y: (b.y - v.y) / lb }
    const half = Math.acos(Math.max(-1, Math.min(1, u.x * w.x + u.y * w.y))) / 2
    if (half > Math.PI / 2 - 0.01 || half < 0.01) {
      out.push(v) // straight through (or a spike): nothing to round
      continue
    }
    // Cut-back along each side, limited to half the shorter side so neighbours never overlap.
    const t = Math.min(r / Math.tan(half), la / 2, lb / 2)
    const rr = t * Math.tan(half)
    const bis = { x: u.x + w.x, y: u.y + w.y }
    const bl = Math.hypot(bis.x, bis.y) || 1
    const c = { x: v.x + (bis.x / bl) * (rr / Math.sin(half)), y: v.y + (bis.y / bl) * (rr / Math.sin(half)) }
    const p1 = { x: v.x + u.x * t, y: v.y + u.y * t }
    const p2 = { x: v.x + w.x * t, y: v.y + w.y * t }
    const a1 = Math.atan2(p1.y - c.y, p1.x - c.x)
    const a2 = Math.atan2(p2.y - c.y, p2.x - c.x)
    let d = a2 - a1
    d = Math.atan2(Math.sin(d), Math.cos(d)) // the short way round
    const steps = Math.max(2, Math.ceil(Math.abs(d) / (Math.PI / 16)))
    for (let k = 0; k <= steps; k++) {
      const ang = a1 + (d * k) / steps
      out.push({ x: c.x + Math.cos(ang) * rr, y: c.y + Math.sin(ang) * rr })
    }
  }
  return out
}

/** The rounding of a shape's corners: one radius for all, or one per corner (see `cornerRadii`). */
export const cornerRadiiOf = (s: GeoShape): number | readonly number[] =>
  s.cornerRadii?.length ? s.cornerRadii : s.cornerRadius ?? 0

/** The radius of corner `i` (of the unrounded outline). */
export const cornerRadiusAt = (s: GeoShape, i: number): number =>
  (s.cornerRadii?.length ? s.cornerRadii[i] : s.cornerRadius) ?? 0

/** Scale a shape's corner rounding by `k` (it was resized as a whole). */
export function scaleCorners<T extends GeoShape>(s: T, k: number): T {
  if (!s.cornerRadius && !s.cornerRadii) return s
  return {
    ...s,
    ...(s.cornerRadius ? { cornerRadius: s.cornerRadius * k } : {}),
    ...(s.cornerRadii ? { cornerRadii: s.cornerRadii.map((r) => r * k) } : {}),
  }
}

/** A geo shape's outline and extra strokes in its own box (unrotated), with rounding and flips applied. */
export function geoLocalOutline(s: GeoShape): GeoOutline {
  const o = getGeoOutline(s.geo, s.w, s.h, cornerRadiiOf(s), s.starPoints)
  if (!s.flipX && !s.flipY) return o
  const m = (p: Vec): Vec => ({ x: s.flipX ? s.w - p.x : p.x, y: s.flipY ? s.h - p.y : p.y })
  return { outline: o.outline.map(m), extras: o.extras.map((e) => e.map(m)) }
}

const rotateAbout = (p: Vec, cx: number, cy: number, a: number): Vec => {
  const cos = Math.cos(a)
  const sin = Math.sin(a)
  return { x: cx + (p.x - cx) * cos - (p.y - cy) * sin, y: cy + (p.x - cx) * sin + (p.y - cy) * cos }
}

// ---------- path data ----------

const f = (n: number) => Math.round(n * 100) / 100

export function polylineD(points: readonly Vec[], closed: boolean, ox = 0, oy = 0): string {
  if (points.length === 0) return ''
  let d = `M${f(points[0].x + ox)} ${f(points[0].y + oy)}`
  for (let i = 1; i < points.length; i++) d += `L${f(points[i].x + ox)} ${f(points[i].y + oy)}`
  return closed ? d + 'Z' : d
}

/** Seeded pseudo-random in [-1, 1], stable per shape so hand-drawn lines don't shimmer. */
function noise(seed: number, i: number) {
  const x = Math.sin(seed * 12.9898 + i * 78.233) * 43758.5453
  return (x - Math.floor(x)) * 2 - 1
}
const hash = (s: string) => {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return h
}

/** Turning angle at a vertex (radians, 0 = straight on) beyond which it's a real corner. */
const CORNER_TURN = 0.45

/**
 * Hand-drawn look: every edge is split into short pieces whose joints are nudged sideways,
 * then drawn with smooth curves through them. Corners stay sharp: the curve passes exactly
 * through every real corner (a rectangle keeps its square corners), and is only smoothed
 * between them (rounded corners and ellipses, made of many small turns, stay smooth).
 */
function sketchD(points: readonly Vec[], closed: boolean, seed: number, amp: number, ox: number, oy: number): string {
  const n = points.length
  const corners: number[] = []
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) continue
    const a = points[(i + n - 1) % n]
    const v = points[i]
    const b = points[(i + 1) % n]
    const turn = Math.abs(Math.atan2((v.x - a.x) * (b.y - v.y) - (v.y - a.y) * (b.x - v.x), (v.x - a.x) * (b.x - v.x) + (v.y - a.y) * (b.y - v.y)))
    if (turn > CORNER_TURN) corners.push(i)
  }
  if (!corners.length) return sketchRun(points, closed, seed, amp, ox, oy)
  // Split at the corners into runs from corner to corner, each smoothed on its own.
  let d = ''
  const runs: Vec[][] = []
  if (closed) {
    for (let k = 0; k < corners.length; k++) {
      const from = corners[k]
      const to = corners[(k + 1) % corners.length]
      const run: Vec[] = []
      for (let i = from; ; i = (i + 1) % n) {
        run.push(points[i])
        if (i === to && run.length > 1) break
      }
      runs.push(run)
    }
  } else {
    let from = 0
    for (const c of [...corners, n - 1]) {
      runs.push(points.slice(from, c + 1))
      from = c
    }
  }
  runs.forEach((run, k) => {
    const part = sketchRun(run, false, seed + k * 101, amp, ox, oy)
    d += k === 0 ? part : part.replace(/^M[^QL]*/, '')
  })
  return closed ? d + 'Z' : d
}

/** One stretch of a hand-drawn line: wobbled pieces, smoothed through. */
function sketchRun(points: readonly Vec[], closed: boolean, seed: number, amp: number, ox: number, oy: number): string {
  return smoothD(sketchJoints(points, closed, seed, amp), closed, ox, oy)
}

/** The nudged joints a hand-drawn stretch is smoothed through (see sketchRun). */
function sketchJoints(points: readonly Vec[], closed: boolean, seed: number, amp: number): Vec[] {
  const pts: Vec[] = []
  const n = points.length
  const edges = closed ? n : n - 1
  let k = 0
  for (let e = 0; e < edges; e++) {
    const a = points[e]
    const b = points[(e + 1) % n]
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    const steps = Math.max(1, Math.round(len / 36))
    const nx = len ? -(b.y - a.y) / len : 0
    const ny = len ? (b.x - a.x) / len : 0
    for (let i = 0; i < steps; i++) {
      const t = i / steps
      // An open line starts exactly at its first point (a corner, when it's one run of an outline).
      const off = i === 0 ? (e === 0 && !closed ? 0 * noise(seed, k++) : noise(seed, k++) * amp * 0.4) : noise(seed, k++) * amp
      pts.push({ x: a.x + (b.x - a.x) * t + nx * off, y: a.y + (b.y - a.y) * t + ny * off })
    }
  }
  if (!closed) pts.push(points[n - 1])
  return pts
}

/** Points along a quadratic curve a → b with control c (not including a). */
function quadPoints(a: Vec, c: Vec, b: Vec, out: Vec[]) {
  const steps = Math.max(2, Math.min(8, Math.ceil((Math.hypot(c.x - a.x, c.y - a.y) + Math.hypot(b.x - c.x, b.y - c.y)) / 4)))
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    const u = 1 - t
    out.push({ x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y })
  }
}

/** smoothD's curve as a dense polyline (the same curve, sampled). */
function smoothPolyline(pts: readonly Vec[], closed: boolean): Vec[] {
  const n = pts.length
  if (n < 3) return closed && n ? [...pts, pts[0]] : [...pts]
  const P = (i: number) => pts[(i + n) % n]
  const m = (a: Vec, b: Vec) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  if (closed) {
    const out: Vec[] = [m(P(-1), P(0))]
    for (let i = 0; i < n; i++) quadPoints(out[out.length - 1], P(i), m(P(i), P(i + 1)), out)
    return out
  }
  const out: Vec[] = [pts[0]]
  for (let i = 1; i < n - 1; i++) quadPoints(out[out.length - 1], pts[i], m(pts[i], pts[i + 1]), out)
  out.push(pts[n - 1])
  return out
}

/**
 * A hand-drawn line exactly as `sketchD` draws it, as a polyline (page points): so cutting a
 * hand-drawn outline keeps its wobble instead of snapping to the clean shape.
 */
function sketchPolyline(points: readonly Vec[], closed: boolean, seed: number, amp: number): Vec[] {
  const n = points.length
  const corners: number[] = []
  for (let i = 0; i < n; i++) {
    if (!closed && (i === 0 || i === n - 1)) continue
    const a = points[(i + n - 1) % n]
    const v = points[i]
    const b = points[(i + 1) % n]
    const turn = Math.abs(Math.atan2((v.x - a.x) * (b.y - v.y) - (v.y - a.y) * (b.x - v.x), (v.x - a.x) * (b.x - v.x) + (v.y - a.y) * (b.y - v.y)))
    if (turn > CORNER_TURN) corners.push(i)
  }
  if (!corners.length) return smoothPolyline(sketchJoints(points, closed, seed, amp), closed)
  const runs: Vec[][] = []
  if (closed) {
    for (let k = 0; k < corners.length; k++) {
      const from = corners[k]
      const to = corners[(k + 1) % corners.length]
      const run: Vec[] = []
      for (let i = from; ; i = (i + 1) % n) {
        run.push(points[i])
        if (i === to && run.length > 1) break
      }
      runs.push(run)
    }
  } else {
    let from = 0
    for (const c of [...corners, n - 1]) {
      runs.push(points.slice(from, c + 1))
      from = c
    }
  }
  const out: Vec[] = []
  runs.forEach((run, k) => {
    const part = smoothPolyline(sketchJoints(run, false, seed + k * 101, amp), false)
    out.push(...(k === 0 ? part : part.slice(1)))
  })
  return out
}

/**
 * A shape's lines exactly as drawn, in page space: its outline (closed) and inner lines (an
 * X-box's cross, a check-box's tick…), turned and mirrored, and wobbled when hand-drawn. For
 * the eraser, so what's left of a shape stays exactly where it was.
 */
export function geoDrawnLines(s: GeoShape): { outline: Vec[]; extras: Vec[][] } {
  const geo = geoLocalOutline(s)
  const rot = s.rotation ?? 0
  const turn = (pts: readonly Vec[]) => (rot ? pts.map((q) => rotateAbout(q, s.w / 2, s.h / 2, rot)) : [...pts])
  const place = (pts: readonly Vec[]) => pts.map((q) => ({ x: q.x + s.x, y: q.y + s.y }))
  if (s.style.dash !== 'draw') return { outline: place(turn(geo.outline)), extras: geo.extras.map((e) => place(turn(e))) }
  const amp = 0.8 + getStrokeWidth(s) * 0.3
  const seed = hash(s.id)
  const outline = sketchPolyline(turn(geo.outline), true, seed, amp)
  // The closing repeat (a closed polyline ends where it starts) is left to the caller.
  if (outline.length > 1 && Math.hypot(outline[0].x - outline[outline.length - 1].x, outline[0].y - outline[outline.length - 1].y) < 1e-6) outline.pop()
  return { outline: place(outline), extras: geo.extras.map((e) => place(sketchPolyline(turn(e), false, seed, amp))) }
}

/** Quadratic curves through the midpoints of consecutive points. */
function smoothD(pts: readonly Vec[], closed: boolean, ox: number, oy: number): string {
  const n = pts.length
  if (n < 3) return polylineD(pts, closed, ox, oy)
  const P = (i: number) => pts[(i + n) % n]
  const m = (a: Vec, b: Vec) => `${f((a.x + b.x) / 2 + ox)} ${f((a.y + b.y) / 2 + oy)}`
  if (closed) {
    let d = `M${m(P(-1), P(0))}`
    for (let i = 0; i < n; i++) d += `Q${f(P(i).x + ox)} ${f(P(i).y + oy)} ${m(P(i), P(i + 1))}`
    return d + 'Z'
  }
  let d = `M${f(pts[0].x + ox)} ${f(pts[0].y + oy)}`
  for (let i = 1; i < n - 1; i++) d += `Q${f(pts[i].x + ox)} ${f(pts[i].y + oy)} ${m(pts[i], pts[i + 1])}`
  return d + `L${f(pts[n - 1].x + ox)} ${f(pts[n - 1].y + oy)}`
}

/** Freehand stroke: smoothed through the samples. */
export function drawD(s: DrawShape): string {
  const pts: Vec[] = []
  for (let i = 0; i < s.points.length; i += 2) pts.push({ x: s.points[i], y: s.points[i + 1] })
  // A vector path keeps its exact segments and corners; ink is smoothed.
  return s.vector ? polylineD(pts, false, s.x, s.y) : smoothD(pts, false, s.x, s.y)
}

export interface ShapePaths {
  /** Main outline. */
  d: string
  /** Can be filled (closed). */
  closed: boolean
  /** Additional strokes, never filled. */
  extra: string
  /**
   * The line itself is this filled outline (pressure strokes: their varying width is drawn as
   * a shape), so it's filled with the ink colour instead of stroked.
   */
  inkFill?: boolean
}

// ---------- pressure strokes ----------

export { pressureFactor }

/**
 * Does this stroke draw with varying width? Only the inking pen in its first line style
 * (hand-drawn ink) does; the highlighter and solid, dashed or dotted lines are always even, and
 * so are lines, arrows and shapes. A pressure stroke switched to another style turns even.
 */
export const hasPressure = (s: DrawShape) =>
  s.type === 'draw' && s.style.dash === PRESSURE_STYLE && !!s.pressures && s.pressures.length * 2 === s.points.length && s.points.length > 2

/** The pen's line style that responds to pressure: the first one, hand-drawn ink. */
export const PRESSURE_STYLE = 'draw'

/** The widest the stroke gets, relative to its width (for its bounds). */
export const maxPressureFactor = (s: DrawShape) => (hasPressure(s) ? pressureFactor(Math.max(...s.pressures!)) : 1)

/**
 * Points and pressures made smooth for drawing: long segments (fast pen moves) get points in
 * between along a Catmull-Rom curve so the outline stays round, and pressure is eased so the
 * width swells and thins gradually instead of stepping with sensor noise.
 */
function smoothPressureSamples(s: DrawShape): { x: number; y: number; r: number }[] {
  const base = Math.max(0.1, getStrokeWidth(s)) / 2
  const n = s.points.length / 2
  const P = (i: number) => {
    const k = Math.min(n - 1, Math.max(0, i))
    return { x: s.x + s.points[k * 2], y: s.y + s.points[k * 2 + 1] }
  }
  // Ease the pressure (sensor noise); ends taper in from the first readings.
  const eased: number[] = []
  let e = s.pressures![0]
  for (let i = 0; i < n; i++) {
    e += (s.pressures![i] - e) * 0.45
    eased.push(e)
  }
  const out: { x: number; y: number; r: number }[] = []
  const step = Math.max(0.75, base * 0.6)
  for (let i = 0; i < n; i++) {
    const a = P(i)
    const ra = base * pressureFactor(eased[i])
    out.push({ x: a.x, y: a.y, r: ra })
    if (i === n - 1) break
    const b = P(i + 1)
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    const k = Math.min(12, Math.floor(len / step))
    if (k < 2) continue
    const p0 = P(i - 1)
    const p3 = P(i + 2)
    const rb = base * pressureFactor(eased[i + 1])
    for (let j = 1; j < k; j++) {
      const t = j / k
      const t2 = t * t
      const t3 = t2 * t
      // Catmull-Rom through a and b.
      const cr = (q0: number, q1: number, q2: number, q3: number) =>
        0.5 * (2 * q1 + (-q0 + q2) * t + (2 * q0 - 5 * q1 + 4 * q2 - q3) * t2 + (-q0 + 3 * q1 - 3 * q2 + q3) * t3)
      out.push({ x: cr(p0.x, a.x, b.x, p3.x), y: cr(p0.y, a.y, b.y, p3.y), r: ra + (rb - ra) * t })
    }
  }
  return out
}

/**
 * A pressure stroke's outline as one fillable path: a disc at each sample and, between
 * neighbours, the band touching both discs. Filled with the nonzero rule (all pieces wound the
 * same way), the overlaps merge into one shape, so translucent ink stays even, without dark
 * spots where pieces overlap.
 */
export function pressureD(s: DrawShape): string {
  const pts = smoothPressureSamples(s)
  let d = ''
  const disc = (c: { x: number; y: number; r: number }) => {
    const r = Math.max(0.15, c.r)
    d += `M${f(c.x + r)} ${f(c.y)}A${f(r)} ${f(r)} 0 1 1 ${f(c.x - r)} ${f(c.y)}A${f(r)} ${f(r)} 0 1 1 ${f(c.x + r)} ${f(c.y)}Z`
  }
  let last = pts[0]
  disc(last)
  for (let i = 1; i < pts.length; i++) {
    const b = pts[i]
    const dist = Math.hypot(b.x - last.x, b.y - last.y)
    // Skip samples that add nothing visible (closer than a tenth of the width).
    if (dist < Math.max(0.2, Math.min(last.r, b.r) * 0.2) && i < pts.length - 1) continue
    const a = last
    disc(b)
    if (dist > Math.abs(a.r - b.r) + 1e-6) {
      // Outer tangents of the two discs.
      const ux = (b.x - a.x) / dist
      const uy = (b.y - a.y) / dist
      const c = (a.r - b.r) / dist
      const sn = Math.sqrt(Math.max(0, 1 - c * c))
      const n1 = { x: ux * c - uy * sn, y: uy * c + ux * sn }
      const n2 = { x: ux * c + uy * sn, y: uy * c - ux * sn }
      let quad = [
        { x: a.x + n1.x * a.r, y: a.y + n1.y * a.r },
        { x: b.x + n1.x * b.r, y: b.y + n1.y * b.r },
        { x: b.x + n2.x * b.r, y: b.y + n2.y * b.r },
        { x: a.x + n2.x * a.r, y: a.y + n2.y * a.r },
      ]
      // Same winding as the discs (clockwise on screen: positive area with y down).
      let area = 0
      for (let k = 0; k < 4; k++) area += quad[k].x * quad[(k + 1) % 4].y - quad[(k + 1) % 4].x * quad[k].y
      if (area < 0) quad = quad.reverse()
      d += `M${f(quad[0].x)} ${f(quad[0].y)}L${f(quad[1].x)} ${f(quad[1].y)}L${f(quad[2].x)} ${f(quad[2].y)}L${f(quad[3].x)} ${f(quad[3].y)}Z`
    }
    last = b
  }
  return d
}

const pathCache = new WeakMap<Shape, ShapePaths>()

/** Paths for draw / highlight / fill / geo / line / arrow shapes. */
export function getShapePaths(s: DrawShape | FillShape | GeoShape | LinearShape): ShapePaths {
  let p = pathCache.get(s)
  if (p) return p
  const sketch = s.style.dash === 'draw'
  const amp = 0.8 + getStrokeWidth(s) * 0.3
  const seed = hash(s.id)
  switch (s.type) {
    case 'draw':
    case 'highlight':
      p = hasPressure(s) ? { d: pressureD(s), closed: false, extra: '', inkFill: true } : { d: drawD(s), closed: false, extra: '' }
      break
    case 'fill':
      // Every ring as its own closed sub-path; filled even-odd, inner rings become holes.
      p = { d: fillRings(s).map((r) => polylineD(r, true)).join(''), closed: true, extra: '' }
      break
    case 'geo': {
      const geo = geoLocalOutline(s)
      // Rotation is applied to the outline itself, so every consumer (canvas, SVG) gets it.
      const rot = s.rotation ?? 0
      const turn = (pts: readonly Vec[]) => (rot ? pts.map((q) => rotateAbout(q, s.w / 2, s.h / 2, rot)) : pts)
      const outline = turn(geo.outline)
      const extras = geo.extras.map(turn)
      const line = (pts: readonly Vec[], closed: boolean) =>
        sketch ? sketchD(pts, closed, seed, amp, s.x, s.y) : polylineD(pts, closed, s.x, s.y)
      p = { d: line(outline, true), closed: true, extra: extras.map((e) => line(e, false)).join('') }
      break
    }
    case 'line':
    case 'arrow': {
      let d: string
      if (isBent(s)) {
        // Sketchy curves wobble along sampled points; clean ones are a true quadratic curve.
        const c = curveControl(s)
        d = sketch
          ? sketchD(sampleLinear(s, 16), false, seed, amp, 0, 0)
          : `M${f(s.x)} ${f(s.y)}Q${f(c.x)} ${f(c.y)} ${f(s.x + s.end.x)} ${f(s.y + s.end.y)}`
      } else {
        const a = { x: 0, y: 0 }
        const b = s.end
        d = sketch ? sketchD([a, b], false, seed, amp, s.x, s.y) : polylineD([a, b], false, s.x, s.y)
      }
      p = { d, closed: false, extra: s.type === 'arrow' ? arrowHeadD(s) : '' }
      break
    }
  }
  pathCache.set(s, p)
  return p
}

function arrowHeadD(s: LinearShape): string {
  const barbs = arrowHeadPoints(s)
  if (!barbs.length) return ''
  const [l, r] = barbs
  return `M${f(l.x)} ${f(l.y)}L${f(s.x + s.end.x)} ${f(s.y + s.end.y)}L${f(r.x)} ${f(r.y)}`
}

/** Dash pattern for a stroke width, or [] for continuous lines. */
export function dashArray(dash: string, width: number): number[] {
  if (dash === 'dashed') return [width * 2.5, width * 2.5]
  if (dash === 'dotted') return [0, width * 2.2]
  return []
}

// ---------- highlighter (chisel nib) ----------

/** The highlighter's nib: a flat chisel whose broad edge leans at this angle (radians from horizontal). */
const NIB_ANGLE = (70 * Math.PI) / 180
/** Nib thickness relative to its broad edge. */
const NIB_THICKNESS = 0.22

/** Centre-lines of what a highlighter shape draws (page space): its stroke, outline or line + head. */
export function highlighterLines(s: DrawShape | GeoShape | LinearShape): Vec[][] {
  switch (s.type) {
    case 'draw':
    case 'highlight': {
      const pts: Vec[] = []
      for (let i = 0; i < s.points.length; i += 2) pts.push({ x: s.x + s.points[i], y: s.y + s.points[i + 1] })
      return [pts]
    }
    case 'geo': {
      const c = { x: s.x + s.w / 2, y: s.y + s.h / 2 }
      const o = geoLocalOutline(s)
      const turn = (q: Vec) => rotatePoint({ x: s.x + q.x, y: s.y + q.y }, c, s.rotation ?? 0)
      const outline = o.outline.map(turn)
      return [[...outline, outline[0]], ...o.extras.map((e) => e.map(turn))]
    }
    case 'line':
    case 'arrow': {
      const lines = [sampleLinear(s, 24)]
      if (s.type === 'arrow') {
        const [l, r] = arrowHeadPoints(s)
        if (l) lines.push([l, { x: s.x + s.end.x, y: s.y + s.end.y }, r])
      }
      return lines
    }
  }
}

/** Convex hull (monotone chain), counter-clockwise in y-down screen terms consistently. */
function hull(pts: Vec[]): Vec[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y)
  const cross = (o: Vec, a: Vec, b: Vec) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const lower: Vec[] = []
  for (const q of p) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop()
    lower.push(q)
  }
  const upper: Vec[] = []
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop()
    upper.push(q)
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)]
}

/**
 * Highlighter ink as a filled outline: the area a flat, slanted chisel nib of `width` sweeps
 * along each line. Square-cut ends, broad on horizontal strokes and narrower on steep ones,
 * like a real marker. Every piece winds the same way, so a nonzero fill paints their union
 * once (no darker overlaps within one stroke).
 */
export function chiselD(lines: readonly Vec[][], width: number): string {
  const u = { x: (Math.cos(NIB_ANGLE) * width) / 2, y: (Math.sin(NIB_ANGLE) * width) / 2 }
  const t = (width * NIB_THICKNESS) / 2
  const v = { x: -Math.sin(NIB_ANGLE) * t, y: Math.cos(NIB_ANGLE) * t }
  const nib = (p: Vec): Vec[] => [
    { x: p.x + u.x + v.x, y: p.y + u.y + v.y },
    { x: p.x + u.x - v.x, y: p.y + u.y - v.y },
    { x: p.x - u.x - v.x, y: p.y - u.y - v.y },
    { x: p.x - u.x + v.x, y: p.y - u.y + v.y },
  ]
  let d = ''
  for (const line of lines) {
    // Thin out samples closer than a fraction of the nib: same shape, far fewer pieces.
    const pts: Vec[] = []
    for (const p of line) if (!pts.length || Math.hypot(p.x - pts[pts.length - 1].x, p.y - pts[pts.length - 1].y) > width * 0.08) pts.push(p)
    if (line.length && pts[pts.length - 1] !== line[line.length - 1]) pts.push(line[line.length - 1])
    if (pts.length === 1) d += polylineD(hull(nib(pts[0])), true)
    for (let i = 1; i < pts.length; i++) d += polylineD(hull([...nib(pts[i - 1]), ...nib(pts[i])]), true)
  }
  return d
}
