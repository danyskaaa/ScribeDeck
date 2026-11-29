import { Font, Glyph, Path } from 'opentype.js'
import polygonClipping, { type Polygon } from 'polygon-clipping'
import { METRICS, type GlyphStroke } from './glyphSet'

/*
 * Turning drawn glyphs into a real font. Each pen stroke (a centre line with a width at every
 * point) becomes filled outlines, the shape the ink covers: round dabs at its points joined by
 * the band between them, merged into clean contours (holes kept: an «о», a «В»). The contours
 * are placed on the baseline as drawn (font units, y up), shifted so the ink starts one side
 * bearing in, and given an advance of ink width + two side bearings. opentype.js then writes
 * an OpenType font (CFF outlines) out of them.
 */

type Pt = [number, number]

/** Fewer points along a stroke (Ramer–Douglas–Peucker, `tol` font units), keeping the widths. */
function simplify(pts: { x: number; y: number; w: number }[], tol: number) {
  if (pts.length <= 2) return pts
  const keep = new Uint8Array(pts.length)
  keep[0] = keep[pts.length - 1] = 1
  const stack: [number, number][] = [[0, pts.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    const A = pts[a]
    const B = pts[b]
    const dx = B.x - A.x
    const dy = B.y - A.y
    const len = Math.hypot(dx, dy) || 1
    let far = -1
    let farD = 0
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i].x - A.x) * dy - (pts[i].y - A.y) * dx) / len
      // A width change matters too (a pressure swell).
      const dw = Math.abs(pts[i].w - (A.w + ((B.w - A.w) * (i - a)) / (b - a)))
      if (Math.max(d, dw) > farD) {
        farD = Math.max(d, dw)
        far = i
      }
    }
    if (far >= 0 && farD > tol) {
      keep[far] = 1
      stack.push([a, far], [far, b])
    }
  }
  return pts.filter((_, i) => keep[i])
}

const circle = (x: number, y: number, r: number, n = 14): Polygon => [
  Array.from({ length: n + 1 }, (_, i) => {
    const a = ((i % n) / n) * Math.PI * 2
    return [x + Math.cos(a) * r, y + Math.sin(a) * r] as Pt
  }),
]

/** Signed area of a ring (positive: counter-clockwise, y up). */
const ringArea = (r: readonly Pt[]) => {
  let a = 0
  for (let i = 0; i < r.length; i++) {
    const p = r[i]
    const q = r[(i + 1) % r.length]
    a += p[0] * q[1] - q[0] * p[1]
  }
  return a / 2
}

/** A clean ring: finite points, no repeats in a row, no closing repeat, at least 3 points and some area. */
function cleanRing(ring: readonly Pt[]): Pt[] | null {
  const out: Pt[] = []
  for (const p of ring) {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null
    const last = out[out.length - 1]
    if (!last || Math.abs(last[0] - p[0]) > 1e-6 || Math.abs(last[1] - p[1]) > 1e-6) out.push([p[0], p[1]])
  }
  while (out.length > 1 && Math.abs(out[0][0] - out[out.length - 1][0]) < 1e-6 && Math.abs(out[0][1] - out[out.length - 1][1]) < 1e-6) out.pop()
  return out.length >= 3 && Math.abs(ringArea(out)) > 0.5 ? out : null
}

/** Outer rings counter-clockwise, holes clockwise: what the nonzero fill rule fonts use needs. */
function oriented(polys: readonly (readonly (readonly Pt[])[])[]): Pt[][] {
  const out: Pt[][] = []
  for (const poly of polys) {
    poly.forEach((ring, i) => {
      const r = cleanRing(ring)
      if (!r) return
      const outer = i === 0
      if (ringArea(r) > 0 !== outer) r.reverse()
      out.push(r)
    })
  }
  return out
}

const snap = (polys: readonly Polygon[], grid: number): Polygon[] =>
  polys.map((poly) => poly.map((ring) => ring.map(([x, y]) => [Math.round(x / grid) * grid, Math.round(y / grid) * grid] as Pt)))

/**
 * Merge overlapping polygons into clean outlines (outer rings and holes, `oriented`). The
 * boolean union can fail on nearly coincident points ("Unable to complete output ring"): it's
 * tried again with the points snapped to a coarser grid, and failing that the pieces are kept
 * as they are, each as its own outer ring, which fills exactly the same under the nonzero rule
 * (only more contours). Never throws.
 */
export function mergeOutlines(polys: readonly Polygon[]): Pt[][] {
  if (!polys.length) return []
  for (const grid of [0.01, 0.5, 2]) {
    try {
      const snapped = snap(polys, grid)
      return oriented(polygonClipping.union(snapped[0], ...snapped.slice(1)))
    } catch {
      /* try a coarser grid, then the plain pieces */
    }
  }
  return oriented(polys.map((poly) => [poly[0]]))
}

/** The ink of one stroke as polygons: a round dab at each point, and the band between them. */
function strokePieces(s: GlyphStroke): Polygon[] {
  const raw = []
  for (let i = 0; i + 1 < s.points.length; i += 2) {
    const x = s.points[i]
    const y = s.points[i + 1]
    if (Number.isFinite(x) && Number.isFinite(y)) raw.push({ x, y, w: Math.max(4, Number.isFinite(s.widths[i / 2]) ? s.widths[i / 2] : 40) })
  }
  if (!raw.length) return []
  // Points closer than this add nothing but near-coincident edges (and micro-loops).
  const pts = simplify(raw, 2.5).filter((p, i, a) => i === 0 || Math.hypot(p.x - a[i - 1].x, p.y - a[i - 1].y) >= 1)
  const parts: Polygon[] = pts.map((p) => circle(p.x, p.y, p.w / 2))
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    if (len < 1) continue
    const nx = -(b.y - a.y) / len
    const ny = (b.x - a.x) / len
    const ra = a.w / 2
    const rb = b.w / 2
    parts.push([
      [
        [a.x + nx * ra, a.y + ny * ra],
        [b.x + nx * rb, b.y + ny * rb],
        [b.x - nx * rb, b.y - ny * rb],
        [a.x - nx * ra, a.y - ny * ra],
        [a.x + nx * ra, a.y + ny * ra],
      ],
    ])
  }
  return parts
}

/**
 * The ink of `strokes` as closed contours (font units): outer rings counter-clockwise, holes
 * clockwise (so they fill right under the nonzero rule fonts use). Each stroke is merged on its
 * own first, then the strokes together (crossing strokes, a «#», a «Ж»); every merge falls back
 * safely (mergeOutlines), so this never fails. Empty for no ink.
 */
export function strokesToContours(strokes: readonly GlyphStroke[]): Pt[][] {
  const perStroke = strokes.map((s) => mergeOutlines(strokePieces(s))).filter((c) => c.length)
  if (!perStroke.length) return []
  if (perStroke.length === 1) return perStroke[0]
  // Back to polygons (each outer ring with the holes after it) to merge the strokes together.
  const polys: Polygon[] = []
  for (const contours of perStroke) {
    for (const r of contours) {
      const closed = [...r, r[0]]
      if (ringArea(r) > 0) polys.push([closed])
      else polys[polys.length - 1]?.push(closed)
    }
  }
  return mergeOutlines(polys)
}

/** One drawn character, ready to compile: its contours (from strokesToContours). */
export interface CompiledGlyph {
  char: string
  contours: Pt[][]
}

/** The glyph's placement: its ink's horizontal extent → shift and advance width. */
export function glyphMetrics(contours: readonly Pt[][]): { shift: number; advance: number } {
  let lo = Infinity
  let hi = -Infinity
  for (const r of contours) for (const [x] of r) {
    lo = Math.min(lo, x)
    hi = Math.max(hi, x)
  }
  if (!Number.isFinite(lo)) return { shift: 0, advance: METRICS.spaceWidth }
  return { shift: METRICS.sideBearing - lo, advance: Math.round(hi - lo + 2 * METRICS.sideBearing) }
}

/**
 * Compile drawn glyphs into an OpenType font (its bytes). `name`: the family name. A glyph that
 * still can't be made (it shouldn't happen) is left out and listed in `skipped`, rather than
 * failing the whole font.
 */
export function buildFont(name: string, glyphs: readonly CompiledGlyph[], skipped: string[] = []): ArrayBuffer {
  const notdef = new Glyph({ name: '.notdef', unicode: 0, advanceWidth: 500, path: new Path() })
  const space = new Glyph({ name: 'space', unicode: 32, advanceWidth: METRICS.spaceWidth, path: new Path() })
  const out: Glyph[] = [notdef, space]
  const used = new Set<number>([32])
  for (const g of glyphs) {
    const code = g.char.codePointAt(0)!
    if (used.has(code) || !g.contours.length) continue
    try {
      const rings = g.contours.map((r) => cleanRing(r)).filter((r): r is Pt[] => !!r)
      if (!rings.length) throw new Error('no outline')
      const { shift, advance } = glyphMetrics(rings)
      if (!Number.isFinite(shift) || !Number.isFinite(advance) || advance <= 0) throw new Error('bad metrics')
      const path = new Path()
      for (const ring of rings) {
        ring.forEach(([x, y], i) => {
          const X = Math.round(x + shift)
          const Y = Math.round(y)
          if (i) path.lineTo(X, Y)
          else path.moveTo(X, Y)
        })
        path.close()
      }
      out.push(new Glyph({ name: `uni${code.toString(16).toUpperCase().padStart(4, '0')}`, unicode: code, advanceWidth: advance, path }))
      used.add(code)
    } catch {
      skipped.push(g.char)
    }
  }
  const family = name.trim() || 'My handwriting'
  const font = new Font({
    familyName: family,
    styleName: 'Regular',
    unitsPerEm: METRICS.unitsPerEm,
    ascender: METRICS.ascender,
    descender: METRICS.descender,
    glyphs: out,
  })
  return font.toArrayBuffer()
}
