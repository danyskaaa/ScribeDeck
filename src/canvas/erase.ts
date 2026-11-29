import polygonClipping, { type MultiPolygon, type Polygon, type Ring } from 'polygon-clipping'
import { fillRings, fitGeoText, getBounds, getStrokeWidth, rotatePoint } from './geometry'
import { geoDrawnLines } from './paths'
import { MASK_MARGIN, maskFrameOf, toFrame } from './mask'
import { colorsFor, fillColorsFor, geoTextColor } from './draw'
import { isBent, sampleLinear } from './curves'
import { boxesOverlap, distToSegment, expandBox, type Vec } from './math'
import { createId, type DrawShape, type FillShape, type GeoShape, type LinearShape, type Shape, type TextShape } from './types'

/*
 * Brush eraser, vector style (like Illustrator's eraser): removes exactly what it passes over
 * and keeps everything else as it was.
 *  - Paths (pen strokes, highlights, lines, arrows) are cut where it passes; the pieces that
 *    remain keep their exact geometry.
 *  - A filled shape (or a filled region) has the eraser's path cut out of its area: what's
 *    left keeps its fill colour, and its outline follows the new edges.
 *  - An unfilled shape's outline is cut into exact paths (corners kept), not turned into
 *    smoothed ink.
 *  - Nothing moves: a shape is taken apart exactly as it's drawn (a hand-drawn outline keeps
 *    its wobble; inner lines and its label stay, see `geoParts`), and only where it was cut.
 */

export type CuttableShape = DrawShape | LinearShape
export const isCuttable = (s: Shape): s is CuttableShape =>
  s.type === 'draw' || s.type === 'highlight' || s.type === 'line' || s.type === 'arrow'

/**
 * A shape's outline as an exact vector path (same id, colour, width, line style; highlighter
 * ink stays highlighter), exactly as drawn (a hand-drawn outline keeps its wobble), so the
 * eraser can cut it without anything moving. Null when it has no outline.
 */
export function geoAsStroke(s: GeoShape): DrawShape | null {
  if (s.noStroke) return null
  const pts = geoDrawnLines(s).outline
  if (pts.length < 2) return null
  return pathShape(s, s.id, [...pts, pts[0]])
}

/** One of a shape's lines as a vector path in its style (and group). */
function pathShape(s: GeoShape, id: string, pts: readonly Vec[]): DrawShape {
  const o = pts[0]
  const points: number[] = []
  for (const p of pts) points.push(p.x - o.x, p.y - o.y)
  return {
    id,
    type: s.highlighter ? 'highlight' : 'draw',
    x: o.x,
    y: o.y,
    points,
    // The outline's own opacity carries over into the line's.
    style: { ...s.style, opacity: (s.style.opacity ?? 1) * (s.lineOpacity ?? 1) },
    vector: true,
    ...(s.groupId ? { groupId: s.groupId } : {}),
  }
}

/**
 * A filled shape as a filled region (same id, fill colour, opacity, outline colour, width and
 * line style), its edge exactly where the shape's outline is drawn, so the eraser can cut into
 * its area. Null for unfilled shapes (they're cut as outlines instead).
 */
export function geoAsFill(s: GeoShape): FillShape | null {
  if (s.style.fill === 'none') return null
  const ring = geoDrawnLines(s).outline
  if (ring.length < 3) return null
  // Its fill as it was: the same colour (still following light / dark), tinted or hatched.
  const color = s.fillColor ?? s.style.color
  return {
    ...ringsToFill([ring]),
    id: s.id,
    type: 'fill',
    style: { ...s.style, color, fill: 'solid' },
    ...(s.style.fill === 'semi' || s.style.fill === 'pattern' ? { fillStyle: s.style.fill } : {}),
    ...(s.noStroke || s.highlighter ? {} : { outlineColor: s.style.color }),
    ...(s.lineOpacity !== undefined ? { lineOpacity: s.lineOpacity } : {}),
    ...(s.fillOpacity !== undefined ? { fillOpacity: s.fillOpacity } : {}),
    ...(s.groupId ? { groupId: s.groupId } : {}),
  }
}

/**
 * A shape's label as a text block, exactly where and how it's shown (size, font, colour,
 * turned with the shape), so the label stays when the eraser takes the shape apart.
 */
export function geoLabelAsText(s: GeoShape, dark = false): TextShape | null {
  if (!s.text?.trim()) return null
  const fit = fitGeoText(s)
  const dc = { dark, customColors: {} }
  const color = geoTextColor(s, colorsFor(s, dc), fillColorsFor(s, dc))
  const w = fit.box.w
  const h = fit.layout.height
  let x = s.x + fit.box.x
  let y = s.y + fit.top
  const rot = s.rotation ?? 0
  if (rot) {
    const c = rotatePoint({ x: x + w / 2, y: y + h / 2 }, { x: s.x + s.w / 2, y: s.y + s.h / 2 }, rot)
    x = c.x - w / 2
    y = c.y - h / 2
  }
  return {
    id: createId(),
    type: 'text',
    x,
    y,
    w,
    text: s.text,
    fontSize: fit.fontSize,
    align: 'center',
    style: { ...s.style, color, opacity: s.style.opacity ?? 1 },
    ...(s.font ? { font: s.font } : {}),
    ...(s.bold ? { bold: true } : {}),
    ...(s.italic ? { italic: true } : {}),
    ...(s.underline ? { underline: true } : {}),
    ...(s.strike ? { strike: true } : {}),
    ...(rot ? { rotation: rot } : {}),
    ...(s.groupId ? { groupId: s.groupId } : {}),
  }
}

/**
 * Everything a shape is made of, as parts the eraser can cut: its area (filled) or its outline
 * (unfilled), each inner line (an X-box's cross…) as its own path, and its label as text. All
 * exactly where they're drawn.
 */
export function geoParts(s: GeoShape, dark = false): Shape[] {
  const parts: Shape[] = []
  const body = geoAsFill(s) ?? geoAsStroke(s)
  if (body) parts.push(body)
  if (!s.noStroke) for (const e of geoDrawnLines(s).extras) if (e.length >= 2) parts.push(pathShape(s, createId(), e))
  const label = geoLabelAsText(s, dark)
  if (label) parts.push(label)
  return parts
}

/** Rings (absolute) as a fill region's x, y, points and breaks. */
export function ringsToFill(rings: readonly Vec[][]): Pick<FillShape, 'x' | 'y' | 'points' | 'breaks'> {
  const o = rings[0]?.[0] ?? { x: 0, y: 0 }
  const points: number[] = []
  const breaks: number[] = []
  rings.forEach((r, i) => {
    if (i) breaks.push(points.length)
    for (const p of r) points.push(Math.round((p.x - o.x) * 100) / 100, Math.round((p.y - o.y) * 100) / 100)
  })
  return { x: o.x, y: o.y, points, ...(breaks.length ? { breaks } : {}) }
}

/** The area the eraser sweeps from a to b: a capsule (segment with round ends) as a polygon. */
function capsule(a: Vec, b: Vec, r: number): Ring {
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  const ang = len > 1e-9 ? Math.atan2(b.y - a.y, b.x - a.x) : 0
  const steps = 10
  const out: Ring = []
  for (let i = 0; i <= steps; i++) {
    const t = ang + Math.PI / 2 + (Math.PI * i) / steps
    out.push([a.x + Math.cos(t) * r, a.y + Math.sin(t) * r])
  }
  for (let i = 0; i <= steps; i++) {
    const t = ang - Math.PI / 2 + (Math.PI * i) / steps
    out.push([b.x + Math.cos(t) * r, b.y + Math.sin(t) * r])
  }
  out.push(out[0])
  return out
}

const ringArea = (r: readonly Vec[]) => {
  let a = 0
  for (let i = 0; i < r.length; i++) a += r[i].x * r[(i + 1) % r.length].y - r[(i + 1) % r.length].x * r[i].y
  return a / 2
}
const toRing = (r: readonly Vec[]): Ring => {
  const ring: Ring = r.map((p) => [p.x, p.y])
  ring.push([r[0].x, r[0].y])
  return ring
}

/**
 * Erase along a→b from a filled region: its area minus the eraser's path. Null if the eraser
 * didn't touch it; otherwise the region that remains (same id), or none.
 */
export function eraseFill(s: FillShape, a: Vec, b: Vec, radius: number): Shape[] | null {
  return eraseFillPath(s, [a, b], radius)
}

/** The area an eraser of `radius` sweeps along `path` (one or more points), as one region. */
export function eraserArea(path: readonly Vec[], radius: number): MultiPolygon {
  const caps: Polygon[] = []
  if (path.length === 1) caps.push([capsule(path[0], path[0], radius)])
  for (let i = 1; i < path.length; i++) caps.push([capsule(path[i - 1], path[i], radius)])
  if (caps.length === 1) return [caps[0]]
  const [first, ...rest] = caps
  return polygonClipping.union(first, ...rest)
}

const pathBox = (path: readonly Vec[]) => {
  const xs = path.map((p) => p.x)
  const ys = path.map((p) => p.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

/**
 * eraseFill along a whole path (several pointer samples at once): the area it sweeps is taken
 * out of the region in one go, from wherever it starts (inside, outside or on the edge).
 */
export function eraseFillPath(s: FillShape, path: readonly Vec[], radius: number): Shape[] | null {
  if (!path.length) return null
  const reach = radius + getStrokeWidth(s) / 2
  if (!boxesOverlap(getBounds(s), expandBox(pathBox(path), reach))) return null
  const rings = fillRings(s)
  if (!rings.length) return []
  // The region as drawn (even-odd), then minus the eraser's path. An outlined region loses its
  // outline under the eraser too: the cut reaches out by half its width.
  const region: MultiPolygon = evenOddRegion(rings)
  const left = polygonClipping.difference(region, eraserArea(path, s.outlineColor ? reach : radius))
  const area = (mp: MultiPolygon) => mp.reduce((acc, poly) => acc + poly.reduce((x, ring, i) => x + (i ? -1 : 1) * Math.abs(ringArea(ring.map(([x, y]) => ({ x, y })))), 0), 0)
  const before = area(region)
  const after = area(left)
  if (before - after < Math.max(1e-6, before * 1e-7)) return null
  const out: Vec[][] = []
  for (const poly of left) {
    for (const ring of poly) {
      // Rings come closed (last = first): drop the repeat.
      const pts = ring.slice(0, -1).map(([x, y]) => ({ x, y }))
      if (pts.length >= 3 && Math.abs(ringArea(pts)) > 0.5) out.push(pts)
    }
  }
  if (!out.length) return []
  // (No stale ring breaks: down to a single outline, it has none.)
  return [{ ...s, breaks: undefined, ...ringsToFill(out) }]
}

/**
 * A fill region's area as drawn (even-odd: a ring inside another is a hole, one inside that an
 * island…). Each ring must go to the clipper as a geometry of its own: given together as one
 * multipolygon, the clipper takes them as overlapping parts of one area and merges them, so
 * every hole would vanish (the eraser's earlier cuts closing up behind it).
 */
export function evenOddRegion(rings: readonly Vec[][]): MultiPolygon {
  const geoms = rings.map((r) => [toRing(r)] as Polygon)
  if (!geoms.length) return []
  const [first, ...rest] = geoms
  return rest.length ? polygonClipping.xor(first, ...rest) : [first]
}

/** A fill region's separate parts: each outer outline with the holes inside it. */
function fillParts(s: FillShape): Vec[][][] {
  const rings = fillRings(s)
  if (rings.length < 2) return rings.length ? [rings.map((r) => [...r])] : []
  const region: MultiPolygon = evenOddRegion(rings)
  return region
    .map((poly) => poly.map((ring) => ring.slice(0, -1).map(([x, y]) => ({ x, y }))).filter((r) => r.length >= 3))
    .filter((poly) => poly.length && Math.abs(ringArea(poly[0])) > 0.5)
}

/**
 * A fill region the eraser cut into several separate parts: one object (a compound shape) until
 * it's split (see `splitFill`).
 */
export function isCompoundFill(s: Shape): s is FillShape {
  if (s.type !== 'fill' || !s.breaks?.length) return false
  // Shapes are immutable: the answer is cached per shape (menus ask on every change).
  let v = compoundCache.get(s)
  if (v === undefined) compoundCache.set(s, (v = fillParts(s).length > 1))
  return v
}
const compoundCache = new WeakMap<FillShape, boolean>()

/**
 * A compound fill region as one standalone region per part (each with its own holes), the first
 * keeping the original's id. Not compound: just the region itself.
 */
export function splitFill(s: FillShape): FillShape[] {
  const parts = fillParts(s)
  if (parts.length < 2) return [s]
  return parts.map((rings, i) => ({ ...s, breaks: undefined, ...ringsToFill(rings), id: i ? createId() : s.id }))
}

/** Area of a multipolygon (outer rings minus holes). */
const mpArea = (mp: MultiPolygon) => mp.reduce((acc, poly) => acc + poly.reduce((x, ring, i) => x + (i ? -1 : 1) * Math.abs(ringArea(ring.map(([x, y]) => ({ x, y })))), 0), 0)

/** The object's own box, as fractions (0–1). */
const UNIT: MultiPolygon = [[[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]]]

/**
 * The brush eraser on an object it masks instead of cutting (text, stickers, text boxes,
 * pictures, videos, cards; see mask.ts): what it passes over from a to b is added to the
 * object's erased areas, in the object's own frame. The object is otherwise untouched (nothing
 * moves; its text, paper, styles and picture stay). Null when the eraser doesn't reach it; []
 * when nothing of it is left.
 */
export function eraseMask(s: Shape, a: Vec, b: Vec, radius: number): Shape[] | null {
  return eraseMaskPath(s, [a, b], radius)
}

/** eraseMask along a whole path (several pointer samples at once). */
export function eraseMaskPath(s: Shape, path: readonly Vec[], radius: number): Shape[] | null {
  const f = maskFrameOf(s)
  if (!f || f.w <= 0 || f.h <= 0 || !path.length) return null
  if (!boxesOverlap(getBounds(s), expandBox(pathBox(path), radius))) return null
  // The eraser's path in the object's frame (fractions of its size).
  const local: MultiPolygon = eraserArea(path, radius).map((poly) =>
    poly.map((ring) =>
      ring.map(([x, y]) => {
        const q = toFrame(f, { x, y })
        return [q.x, q.y] as [number, number]
      }),
    ),
  )
  // Within the box plus the margin kept for what's drawn just outside it (a sticker's shadow).
  const mx = MASK_MARGIN / f.w
  const my = MASK_MARGIN / f.h
  const room: MultiPolygon = [[[[-mx, -my], [1 + mx, -my], [1 + mx, 1 + my], [-mx, 1 + my], [-mx, -my]]]]
  const before: MultiPolygon = ('erased' in s && s.erased) || []
  const after = polygonClipping.intersection(polygonClipping.union(before, local), room)
  const gained = mpArea(after) - mpArea(before)
  if (gained < 1e-7) return null
  // Nothing of the object itself is left: it's gone.
  if (mpArea(polygonClipping.intersection(after, UNIT)) > 0.9995) return []
  const r = (n: number) => Math.round(n * 1e5) / 1e5
  const erased = after.map((poly) => poly.map((ring) => ring.map(([x, y]) => [r(x), r(y)] as [number, number])))
  return [{ ...s, erased } as Shape]
}

const isLinear = (s: CuttableShape): s is LinearShape => s.type === 'line' || s.type === 'arrow'

/** A path point, with the pen pressure there for pressure strokes. */
type PathPoint = Vec & { p?: number }

function absPoints(s: CuttableShape): PathPoint[] {
  if (isLinear(s)) return sampleLinear(s, 48)
  const out: PathPoint[] = []
  const pr = s.pressures && s.pressures.length * 2 === s.points.length ? s.pressures : null
  for (let i = 0; i < s.points.length; i += 2) out.push({ x: s.x + s.points[i], y: s.y + s.points[i + 1], ...(pr ? { p: pr[i / 2] } : {}) })
  return out
}

/**
 * Insert points along segments near the eraser so a cut can fall between the original samples.
 * Segments far from the eraser are left alone (the rest of the stroke keeps its exact shape).
 */
function densifyNear(pts: PathPoint[], a: Vec, b: Vec, reach: number, step: number): PathPoint[] {
  const out: PathPoint[] = [pts[0]]
  const minX = Math.min(a.x, b.x) - reach
  const maxX = Math.max(a.x, b.x) + reach
  const minY = Math.min(a.y, b.y) - reach
  const maxY = Math.max(a.y, b.y) + reach
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1]
    const q = pts[i]
    const near = Math.max(p.x, q.x) >= minX && Math.min(p.x, q.x) <= maxX && Math.max(p.y, q.y) >= minY && Math.min(p.y, q.y) <= maxY
    const len = Math.hypot(q.x - p.x, q.y - p.y)
    if (near && len > step) {
      const n = Math.ceil(len / step)
      for (let k = 1; k < n; k++) {
        const t = k / n
        out.push({
          x: p.x + (q.x - p.x) * t,
          y: p.y + (q.y - p.y) * t,
          ...(p.p !== undefined && q.p !== undefined ? { p: p.p + (q.p - p.p) * t } : {}),
        })
      }
    }
    out.push(q)
  }
  return out
}

/**
 * Erase along the eraser segment a→b with `radius` (page units).
 * Returns null if the shape is untouched, otherwise the remaining pieces (possibly none).
 * The first piece keeps the original id, so selection and order stay stable.
 */
export function eraseAlong(s: CuttableShape, a: Vec, b: Vec, radius: number): Shape[] | null {
  const reach = radius + getStrokeWidth(s) / 2
  const swept = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }
  if (!boxesOverlap(getBounds(s), expandBox(swept, reach))) return null

  const original = absPoints(s)
  const pts = densifyNear(original, a, b, reach, Math.max(radius / 2, 0.5))
  const keep = pts.map((p) => distToSegment(p, a, b) > reach)
  if (keep.every(Boolean)) return null

  const runs: PathPoint[][] = []
  let run: PathPoint[] = []
  pts.forEach((p, i) => {
    if (keep[i]) run.push(p)
    else if (run.length) {
      runs.push(run)
      run = []
    }
  })
  if (run.length) runs.push(run)
  // A closed outline (it ends where it starts) cut open: the piece running to its end and the
  // piece starting at its start are one piece, joined at that point (one cut = one open path).
  const first = original[0]
  const closedPath = !isLinear(s) && original.length > 3 && Math.hypot(first.x - original[original.length - 1].x, first.y - original[original.length - 1].y) < 1e-6
  if (closedPath && runs.length >= 2 && keep[0] && keep[keep.length - 1]) {
    const head = runs.shift()!
    runs[runs.length - 1] = [...runs[runs.length - 1], ...head.slice(1)]
  }

  const last = original[original.length - 1]
  const pieces: Shape[] = []
  for (const r of runs) {
    if (r.length < 2) continue // a lone sample would be an invisible speck
    const id = pieces.length === 0 ? s.id : createId()
    const o = r[0]
    if (isLinear(s) && !isBent(s)) {
      const end = r[r.length - 1]
      // Only the piece that still reaches the original tip keeps the arrowhead.
      const type = s.type === 'arrow' && end.x === last.x && end.y === last.y ? 'arrow' : 'line'
      pieces.push({ ...s, id, type, x: o.x, y: o.y, end: { x: end.x - o.x, y: end.y - o.y } })
    } else {
      const points: number[] = []
      for (const p of r) points.push(p.x - o.x, p.y - o.y)
      // Pieces of a curved line/arrow keep their curve as freehand strokes.
      if (isLinear(s)) pieces.push({ id, type: s.highlighter ? 'highlight' : 'draw', x: o.x, y: o.y, points, style: s.style, vector: true, ...(s.groupId ? { groupId: s.groupId } : {}) })
      else {
        // Pressure strokes: each piece keeps the pressure along its part.
        const pressures = r.every((q) => q.p !== undefined) ? r.map((q) => Math.round(q.p! * 100) / 100) : undefined
        const { pressures: _drop, ...rest } = s as DrawShape
        void _drop
        pieces.push({ ...rest, id, x: o.x, y: o.y, points, ...(pressures ? { pressures } : {}) })
      }
    }
  }
  return pieces
}
