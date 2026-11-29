import polygonClipping, { type MultiPolygon } from 'polygon-clipping'
import { evenOddRegion, geoAsFill, geoLabelAsText, ringsToFill } from './erase'
import { fillRings, getBounds } from './geometry'
import type { Vec } from './math'
import { geoDrawnLines } from './paths'
import { createId, type DrawShape, type FillShape, type Shape, type TextShape } from './types'

/*
 * Vector boolean operations, as in CorelDRAW, on the selected closed objects: shapes, filled
 * regions (paint-bucket fills, shapes the eraser cut) and closed pen loops. Each is taken as
 * the area it encloses, exactly as drawn. The result is one filled region (compound when it has
 * separate parts or holes), with the look of the object it's built on:
 *  - weld: everything any of them covers, as one outline;
 *  - back minus front: the bottom one, with what the others cover cut away;
 *  - front minus back: the top one, with what the others cover cut away;
 *  - intersect: only what all of them cover;
 *  - exclude (simplify): what an odd number of them cover; where they overlap, a hole.
 * Text, stickers, pictures, lines and open strokes aren't taken.
 */

export type BooleanOp = 'weld' | 'backMinusFront' | 'frontMinusBack' | 'intersect' | 'exclude'

interface Operand {
  shape: Shape
  region: MultiPolygon
  /** How the result looks when it's built on this one (a filled region, without its geometry). */
  look: Omit<FillShape, 'x' | 'y' | 'points' | 'breaks'>
  /** What survives it besides its area (a shape's label, as text). */
  extras: TextShape[]
}

const ring = (pts: readonly Vec[]): [number, number][] => {
  const r = pts.map((p) => [p.x, p.y] as [number, number])
  if (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1])) r.push([...r[0]] as [number, number])
  return r
}

/** Is a pen stroke a closed loop (its ends meeting, enclosing an area)? Its points, if so. */
function closedLoop(s: DrawShape): Vec[] | null {
  if (s.points.length < 8) return null
  const pts: Vec[] = []
  for (let i = 0; i < s.points.length; i += 2) pts.push({ x: s.x + s.points[i], y: s.y + s.points[i + 1] })
  const b = getBounds(s)
  const gap = Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y)
  if (gap > Math.hypot(b.w, b.h) * 0.15 || Math.min(b.w, b.h) < 2) return null
  return pts
}

/** A selected object as an area for a boolean operation, or null when it isn't one. */
export function booleanOperand(s: Shape, dark = false): Operand | null {
  if (s.type === 'geo') {
    const outline = geoDrawnLines(s).outline
    if (outline.length < 3) return null
    const filled = geoAsFill(s)
    const label = geoLabelAsText(s, dark)
    // An unfilled shape: its outline only (the region's fill is see-through).
    const look = filled
      ? strip(filled)
      : {
          id: s.id,
          type: 'fill' as const,
          style: { ...s.style, fill: 'solid' as const },
          ...(s.noStroke ? {} : { outlineColor: s.style.color }),
          fillOpacity: 0,
          ...(s.lineOpacity !== undefined ? { lineOpacity: s.lineOpacity } : {}),
        }
    return { shape: s, region: [[ring(outline)]], look, extras: label ? [{ ...label, groupId: undefined }] : [] }
  }
  if (s.type === 'fill') {
    const rings = fillRings(s)
    if (!rings.length) return null
    return { shape: s, region: evenOddRegion(rings), look: strip(s), extras: [] }
  }
  if (s.type === 'draw') {
    const loop = closedLoop(s)
    if (!loop) return null
    const { pressures: _p, vector: _v, ...rest } = s
    void _p
    void _v
    return {
      shape: s,
      region: polygonClipping.union([[ring(loop)]] as MultiPolygon),
      look: { id: s.id, type: 'fill', style: { ...rest.style, fill: 'solid', dash: rest.style.dash }, outlineColor: s.style.color, fillOpacity: 0 },
      extras: [],
    }
  }
  return null
}

/** A filled region's look without its geometry. */
function strip(f: FillShape): Operand['look'] {
  const { x: _x, y: _y, points: _p, breaks: _b, ...look } = f
  void _x
  void _y
  void _p
  void _b
  return look
}

/** Could a boolean operation take this object (cheap: for enabling the buttons)? */
export const isBooleanOperand = (s: Shape) => s.type === 'geo' || s.type === 'fill' || (s.type === 'draw' && closedLoop(s) !== null)

/** The selected objects (bottom to top) that a boolean operation can take. */
export function booleanOperands(shapes: readonly Shape[], dark = false): Operand[] {
  return shapes.map((s) => booleanOperand(s, dark)).filter((o): o is Operand => o !== null)
}

const unionAll = (rs: MultiPolygon[]): MultiPolygon => (rs.length > 1 ? polygonClipping.union(rs[0], ...rs.slice(1)) : (rs[0] ?? []))

/**
 * Apply `op` to `operands` (bottom to top; at least two). The new region (null when nothing is
 * left, e.g. shapes that don't overlap, intersected), what it replaces, and what's kept beside
 * it (labels as text).
 */
export function applyBoolean(op: BooleanOp, operands: readonly Operand[]): { result: FillShape | null; replaces: string[]; extras: TextShape[] } {
  const regions = operands.map((o) => o.region)
  let area: MultiPolygon
  let base: Operand
  switch (op) {
    case 'weld':
      area = unionAll(regions)
      base = operands[0]
      break
    case 'intersect':
      area = polygonClipping.intersection(regions[0], ...regions.slice(1))
      base = operands[0]
      break
    case 'exclude':
      area = polygonClipping.xor(regions[0], ...regions.slice(1))
      base = operands[0]
      break
    case 'backMinusFront':
      area = polygonClipping.difference(regions[0], unionAll(regions.slice(1)))
      base = operands[0]
      break
    case 'frontMinusBack':
      area = polygonClipping.difference(regions[regions.length - 1], unionAll(regions.slice(0, -1)))
      base = operands[operands.length - 1]
      break
  }
  const rings: Vec[][] = []
  for (const poly of area) {
    for (const r of poly) {
      const pts = r.slice(0, -1).map(([x, y]) => ({ x, y }))
      if (pts.length >= 3) rings.push(pts)
    }
  }
  const extras = operands.flatMap((o) => o.extras)
  const replaces = operands.map((o) => o.shape.id)
  if (!rings.length) return { result: null, replaces, extras }
  const result: FillShape = { ...base.look, id: createId(), groupId: undefined, ...ringsToFill(rings) }
  return { result, replaces, extras }
}

