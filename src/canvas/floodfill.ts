import { getStrokeWidth } from './geometry'
import type { Box, Vec } from './math'
import { getShapePaths } from './paths'
import type { Shape } from './types'

/*
 * Paint-bucket flood fill for areas enclosed by strokes. The strokes in view are drawn into an
 * offscreen raster as walls (a little thicker than they are, so small gaps in hand-drawn lines
 * still close), the area around the tapped point is flooded, and its outline is traced back
 * into page-space rings (outer boundary and holes, for an even-odd fill).
 *
 * The raster steps (`floodMask`, `traceRings`) are pure, so they're testable without a DOM.
 */

/** Longest raster side, in pixels: plenty for a smooth outline, cheap to flood. */
const MAX_RASTER = 1400
/** Gaps up to about this wide (screen px) in a hand-drawn outline still count as closed. */
const GAP_PX = 3

export interface FillRegion {
  /** Rings in page space (first is usually the outer boundary). */
  rings: Vec[][]
  bounds: Box
  /** Filled area, page units². */
  area: number
}

/**
 * Flood the walls raster `walls` (non-zero = wall) from `seed`. Returns the filled pixels, or
 * null when the seed is on a wall or the flood reaches the raster's edge (the area isn't closed).
 */
export function floodMask(walls: Uint8Array, w: number, h: number, seed: { x: number; y: number }): Uint8Array | null {
  const sx = Math.floor(seed.x)
  const sy = Math.floor(seed.y)
  if (sx < 0 || sy < 0 || sx >= w || sy >= h || walls[sy * w + sx]) return null
  const mask = new Uint8Array(w * h)
  const stack = [sy * w + sx]
  mask[sy * w + sx] = 1
  while (stack.length) {
    const i = stack.pop()!
    const x = i % w
    const y = (i - x) / w
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) return null // leaked out
    for (const j of [i - 1, i + 1, i - w, i + w]) {
      if (!mask[j] && !walls[j]) {
        mask[j] = 1
        stack.push(j)
      }
    }
  }
  return mask
}

/**
 * The area enclosed around `seed`, reaching right into its corners. The flood itself runs
 * against the thickened walls (`walls`), so small gaps don't leak, but those also plug sharp
 * corners and narrow wedges. So it then spreads on (up to `reach` px) through every pixel that
 * isn't real ink (`ink`) and isn't outside: "outside" being what's reachable from the edge of
 * the raster past the thickened walls. That fills corner tips without leaking out through the
 * gaps the thick walls bridged.
 */
export function fillEnclosed(walls: Uint8Array, ink: Uint8Array, w: number, h: number, seed: Vec, reach: number): Uint8Array | null {
  const mask = floodMask(walls, w, h, seed)
  if (!mask) return null
  // Outside: flood from the raster's border over everything that isn't a (thick) wall.
  const outside = new Uint8Array(w * h)
  const stack: number[] = []
  const push = (i: number) => {
    if (!outside[i] && !walls[i]) {
      outside[i] = 1
      stack.push(i)
    }
  }
  for (let x = 0; x < w; x++) {
    push(x)
    push((h - 1) * w + x)
  }
  for (let y = 0; y < h; y++) {
    push(y * w)
    push(y * w + w - 1)
  }
  while (stack.length) {
    const i = stack.pop()!
    const x = i % w
    if (x > 0) push(i - 1)
    if (x < w - 1) push(i + 1)
    if (i >= w) push(i - w)
    if (i < w * (h - 1)) push(i + w)
  }
  // Spread from the flooded area, breadth-first (8-neighbour, so wedges fill evenly).
  let frontier: number[] = []
  for (let i = 0; i < mask.length; i++) if (mask[i]) frontier.push(i)
  for (let step = 0; step < reach && frontier.length; step++) {
    const next: number[] = []
    for (const i of frontier) {
      const x = i % w
      for (const dy of [-w, 0, w]) {
        for (const dx of [-1, 0, 1]) {
          if ((dx === -1 && x === 0) || (dx === 1 && x === w - 1)) continue
          const j = i + dy + dx
          if (j < 0 || j >= mask.length || mask[j] || ink[j] || outside[j]) continue
          mask[j] = 1
          next.push(j)
        }
      }
    }
    frontier = next
  }
  return mask
}

/** Grow the mask by `r` pixels into wall pixels only (so the fill tucks under its strokes). */
export function growIntoWalls(mask: Uint8Array, walls: Uint8Array, w: number, h: number, r: number) {
  let cur = mask
  for (let k = 0; k < r; k++) {
    const next = cur.slice()
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x
        if (cur[i] || !walls[i]) continue
        if (cur[i - 1] || cur[i + 1] || cur[i - w] || cur[i + w]) next[i] = 1
      }
    }
    cur = next
  }
  return cur
}

/**
 * Outline of the mask as closed rings (marching squares through pixel centres), in pixel
 * coordinates. Outer boundaries and holes alike; even-odd filling sorts them out.
 */
export function traceRings(mask: Uint8Array, w: number, h: number): Vec[][] {
  const at = (x: number, y: number) => (x >= 0 && y >= 0 && x < w && y < h ? mask[y * w + x] : 0)
  // Each cell between pixel centres (x, y)…(x+1, y+1), x/y from -1, emits up to two segments
  // between the midpoints of its edges. Edge ids: unique per edge so segments link up.
  const W = w + 2
  const hEdge = (x: number, y: number) => ((y + 1) * W + (x + 1)) * 2 // top edge of cell (x, y)
  const vEdge = (x: number, y: number) => ((y + 1) * W + (x + 1)) * 2 + 1 // left edge of cell (x, y)
  const edgePoint = (id: number): Vec => {
    const v = id & 1
    const c = id >> 1
    const x = (c % W) - 1
    const y = Math.floor(c / W) - 1
    return v ? { x, y: y + 0.5 } : { x: x + 0.5, y }
  }
  const links = new Map<number, number[]>()
  const link = (a: number, b: number) => {
    let la = links.get(a)
    if (!la) links.set(a, (la = []))
    la.push(b)
    let lb = links.get(b)
    if (!lb) links.set(b, (lb = []))
    lb.push(a)
  }
  for (let y = -1; y < h; y++) {
    for (let x = -1; x < w; x++) {
      const tl = at(x, y), tr = at(x + 1, y), br = at(x + 1, y + 1), bl = at(x, y + 1)
      const code = (tl << 3) | (tr << 2) | (br << 1) | bl
      if (code === 0 || code === 15) continue
      const T = hEdge(x, y), B = hEdge(x, y + 1), L = vEdge(x, y), R = vEdge(x + 1, y)
      switch (code) {
        case 1: case 14: link(L, B); break
        case 2: case 13: link(B, R); break
        case 3: case 12: link(L, R); break
        case 4: case 11: link(T, R); break
        case 6: case 9: link(T, B); break
        case 7: case 8: link(L, T); break
        // Saddles: keep diagonal pixels apart (4-connected, like the flood).
        case 5: link(T, R); link(L, B); break
        case 10: link(L, T); link(B, R); break
      }
    }
  }
  const rings: Vec[][] = []
  const seen = new Set<number>()
  for (const startId of links.keys()) {
    if (seen.has(startId)) continue
    const ring: Vec[] = []
    let prev = -1
    let cur = startId
    while (!seen.has(cur)) {
      seen.add(cur)
      ring.push(edgePoint(cur))
      const next = links.get(cur)!.find((n) => n !== prev && !seen.has(n))
      if (next === undefined) break
      prev = cur
      cur = next
    }
    if (ring.length > 2) rings.push(ring)
  }
  return rings
}

/** Ramer–Douglas–Peucker for a closed ring. */
function simplifyRing(ring: Vec[], eps: number): Vec[] {
  if (ring.length < 8) return ring
  // Split at the point farthest from the first, simplify both halves as open polylines.
  let far = 0
  let idx = 0
  ring.forEach((p, i) => {
    const d = Math.hypot(p.x - ring[0].x, p.y - ring[0].y)
    if (d > far) {
      far = d
      idx = i
    }
  })
  const half = (pts: Vec[]): Vec[] => {
    if (pts.length < 3) return pts
    const a = pts[0]
    const b = pts[pts.length - 1]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len = Math.hypot(dx, dy) || 1
    let max = 0
    let at = 0
    for (let i = 1; i < pts.length - 1; i++) {
      const d = Math.abs((pts[i].x - a.x) * dy - (pts[i].y - a.y) * dx) / len
      if (d > max) {
        max = d
        at = i
      }
    }
    if (max <= eps) return [a, b]
    return [...half(pts.slice(0, at + 1)).slice(0, -1), ...half(pts.slice(at))]
  }
  const first = half(ring.slice(0, idx + 1))
  const second = half([...ring.slice(idx), ring[0]])
  return [...first.slice(0, -1), ...second.slice(0, -1)]
}

const ringArea = (r: readonly Vec[]) => {
  let a = 0
  for (let i = 0; i < r.length; i++) {
    const p = r[i]
    const q = r[(i + 1) % r.length]
    a += p.x * q.y - q.x * p.y
  }
  return a / 2
}

/** Shapes that act as walls for the bucket: everything drawn with a line. */
const isWall = (s: Shape) =>
  s.type === 'draw' || s.type === 'highlight' || s.type === 'line' || s.type === 'arrow' || (s.type === 'geo' && !s.noStroke)

/**
 * The enclosed area around page point `seed`, bounded by the strokes of `shapes`, searched
 * within `view` (page space; normally the visible part of the canvas). Null if the point isn't
 * enclosed within the view, sits on a stroke, or there's no canvas to rasterise with.
 */
export function findEnclosedRegion(shapes: readonly Shape[], seed: Vec, view: Box, zoom: number): FillRegion | null {
  if (typeof document === 'undefined') return null
  const scale = Math.min(zoom, MAX_RASTER / Math.max(view.w, view.h, 1))
  const w = Math.max(8, Math.ceil(view.w * scale))
  const h = Math.max(8, Math.ceil(view.h * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | null
  if (!ctx || typeof Path2D === 'undefined') return null
  ctx.setTransform(scale, 0, 0, scale, -view.x * scale, -view.y * scale)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#000'
  const paths = shapes.filter(isWall).map((s) => {
    const { d, extra } = getShapePaths(s as Parameters<typeof getShapePaths>[0])
    return { width: getStrokeWidth(s), d: new Path2D(d), extra: extra ? new Path2D(extra) : null }
  })
  // Two rasters of the strokes: as drawn (the real ink), and thickened by the gap allowance
  // (in screen px) so small gaps in hand-drawn outlines close. Never thinner than ~1.5 raster px.
  const raster = (pad: number) => {
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.restore()
    for (const p of paths) {
      ctx.lineWidth = Math.max(1.5 / scale, p.width + pad)
      ctx.stroke(p.d)
      if (p.extra) ctx.stroke(p.extra)
    }
    const data = ctx.getImageData(0, 0, w, h).data
    const out = new Uint8Array(w * h)
    for (let i = 0; i < w * h; i++) out[i] = data[i * 4 + 3] > 60 ? 1 : 0
    return out
  }
  const ink = raster(0)
  const walls = raster((GAP_PX * 2) / zoom)

  const px = { x: (seed.x - view.x) * scale, y: (seed.y - view.y) * scale }
  // Reaching into corners: far enough for a ~10° wedge whose tip the thick walls plugged.
  const reach = Math.ceil(((GAP_PX * 2) * (scale / zoom)) / Math.sin((10 * Math.PI) / 180)) + 2
  const enclosed = fillEnclosed(walls, ink, w, h, px, reach)
  if (!enclosed) return null
  // Tuck the fill a little under the strokes' edges (no hairline gap from anti-aliasing).
  const mask = growIntoWalls(enclosed, ink, w, h, 2)

  const toPage = (p: Vec): Vec => ({ x: view.x + (p.x + 0.5) / scale, y: view.y + (p.y + 0.5) / scale })
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  const rings: Vec[][] = []
  for (const r of traceRings(mask, w, h)) {
    if (Math.abs(ringArea(r)) < 4) continue // single-pixel specks
    const ring = simplifyRing(r, 0.6).map(toPage)
    for (const p of ring) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y)
    }
    rings.push(ring)
  }
  if (!rings.length) return null
  let filled = 0
  for (let i = 0; i < mask.length; i++) filled += mask[i]
  return { rings, bounds: { x: minX, y: minY, w: maxX - minX, h: maxY - minY }, area: filled / (scale * scale) }
}
