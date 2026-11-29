import { scaleCorners } from './paths'
import { boxCenter, getLocalBox, getTextLayout, scaleStroke } from './geometry'
import { mapLinear } from './curves'
import type { Vec } from './math'
import { isRotatable, type Shape } from './types'

/*
 * Two-finger transform of the selection: move + uniform scale + rotate, defined by where two
 * fingers started (a0, b0) and where they are now (a, b). Like a photo under two fingers.
 */

export interface Similarity {
  /** Uniform scale factor. */
  k: number
  /** Rotation, radians, clockwise. */
  angle: number
  /** Maps page points through the transform. */
  apply: (p: Vec) => Vec
}

/** Small rotations snap to none, so a pure pinch doesn't also tilt things slightly. */
const ROTATION_SNAP = (4 * Math.PI) / 180
/** Never collapse a shape completely. */
const MIN_SCALE = 0.05

export function similarityFrom(a0: Vec, b0: Vec, a: Vec, b: Vec): Similarity {
  const d0 = { x: b0.x - a0.x, y: b0.y - a0.y }
  const d1 = { x: b.x - a.x, y: b.y - a.y }
  const k = Math.max(MIN_SCALE, Math.hypot(d1.x, d1.y) / (Math.hypot(d0.x, d0.y) || 1))
  let angle = Math.atan2(d1.y, d1.x) - Math.atan2(d0.y, d0.x)
  angle = Math.atan2(Math.sin(angle), Math.cos(angle)) // normalise to (−π, π]
  if (Math.abs(angle) < ROTATION_SNAP) angle = 0
  const m0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 }
  const m1 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const cos = Math.cos(angle) * k
  const sin = Math.sin(angle) * k
  const apply = (p: Vec): Vec => {
    const dx = p.x - m0.x
    const dy = p.y - m0.y
    return { x: m1.x + dx * cos - dy * sin, y: m1.y + dx * sin + dy * cos }
  }
  return { k, angle, apply }
}

/**
 * Apply a similarity transform to a shape (from its state when the gesture started). Lines
 * get thicker or thinner with the scale, so a drawing keeps its proportions.
 */
export function transformShape(s: Shape, t: Similarity): Shape {
  return s.type === 'text' ? transformGeometry(s, t) : scaleStroke(transformGeometry(s, t), t.k)
}

function transformGeometry(s: Shape, t: Similarity): Shape {
  const { k, angle, apply } = t
  const cos = Math.cos(angle) * k
  const sin = Math.sin(angle) * k
  const turn = (x: number, y: number) => ({ x: x * cos - y * sin, y: x * sin + y * cos })

  switch (s.type) {
    case 'draw':
    case 'highlight':
    case 'fill': {
      const o = apply({ x: s.x, y: s.y })
      const points = s.points.slice()
      for (let i = 0; i < points.length; i += 2) {
        const p = turn(points[i], points[i + 1])
        points[i] = p.x
        points[i + 1] = p.y
      }
      return { ...s, x: o.x, y: o.y, points }
    }
    case 'line':
    case 'arrow':
      return mapLinear(s, apply)
  }
  if (!isRotatable(s)) return s
  const c = apply(boxCenter(getLocalBox(s)))
  const rotation = (s.rotation ?? 0) + angle
  if (s.type === 'text') {
    const fontSize = Math.max(4, s.fontSize * k)
    const next = { ...s, fontSize, w: Math.max(fontSize, s.w * k), rotation }
    const l = getTextLayout(next)
    return { ...next, x: c.x - l.width / 2, y: c.y - l.height / 2 }
  }
  const w = Math.max(8, s.w * k)
  const h = Math.max(8, s.h * k)
  const box = { w, h, rotation, x: c.x - w / 2, y: c.y - h / 2 }
  // Notes and shapes size their text automatically, so it follows the new box by itself.
  if (s.type === 'geo') return scaleCorners({ ...s, ...box }, k)
  return { ...s, ...box }
}
