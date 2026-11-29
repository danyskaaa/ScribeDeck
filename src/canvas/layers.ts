import { getBounds } from './geometry'
import { boxesOverlap, type Box } from './math'
import { isHtmlShape, type HtmlShape, type Shape } from './types'

/*
 * Stacking HTML shapes (notes, media, embeds) with canvas-drawn shapes.
 *
 * Canvas shapes all live in one <canvas>, so HTML shapes can only sit under it or over it.
 * Each HTML shape goes:
 *   - OVER the canvas if no canvas shape created after it overlaps it (the usual case for
 *     something new: a fresh note or photo lands on top of older ink), or
 *   - UNDER the canvas if a newer canvas shape overlaps it (ink drawn over a note stays
 *     visible on top of it).
 * This matches the true z-order whenever a shape isn't sandwiched between overlapping canvas
 * shapes, which covers normal use. Among themselves, HTML shapes keep document order.
 */

export interface HtmlLayers {
  under: HtmlShape[]
  over: HtmlShape[]
}

export function splitHtmlLayers(shapes: readonly Shape[]): HtmlLayers {
  const under: HtmlShape[] = []
  const over: HtmlShape[] = []
  const newerCanvas: Box[] = []
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i]
    if (!isHtmlShape(s)) {
      newerCanvas.push(getBounds(s))
      continue
    }
    const b = getBounds(s)
    ;(newerCanvas.some((c) => boxesOverlap(c, b)) ? under : over).push(s)
  }
  return { under: under.reverse(), over: over.reverse() }
}
