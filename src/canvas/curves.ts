import type { Vec } from './math'
import type { LinearShape } from './types'

/*
 * Bent lines and arrows. A linear shape with `bend` is a quadratic Bézier from its start to its
 * end that passes through a point `bend` units to the left of the chord's midpoint (left of the
 * start→end direction). Pure math, shared by rendering, hit-testing, export and the tools.
 */

/** Unit normal to the left of a→b (zero vector for a degenerate segment). */
export function leftNormal(a: Vec, b: Vec): Vec {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len = Math.hypot(dx, dy)
  return len ? { x: dy / len, y: -dx / len } : { x: 0, y: 0 }
}

export const linearStart = (s: LinearShape): Vec => ({ x: s.x, y: s.y })
export const linearEnd = (s: LinearShape): Vec => ({ x: s.x + s.end.x, y: s.y + s.end.y })

/** Where the curve passes at its middle (page space). */
export function curveMidpoint(s: LinearShape): Vec {
  const a = linearStart(s)
  const b = linearEnd(s)
  const n = leftNormal(a, b)
  const bend = s.bend ?? 0
  return { x: (a.x + b.x) / 2 + n.x * bend, y: (a.y + b.y) / 2 + n.y * bend }
}

/** Quadratic control point: twice as far from the chord as the curve's midpoint. */
export function curveControl(s: LinearShape): Vec {
  const a = linearStart(s)
  const b = linearEnd(s)
  const n = leftNormal(a, b)
  const bend = s.bend ?? 0
  return { x: (a.x + b.x) / 2 + n.x * bend * 2, y: (a.y + b.y) / 2 + n.y * bend * 2 }
}

/** The bend that makes the curve from a to b pass through `mid` at its middle. */
export function bendThrough(a: Vec, b: Vec, mid: Vec): number {
  const n = leftNormal(a, b)
  return (mid.x - (a.x + b.x) / 2) * n.x + (mid.y - (a.y + b.y) / 2) * n.y
}

export const isBent = (s: LinearShape) => Math.abs(s.bend ?? 0) > 0.01

const quad = (a: Vec, c: Vec, b: Vec, t: number): Vec => {
  const u = 1 - t
  return { x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, y: u * u * a.y + 2 * u * t * c.y + t * t * b.y }
}

/** Points along the line/curve in page space: just the two ends when it's straight. */
export function sampleLinear(s: LinearShape, segments = 32): Vec[] {
  const a = linearStart(s)
  const b = linearEnd(s)
  if (!isBent(s)) return [a, b]
  const c = curveControl(s)
  return Array.from({ length: segments + 1 }, (_, i) => quad(a, c, b, i / segments))
}

/** Direction the curve arrives at its end (for the arrowhead): from the control point to the end. */
export function endTangentAngle(s: LinearShape): number {
  const b = linearEnd(s)
  const c = isBent(s) ? curveControl(s) : linearStart(s)
  return Math.atan2(b.y - c.y, b.x - c.x)
}

/**
 * Re-fit the bend after the ends moved by an affine map: the curve's old midpoint goes through
 * the same map, so stretching, mirroring and rotating all keep the curve's shape.
 */
export function mapLinear(s: LinearShape, map: (p: Vec) => Vec): LinearShape {
  const a = map(linearStart(s))
  const b = map(linearEnd(s))
  const next: LinearShape = { ...s, x: a.x, y: a.y, end: { x: b.x - a.x, y: b.y - a.y } }
  if (isBent(s)) next.bend = bendThrough(a, b, map(curveMidpoint(s)))
  return next
}
