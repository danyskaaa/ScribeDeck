/*
 * Chalk: the texture of the Chalk brush (a pen stroke drawn dry and grainy, like pastel or
 * chalk on paper). The stroke itself is the pen's, exactly; only its ink changes:
 *  - the body is filled with a porous grain (small speckles of paper showing through, denser in
 *    patches, as chalk catches the paper's tooth);
 *  - a thin, sparser fringe of grain along its edges makes them crumbly instead of crisp.
 * The grain is a tile, generated once per colour (and density), tiled across the page. Its
 * size on screen stays about the same as you zoom (in steps), so it never turns into a blur or
 * a moiré.
 */

/** Tile size (px) and the grain's size on screen (device px per tile px). */
const TILE = 128
const GRAIN_PX = 1.4

/** A small seeded random generator (the same grain every time). */
function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Smooth value noise on a wrapping grid of `cells` × `cells` (so the tile repeats seamlessly). */
function valueNoise(cells: number, rand: () => number) {
  const g = Array.from({ length: cells * cells }, rand)
  const at = (x: number, y: number) => g[((y % cells) + cells) % cells * cells + (((x % cells) + cells) % cells)]
  const fade = (t: number) => t * t * (3 - 2 * t)
  return (u: number, v: number) => {
    const x = u * cells
    const y = v * cells
    const x0 = Math.floor(x)
    const y0 = Math.floor(y)
    const fx = fade(x - x0)
    const fy = fade(y - y0)
    const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * fx
    const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * fx
    return a + (b - a) * fy
  }
}

/**
 * The grain's coverage (0–1) at each tile pixel, for a body (`edge` false: mostly ink, with
 * pores) or an edge fringe (sparse specks). Exported for tests.
 */
export function chalkCoverage(edge: boolean, size = TILE): Float32Array {
  const rand = rng(edge ? 0x51ed : 0xc4a1)
  const patches = valueNoise(8, rand) // where the chalk catches more or less
  const tooth = valueNoise(32, rand) // the paper's tooth
  const out = new Float32Array(size * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size
      const v = y / size
      const grain = 0.5 * tooth(u, v) + 0.3 * patches(u, v) + 0.2 * rand()
      // Body: ink almost everywhere, pores where the grain is low. Edge: specks only where high.
      const cut = edge ? 0.62 : 0.3
      const soft = 0.08
      const t = Math.min(1, Math.max(0, (grain - cut) / soft))
      out[y * size + x] = edge ? t * 0.85 : 0.55 + 0.45 * t
    }
  }
  return out
}

const masks = new Map<string, HTMLCanvasElement | OffscreenCanvas>()
/** Patterns belong to the canvas they were made for: one set per canvas (the view, an export…). */
const patterns = new WeakMap<CanvasRenderingContext2D, Map<string, CanvasPattern>>()

function makeCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    return c
  }
  return null
}

/** The grain tile (alpha only), body or edge. */
function mask(edge: boolean) {
  const key = edge ? 'edge' : 'body'
  const hit = masks.get(key)
  if (hit) return hit
  const c = makeCanvas(TILE, TILE)
  const g = c?.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
  if (!c || !g) return null
  const cov = chalkCoverage(edge)
  const img = g.createImageData(TILE, TILE)
  for (let i = 0; i < cov.length; i++) {
    img.data[i * 4 + 3] = Math.round(cov[i] * 255)
  }
  g.putImageData(img, 0, 0)
  masks.set(key, c)
  return c
}

/**
 * The chalk "paint" for `color` on `ctx`: a repeating grain pattern, scaled so a grain stays
 * about GRAIN_PX device pixels on screen at the current zoom (in powers of 2, so it only
 * changes at zoom thresholds). Null where canvases aren't available (plain colour instead).
 */
export function chalkInk(ctx: CanvasRenderingContext2D, color: string, edge = false): CanvasPattern | string {
  const m = mask(edge)
  if (!m) return color
  const key = `${edge ? 'e' : 'b'}|${color}`
  let mine = patterns.get(ctx)
  if (!mine) patterns.set(ctx, (mine = new Map()))
  let pattern = mine.get(key)
  if (!pattern) {
    const tile = makeCanvas(TILE, TILE)
    const g = tile?.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
    if (!tile || !g) return color
    g.drawImage(m as CanvasImageSource, 0, 0)
    g.globalCompositeOperation = 'source-in'
    g.fillStyle = color
    g.fillRect(0, 0, TILE, TILE)
    pattern = ctx.createPattern(tile as CanvasImageSource, 'repeat') ?? undefined
    if (!pattern) return color
    mine.set(key, pattern)
    if (mine.size > 64) mine.delete(mine.keys().next().value!)
  }
  // Grain size: undo the zoom (and pixel ratio), stepped to powers of 2.
  const m0 = ctx.getTransform?.()
  const scale = m0 ? Math.hypot(m0.a, m0.b) || 1 : 1
  const k = Math.pow(2, Math.round(Math.log2(GRAIN_PX / scale)))
  if (typeof DOMMatrix !== 'undefined') pattern.setTransform(new DOMMatrix().scale(k))
  return pattern
}

/** The fringe's width (page units) for a stroke `width` wide: the crumbly edge. */
export const chalkFringe = (width: number) => Math.max(0.8, width * 0.18)
