import { getTextLayout } from './geometry'
import type { Vec } from './math'
import { isHtmlShape, type EraseMask, type Shape } from './types'

/*
 * The brush eraser on things that can't be cut into pieces: text, stickers and text boxes,
 * pictures, videos, embeds and link cards. What the eraser passed over is kept as a mask on the
 * object (`erased`): areas in the object's own frame, as fractions of its width and height
 * (unturned, unmirrored). The object itself is unchanged (its text stays editable, its paper,
 * styles and picture stay as they were); it's drawn clipped to everything outside the mask,
 * exactly the same way everywhere (the live HTML, the canvas, PNG and SVG exports). The mask
 * moves, turns, mirrors and stretches with the object.
 */

/** Objects the eraser masks instead of cutting. */
export const isMaskable = (s: Shape) => isHtmlShape(s) || s.type === 'text'

/** An object's own frame: its box before turning and mirroring (page units). */
export interface MaskFrame {
  x: number
  y: number
  w: number
  h: number
  rotation: number
  flipX: boolean
  flipY: boolean
}

export function maskFrameOf(s: Shape): MaskFrame | null {
  if (isHtmlShape(s)) return { x: s.x, y: s.y, w: s.w, h: s.h, rotation: s.rotation ?? 0, flipX: !!s.flipX, flipY: !!s.flipY }
  if (s.type === 'text') {
    const l = getTextLayout(s)
    return { x: s.x, y: s.y, w: l.width, h: l.height, rotation: s.rotation ?? 0, flipX: !!s.flipX, flipY: !!s.flipY }
  }
  return null
}

/** A page point in the frame's own fractions (0–1 across its width and height). */
export function toFrame(f: MaskFrame, p: Vec): Vec {
  let x = p.x
  let y = p.y
  if (f.rotation) {
    const cx = f.x + f.w / 2
    const cy = f.y + f.h / 2
    const c = Math.cos(-f.rotation)
    const s = Math.sin(-f.rotation)
    const dx = x - cx
    const dy = y - cy
    x = cx + dx * c - dy * s
    y = cy + dx * s + dy * c
  }
  let u = (x - f.x) / (f.w || 1)
  let v = (y - f.y) / (f.h || 1)
  if (f.flipX) u = 1 - u
  if (f.flipY) v = 1 - v
  return { x: u, y: v }
}

/**
 * Room kept around the object (page units) so what's drawn just outside its box (a sticker's
 * shadow, its pin) isn't clipped away; the eraser erases there too when it reaches past the edge.
 */
export const MASK_MARGIN = 48

const cache = new WeakMap<EraseMask, Map<string, string>>()

/**
 * The clip path that shows everything but the erased areas, in the frame's own coordinates
 * offset by (ox, oy): the box (with its margin) and each erased area as a sub-path, to be used
 * with the even-odd rule (erased areas are cut out, islands inside them come back).
 */
export function maskClipD(erased: EraseMask, w: number, h: number, ox = 0, oy = 0): string {
  const key = `${w}|${h}|${ox}|${oy}`
  let byKey = cache.get(erased)
  const hit = byKey?.get(key)
  if (hit) return hit
  const m = MASK_MARGIN
  const r = (n: number) => Math.round(n * 100) / 100
  let d = `M${r(ox - m)} ${r(oy - m)}H${r(ox + w + m)}V${r(oy + h + m)}H${r(ox - m)}Z`
  for (const poly of erased) {
    for (const ring of poly) {
      if (ring.length < 3) continue
      d += `M${r(ox + ring[0][0] * w)} ${r(oy + ring[0][1] * h)}`
      for (let i = 1; i < ring.length; i++) d += `L${r(ox + ring[i][0] * w)} ${r(oy + ring[i][1] * h)}`
      d += 'Z'
    }
  }
  if (!byKey) cache.set(erased, (byKey = new Map()))
  byKey.set(key, d)
  return d
}

/** The object's clip path (see maskClipD) in its frame, or null when nothing of it is erased. */
export function shapeClipD(s: Shape, ox = 0, oy = 0): string | null {
  if (!('erased' in s) || !s.erased?.length) return null
  const f = maskFrameOf(s)
  return f ? maskClipD(s.erased, f.w, f.h, ox, oy) : null
}
