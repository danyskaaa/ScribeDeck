import { drawHtmlShapeFallback, drawShape, type DrawContext } from './draw'
import type { Editor } from './editor'
import { getBounds } from './geometry'
import { splitHtmlLayers } from './layers'
import { boxesOverlap, type Vec } from './math'
import { CANVAS_BACKGROUND } from './palette'
import type { PointerKind } from './tools/types'
import { isHtmlShape, type Shape } from './types'

/*
 * The eyedropper's magnifier: a round lens above the pointer (where a finger or pen doesn't
 * cover it) showing the pixels around the point enlarged, with the one being sampled outlined
 * in the middle and a thick ring in the colour the eyedropper will take. It pops open from the
 * pointer and shrinks back into it when lifted.
 */

export interface Loupe {
  /** Screen point under the pointer (CSS px) and the page point there. */
  screen: Vec
  page: Vec
  pointer: PointerKind
  openedAt: number
  /** Set once lifted: it's closing (animating away). */
  closingAt: number | null
}

/** Lens radius (CSS px). */
export const LOUPE_RADIUS = 58
/** Pixels across the lens (odd, so one sits in the middle). */
const CELLS = 15
const OPEN_MS = 200
const CLOSE_MS = 140

// ---------- what's under the point ----------

let scratch: HTMLCanvasElement | null = null
const images = new Map<string, HTMLImageElement | 'loading' | 'failed'>()

/** Images for the lens, loaded once (the lens redraws when one arrives). */
function imagesFor(shapes: readonly Shape[], editor: Editor): Map<string, CanvasImageSource> {
  const out = new Map<string, CanvasImageSource>()
  for (const s of shapes) {
    if (s.type !== 'image') continue
    const have = images.get(s.src)
    if (have instanceof HTMLImageElement) out.set(s.src, have)
    else if (!have) {
      images.set(s.src, 'loading')
      const img = new Image()
      img.onload = () => {
        images.set(s.src, img)
        editor.requestRender()
      }
      img.onerror = () => images.set(s.src, 'failed')
      img.src = s.src
    }
  }
  return out
}

const hex2 = (n: number) => n.toString(16).padStart(2, '0')

/**
 * Draw the screen pixels around `screen` (CELLS × CELLS of them, one per CSS pixel) the way the
 * canvas shows them, and read the middle one. Null outside a browser.
 */
export function sampleScene(editor: Editor, screen: Vec): { cells: HTMLCanvasElement; hex: string | null } | null {
  if (typeof document === 'undefined') return null
  scratch ??= document.createElement('canvas')
  const c = scratch
  c.width = CELLS
  c.height = CELLS
  const ctx = c.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  const dc: DrawContext = editor.drawContext
  const half = Math.floor(CELLS / 2)
  const x0 = Math.floor(screen.x) - half
  const y0 = Math.floor(screen.y) - half
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.fillStyle = dc.dark ? CANVAS_BACKGROUND.dark : CANVAS_BACKGROUND.light
  ctx.fillRect(0, 0, CELLS, CELLS)
  const m = editor.cameraMatrix()
  ctx.setTransform(m[0], m[1], m[2], m[3], m[4] - x0, m[5] - y0)
  const area = editor.screenBoxToPage({ x: x0, y: y0, w: CELLS, h: CELLS })
  const shapes = editor.store.getAll().filter((s) => boxesOverlap(getBounds(s), area))
  // Same stacking as on screen: HTML shapes under the canvas, canvas shapes, HTML shapes over.
  const layers = splitHtmlLayers(shapes)
  const imgs = imagesFor(shapes, editor)
  for (const s of layers.under) drawHtmlShapeFallback(ctx, s, dc, imgs)
  for (const s of shapes) if (!isHtmlShape(s)) drawShape(ctx, s, dc)
  for (const s of layers.over) drawHtmlShapeFallback(ctx, s, dc, imgs)
  let hex: string | null = null
  try {
    const [r, g, b] = ctx.getImageData(half, half, 1, 1).data
    hex = `#${hex2(r)}${hex2(g)}${hex2(b)}`
  } catch {
    // An image from another site taints the canvas: its pixels can't be read.
  }
  return { cells: c, hex }
}

// ---------- drawing the lens ----------

const easeOutBack = (t: number) => {
  const c = 1.6
  return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2
}
const easeIn = (t: number) => t * t

/**
 * Draw the lens on the overlay (screen space, CSS px). Returns whether it's still animating
 * (the renderer keeps drawing frames), or 'done' once it has closed.
 */
export function drawLoupe(ctx: CanvasRenderingContext2D, editor: Editor, loupe: Loupe, view: { w: number; h: number }): boolean | 'done' {
  const now = performance.now()
  let k: number
  let animating: boolean
  if (loupe.closingAt !== null) {
    const t = Math.min(1, (now - loupe.closingAt) / CLOSE_MS)
    if (t >= 1) return 'done'
    k = 1 - easeIn(t)
    animating = true
  } else {
    const t = Math.min(1, (now - loupe.openedAt) / OPEN_MS)
    k = easeOutBack(t)
    animating = t < 1
  }
  const R = LOUPE_RADIUS
  const p = loupe.screen
  // Above the point, clear of the finger; below it near the top edge; always on screen.
  const lift = R + (loupe.pointer === 'touch' ? 56 : 34)
  const above = p.y - lift >= R + 8
  const target = {
    x: Math.min(Math.max(p.x, R + 8), Math.max(R + 8, view.w - R - 8)),
    y: above ? p.y - lift : p.y + lift,
  }
  // It grows out of the point under the pointer and travels to its place.
  const centre = { x: p.x + (target.x - p.x) * Math.min(1, k), y: p.y + (target.y - p.y) * Math.min(1, k) }
  const sample = sampleScene(editor, p)
  const ring = editor.eyedropperPreview(loupe.page, loupe.pointer, sample?.hex ?? null)

  ctx.save()
  ctx.translate(centre.x, centre.y)
  ctx.scale(Math.max(0.01, k), Math.max(0.01, k))
  ctx.globalAlpha = Math.min(1, k * 1.5)
  // Shadow under the lens.
  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.3)'
  ctx.shadowBlur = 14
  ctx.shadowOffsetY = 3
  ctx.beginPath()
  ctx.arc(0, 0, R + 7, 0, Math.PI * 2)
  ctx.fillStyle = '#fff'
  ctx.fill()
  ctx.restore()
  // The enlarged pixels, crisp.
  ctx.save()
  ctx.beginPath()
  ctx.arc(0, 0, R, 0, Math.PI * 2)
  ctx.clip()
  const cell = (2 * R) / CELLS
  if (sample) {
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(sample.cells, -R, -R, 2 * R, 2 * R)
  } else {
    ctx.fillStyle = '#ddd'
    ctx.fillRect(-R, -R, 2 * R, 2 * R)
  }
  // A faint pixel grid.
  ctx.beginPath()
  for (let i = 1; i < CELLS; i++) {
    const v = -R + i * cell
    ctx.moveTo(v, -R)
    ctx.lineTo(v, R)
    ctx.moveTo(-R, v)
    ctx.lineTo(R, v)
  }
  ctx.strokeStyle = 'rgba(128, 128, 128, 0.18)'
  ctx.lineWidth = 0.5
  ctx.stroke()
  // The sampled pixel: outlined in black and white so it shows on anything.
  const h = cell / 2
  ctx.lineWidth = 2
  ctx.strokeStyle = '#000'
  ctx.strokeRect(-h - 1, -h - 1, cell + 2, cell + 2)
  ctx.lineWidth = 1
  ctx.strokeStyle = '#fff'
  ctx.strokeRect(-h, -h, cell, cell)
  ctx.restore()
  // The colour ring: what the eyedropper takes if lifted here (dashed grey: nothing).
  ctx.beginPath()
  ctx.arc(0, 0, R + 4, 0, Math.PI * 2)
  ctx.lineWidth = 8
  if (ring) {
    ctx.strokeStyle = ring
    ctx.stroke()
  } else {
    ctx.strokeStyle = '#fff'
    ctx.stroke()
    ctx.setLineDash([5, 5])
    ctx.lineWidth = 3
    ctx.strokeStyle = 'rgba(128, 128, 128, 0.7)'
    ctx.stroke()
    ctx.setLineDash([])
  }
  // Thin edges on both sides of the ring, for contrast with any colour.
  ctx.lineWidth = 1
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)'
  ctx.beginPath()
  ctx.arc(0, 0, R + 8.5, 0, Math.PI * 2)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(0, 0, R, 0, Math.PI * 2)
  ctx.stroke()
  // The colour's value, on a pill under the lens.
  if (ring) {
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace'
    const label = ring.toUpperCase()
    const tw = ctx.measureText(label).width
    const py = R + 22
    ctx.beginPath()
    ctx.roundRect(-tw / 2 - 8, py - 9, tw + 16, 18, 9)
    ctx.fillStyle = 'rgba(20, 20, 22, 0.82)'
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, 0, py + 0.5)
  }
  ctx.restore()
  return animating
}
