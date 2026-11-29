import type { Vec } from './math'
import { geoLocalOutline, ROUNDABLE } from './paths'
import type { Shape } from './types'

/*
 * Point snapping (object snap) for lines, arrows and shape corners: a point being placed (a
 * line's end, its bend, a shape's corner…) is pulled onto what's already drawn when it comes
 * within a few screen pixels of it, in this order:
 *   1. a vertex: a line's or arrow's ends (and the middle of a straight one), a shape's corners
 *      (an ellipse's four extreme points) and centre, a freehand stroke's ends;
 *   2. where two lines or outlines cross;
 *   3. the nearest point on a line or an outline;
 * and otherwise, with grid snapping on, the nearest node of the paper's grid. The editor shows
 * a small marker on whatever it snapped to. This module is the geometry.
 */

export type SnapKind = 'vertex' | 'intersection' | 'edge' | 'grid'
export interface PointSnap {
  p: Vec
  kind: SnapKind
}

export interface SnapGeometry {
  vertices: Vec[]
  segments: [Vec, Vec][]
}

/** How near (screen px) a point has to come to something to snap to it. */
export const POINT_SNAP_PX = 12

const turnAbout = (p: Vec, c: Vec, a: number): Vec => {
  if (!a) return p
  const cos = Math.cos(a)
  const sin = Math.sin(a)
  return { x: c.x + (p.x - c.x) * cos - (p.y - c.y) * sin, y: c.y + (p.x - c.x) * sin + (p.y - c.y) * cos }
}

/** What there is to snap to in `shapes` (page space). */
export function snapGeometry(shapes: readonly Shape[]): SnapGeometry {
  const vertices: Vec[] = []
  const segments: [Vec, Vec][] = []
  for (const s of shapes) {
    switch (s.type) {
      case 'line':
      case 'arrow': {
        const a = { x: s.x, y: s.y }
        const b = { x: s.x + s.end.x, y: s.y + s.end.y }
        vertices.push(a, b)
        if (!s.bend) {
          vertices.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
          segments.push([a, b])
        }
        break
      }
      case 'geo': {
        const c = { x: s.x + s.w / 2, y: s.y + s.h / 2 }
        const rot = s.rotation ?? 0
        const local = geoLocalOutline(s)
        const place = (q: Vec) => turnAbout({ x: q.x + s.x, y: q.y + s.y }, c, rot)
        const outline = local.outline.map(place)
        for (let i = 0; i < outline.length; i++) segments.push([outline[i], outline[(i + 1) % outline.length]])
        for (const e of local.extras) {
          const pts = e.map(place)
          for (let i = 1; i < pts.length; i++) segments.push([pts[i - 1], pts[i]])
        }
        vertices.push(c)
        // Corners: a straight-sided kind's polygon corners (unrounded); round kinds: their
        // four extreme points.
        const sharp = ROUNDABLE.has(s.geo) && !s.cornerRadius && !s.cornerRadii?.some((r) => r > 0)
        if (sharp) vertices.push(...outline)
        else vertices.push(...[{ x: s.w / 2, y: 0 }, { x: s.w, y: s.h / 2 }, { x: s.w / 2, y: s.h }, { x: 0, y: s.h / 2 }].map(place))
        break
      }
      case 'draw': {
        const n = s.points.length
        if (n >= 2) {
          vertices.push({ x: s.x + s.points[0], y: s.y + s.points[1] })
          if (n >= 4) vertices.push({ x: s.x + s.points[n - 2], y: s.y + s.points[n - 1] })
        }
        break
      }
    }
  }
  return { vertices, segments }
}

/** The point of segment a–b nearest `p`. */
function nearestOnSegment(p: Vec, a: Vec, b: Vec): Vec {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  if (!len2) return a
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
  return { x: a.x + dx * t, y: a.y + dy * t }
}

/** Where segments a–b and c–d cross, if they do. */
function crossing(a: Vec, b: Vec, c: Vec, d: Vec): Vec | null {
  const r = { x: b.x - a.x, y: b.y - a.y }
  const s = { x: d.x - c.x, y: d.y - c.y }
  const den = r.x * s.y - r.y * s.x
  if (Math.abs(den) < 1e-9) return null
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den
  const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null
  return { x: a.x + r.x * t, y: a.y + r.y * t }
}

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y)

/**
 * Snap `p` (page space) to the geometry within `tol` (page units): a vertex first, then a
 * crossing, then the nearest point on a line or outline; failing those, the grid node nearest
 * `p` on the axes given (`grid`: the spacing per axis, null for an axis that doesn't snap).
 * Null: nothing to snap to.
 */
export function snapPoint(p: Vec, geom: SnapGeometry, tol: number, grid?: { x: number | null; y: number | null } | null): PointSnap | null {
  let best: Vec | null = null
  let bestD = tol
  for (const v of geom.vertices) {
    const d = dist(p, v)
    if (d <= bestD) {
      bestD = d
      best = v
    }
  }
  if (best) return { p: { ...best }, kind: 'vertex' }

  // Lines and outlines within reach.
  const near = geom.segments.filter(([a, b]) => dist(p, nearestOnSegment(p, a, b)) <= tol)
  for (let i = 0; i < near.length; i++) {
    for (let j = i + 1; j < near.length; j++) {
      const x = crossing(near[i][0], near[i][1], near[j][0], near[j][1])
      if (!x) continue
      const d = dist(p, x)
      if (d <= bestD) {
        bestD = d
        best = x
      }
    }
  }
  if (best) return { p: best, kind: 'intersection' }

  for (const [a, b] of near) {
    const q = nearestOnSegment(p, a, b)
    const d = dist(p, q)
    if (d <= bestD) {
      bestD = d
      best = q
    }
  }
  if (best) return { p: best, kind: 'edge' }

  if (grid && (grid.x || grid.y)) {
    return {
      p: { x: grid.x ? Math.round(p.x / grid.x) * grid.x : p.x, y: grid.y ? Math.round(p.y / grid.y) * grid.y : p.y },
      kind: 'grid',
    }
  }
  return null
}
