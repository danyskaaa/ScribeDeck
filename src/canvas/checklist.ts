import { taskStrikeProgress } from './anim'
import type { DrawContext } from './draw'
import { getBounds, getStrokeWidth } from './geometry'
import { inkCoreY } from './ink'
import { resolveColor } from './palette'
import type { Box, Vec } from './math'
import { looksLikeBox, recognizeStroke } from './recognize'
import type { DrawShape, GeoShape, Shape } from './types'

/*
 * Handwritten checklists: a small box drawn with the pen, with handwriting (pen strokes or
 * text) to its right on the same line, is a checklist item. Only writing counts: a box next to
 * a star, an arrow or a doodle stays a box (see `looksLikeWriting`). The item's writing is
 * worked out live, so words added later join it: the line beside the box and the lines that
 * continue it below (indented like it, up to the next item), or, when the item was given an
 * area of its own (dragged out right after the box snapped: `checklistZone`), whatever is
 * written in that area. Checking the box dims the item and strikes through each of its lines
 * separately (animated); unchecking brings it back.
 */

/** Is `s` a checklist box (a shape marked as one)? */
export const isChecklistBox = (s: Shape): s is GeoShape & { checklist: 'open' | 'done' } => s.type === 'geo' && !!s.checklist

/**
 * Row items: writing, i.e. text and pen strokes that aren't drawings (not shapes, notes,
 * media, and not hand-drawn squares, big closed figures or long straight lines).
 */
const isRowItem = (s: Shape, side: number) => s.type === 'text' || (s.type === 'draw' && !isDrawingStroke(s, side))

const strokeInfo = new WeakMap<DrawShape, { len: number; gap: number; box: boolean }>()

/** Length and end-to-end distance of a stroke, and whether it's a hand-drawn box (cached). */
function infoOf(s: DrawShape) {
  let info = strokeInfo.get(s)
  if (!info) {
    const p = s.points
    const n = p.length
    let len = 0
    for (let i = 2; i < n; i += 2) len += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1])
    const gap = n >= 4 ? Math.hypot(p[n - 2] - p[0], p[n - 1] - p[1]) : 0
    info = { len, gap, box: boxStrokeSide(s) !== null }
    strokeInfo.set(s, info)
  }
  return info
}

/**
 * Is pen stroke `s` a drawing rather than writing, judged beside a box of side `side`: a
 * hand-drawn square, a closed figure at least about as big as the box (a circle, a triangle),
 * or a long straight line.
 */
export function isDrawingStroke(s: DrawShape, side: number): boolean {
  if (s.points.length < 4) return false
  const { len, gap, box } = infoOf(s)
  if (box) return true
  const b = getBounds(s)
  const size = Math.max(b.w, b.h)
  if (gap <= size * 0.2 && Math.min(b.w, b.h) >= side * 0.8 && len >= size * 2.5) return true
  return gap >= side * 1.5 && len <= gap * 1.1
}

/** Something that's not writing and not a pen stroke: a shape, a note, a picture… */
const isObject = (s: Shape) => s.type !== 'text' && s.type !== 'draw' && s.type !== 'fill'

/** The box's side, for judging what's beside it. */
const sideOf = (b: Box) => Math.max(b.w, b.h)

/**
 * The handwriting on a box's line: items whose middle is level with the box (give or take),
 * starting just right of it and chained left to right while the gaps stay small.
 */
export function checklistRow(box: Box, shapes: readonly Shape[], exclude?: ReadonlySet<string>): Shape[] {
  const side = sideOf(box)
  // Level with the box: the next line down (about a line's height below) mustn't reach in.
  const top = box.y - side * 0.6
  const bottom = box.y + box.h + side * 0.6
  const items = shapes
    .filter((s) => !exclude?.has(s.id) && isRowItem(s, side))
    .map((s) => ({ s, b: getBounds(s) }))
    .filter(({ s, b }) => {
      // The writing's body, not its box: a «у»'s or «д»'s tail mustn't push it off the line.
      const cy = bodyY(s, b, side)
      return cy >= top && cy <= bottom && b.x >= box.x + box.w - side * 0.3 && b.h <= side * 4
    })
    .sort((a, b) => a.b.x - b.b.x)
  const row: Shape[] = []
  let right = box.x + box.w
  for (const { s, b } of items) {
    if (b.x - right > side * 2.5) break
    row.push(s)
    right = Math.max(right, b.x + b.w)
  }
  return row
}

/**
 * If the pen stroke `s` is a small, roughly closed box, its side (page units); else null.
 * Hand-drawn: wobbly, rounded or not quite closed is fine.
 */
export function boxStrokeSide(s: DrawShape): number | null {
  if (s.type !== 'draw' || s.points.length < 8) return null
  const b = getBounds(s)
  const side = Math.max(b.w, b.h)
  if (Math.min(b.w, b.h) < side * 0.45) return null
  let len = 0
  for (let i = 2; i < s.points.length; i += 2) len += Math.hypot(s.points[i] - s.points[i - 2], s.points[i + 1] - s.points[i - 1])
  const n = s.points.length
  const gap = Math.hypot(s.points[n - 2] - s.points[0], s.points[n - 1] - s.points[1])
  if (len < side * 2.4 || gap > side * 0.6 || len > side * 6.5) return null
  // Straight sides and real corners: a round loop (an "o", a "d"…) isn't a box.
  const pts: Vec[] = []
  for (let i = 0; i < s.points.length; i += 2) pts.push({ x: s.x + s.points[i], y: s.y + s.points[i + 1] })
  if (!looksLikeBox(pts, Math.max(side / 60, 0.5))) return null
  return side
}

/**
 * Could a box at `box` start a checklist line? Writing just to its right, with no shape or
 * drawing in between (a square beside another square isn't a checkbox); nothing written just
 * left of it on the same line (a letter in the middle of a word isn't a checkbox); and a little
 * space before what follows.
 */
export function startsChecklistLine(box: Box, shapes: readonly Shape[], exclude: ReadonlySet<string>): boolean {
  const side = sideOf(box)
  const cy = box.y + box.h / 2
  const row = checklistRow(box, shapes, exclude)
  if (!row.length) return false
  const first = Math.min(...row.map((r) => getBounds(r).x))
  for (const s of shapes) {
    if (exclude.has(s.id) || row.includes(s)) continue
    const blocks = isObject(s) || (s.type === 'draw' && isDrawingStroke(s, side))
    if (!blocks) continue
    // A shape or drawing on the line, between the box and the writing.
    const b = getBounds(s)
    if (b.y > box.y + box.h + side * 0.3 || b.y + b.h < box.y - side * 0.3) continue
    if (b.x + b.w > box.x + box.w * 0.7 && b.x < first) return false
  }
  for (const s of shapes) {
    if (exclude.has(s.id) || !isRowItem(s, side)) continue
    const b = getBounds(s)
    if (Math.abs(b.y + b.h / 2 - cy) > side) continue
    // Something on the line ending just before (or overlapping) the box's left part.
    if (b.x < box.x + box.w * 0.3 && b.x + b.w > box.x - side * 1.5) return false
  }
  return first - (box.x + box.w) >= -side * 0.05
}

/** Pen-drawn shapes that are never letters: stars, hearts, clouds, polygons, arrows. */
const NEVER_LETTERS = new Set(['star', 'heart', 'cloud', 'pentagon', 'hexagon', 'octagon', 'diamond', 'rhombus', 'rhombus-2', 'trapezoid'])
const drawingCache = new WeakMap<DrawShape, boolean>()

/**
 * Is pen stroke `s` a drawn figure rather than a letter, among writing of letter height
 * `letter`: an arrow, a star / heart / cloud / polygon, or a circle, box or triangle clearly
 * bigger than the letters. (An "o" is an ellipse to the recogniser, but letter-sized.)
 */
function isFigure(s: DrawShape, letter: number): boolean {
  let v = drawingCache.get(s)
  if (v !== undefined) return v
  const pts: Vec[] = []
  for (let i = 0; i < s.points.length; i += 2) pts.push({ x: s.x + s.points[i], y: s.y + s.points[i + 1] })
  const r = pts.length >= 3 ? recognizeStroke(pts, 1) : null
  if (!r || r.kind === 'line') v = false
  else if (!('box' in r)) v = Math.hypot(r.end.x - r.start.x, r.end.y - r.start.y) >= letter * 0.8 // an arrow
  else if (NEVER_LETTERS.has(r.kind)) v = true
  else v = Math.max(r.box.w, r.box.h) > letter * 1.6
  drawingCache.set(s, v)
  return v
}

/** How often a stroke turns back up or down: writing zig-zags, a drawn line or arc doesn't. */
function verticalTurns(s: DrawShape): number {
  let turns = 0
  let dir = 0
  const p = s.points
  const b = getBounds(s)
  const eps = Math.max(0.5, b.h * 0.08)
  let last = p[1]
  for (let i = 3; i < p.length; i += 2) {
    const dy = p[i] - last
    if (Math.abs(dy) < eps) continue
    const d = Math.sign(dy)
    if (dir && d !== dir) turns++
    dir = d
    last = p[i]
  }
  return turns
}

/**
 * Does the writing next to a box (`row`, see `checklistRow`) look like text? Typed text does.
 * Pen strokes do when they run sideways like a word or a line of words, letter-sized, with no
 * drawn figures among them (an arrow, a star, a big circle…); a single stroke must also
 * zig-zag like cursive writing (a doodle or a wavy line beside a square isn't a list item).
 */
export function looksLikeWriting(row: readonly Shape[], side: number): boolean {
  if (row.some((s) => s.type === 'text')) return true
  const strokes = row.filter((s): s is DrawShape => s.type === 'draw')
  if (!strokes.length) return false
  const bounds = strokes.map(getBounds)
  const heights = bounds.map((b) => b.h).sort((a, b) => a - b)
  const letter = Math.max(heights[Math.floor(heights.length / 2)], side * 0.3)
  if (strokes.some((s) => isFigure(s, letter))) return false
  const x0 = Math.min(...bounds.map((b) => b.x))
  const x1 = Math.max(...bounds.map((b) => b.x + b.w))
  const y0 = Math.min(...bounds.map((b) => b.y))
  const y1 = Math.max(...bounds.map((b) => b.y + b.h))
  if (x1 - x0 < (y1 - y0) * 0.9) return false
  // A single stroke: only cursive writing, clearly wider than tall and turning up and down
  // many times (a squiggle, a wave or a doodle beside a square is a drawing, not a word).
  if (strokes.length === 1) return x1 - x0 >= (y1 - y0) * 1.6 && verticalTurns(strokes[0]) >= 7
  return true
}

/** Another list item's box: a checklist box, a box stroke or a small plain square. */
const isItemBox = (s: Shape, side: number) =>
  isChecklistBox(s) ||
  (s.type === 'draw' && infoOf(s).box) ||
  (s.type === 'geo' && s.geo === 'rectangle' && !s.text?.trim() && Math.max(s.w, s.h) <= side * 2.5)

const unionOf = (bs: readonly Box[]): Box => {
  const x = Math.min(...bs.map((b) => b.x))
  const y = Math.min(...bs.map((b) => b.y))
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y }
}

/**
 * A checklist item's writing: everything written in its area when it has one (`zone`, page
 * space), else its line (`checklistRow`) plus the lines continuing it below: indented like the
 * first (starting at its writing, not under the box), each close under the last, stopping at
 * the next item (a line with a box at its start) or a gap.
 */
export function checklistItems(box: Box, shapes: readonly Shape[], zone?: Box | null, exclude?: ReadonlySet<string>): Shape[] {
  const side = sideOf(box)
  if (zone) {
    return shapes.filter((s) => {
      if (exclude?.has(s.id) || !isRowItem(s, side)) return false
      const b = getBounds(s)
      const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 }
      const inBox = c.x >= box.x && c.x <= box.x + box.w && c.y >= box.y && c.y <= box.y + box.h
      return !inBox && c.x >= zone.x && c.x <= zone.x + zone.w && c.y >= zone.y && c.y <= zone.y + zone.h
    })
  }
  const first = checklistRow(box, shapes, exclude)
  if (!first.length) return first
  const all = [...first]
  const taken = new Set(first.map((s) => s.id))
  let line = unionOf(first.map(getBounds))
  const left = line.x
  const lineH = Math.max(side * 0.8, line.h)
  for (let k = 0; k < 12; k++) {
    const top = line.y + line.h
    const below = shapes
      .filter((s) => !taken.has(s.id) && !exclude?.has(s.id) && isRowItem(s, side))
      .map((s) => ({ s, b: getBounds(s) }))
      .filter(({ b }) => {
        const cy = b.y + b.h / 2
        return cy > top - lineH * 0.2 && cy <= top + lineH * 1.3 && b.h <= side * 4
      })
      .sort((a, b) => a.b.x - b.b.x)
    // A continuation is indented like the item's writing: a line starting under the box or
    // further left is a new paragraph; one starting far right of it isn't this item's either.
    if (!below.length || below[0].b.x < box.x + box.w - side * 0.3 || below[0].b.x > left + side * 2) break
    const bandTop = Math.min(...below.map(({ b }) => b.y))
    const bandBottom = Math.max(...below.map(({ b }) => b.y + b.h))
    // The next item: a box starting that line.
    const nextItem = shapes.some((s) => {
      if (exclude?.has(s.id) || taken.has(s.id) || !isItemBox(s, side)) return false
      const b = getBounds(s)
      const cy = b.y + b.h / 2
      return cy >= bandTop - side * 0.3 && cy <= bandBottom + side * 0.3 && b.x < left && b.x + b.w > box.x - side
    })
    if (nextItem) break
    const chain: Shape[] = []
    let right = -Infinity
    for (const { s, b } of below) {
      if (chain.length && b.x - right > side * 2.5) break
      chain.push(s)
      right = Math.max(right, b.x + b.w)
    }
    for (const c of chain) {
      all.push(c)
      taken.add(c.id)
    }
    line = unionOf(chain.map(getBounds))
  }
  return all
}

/**
 * Where a piece of writing sits vertically: a pen stroke by its body (where its ink is
 * densest: tails below and tops above barely move it), anything else by its box's middle.
 */
function bodyY(s: Shape, b: Box, letter: number): number {
  return s.type === 'draw' ? inkCoreY(s, letter) : b.y + b.h / 2
}

/** Items split into the lines they're written on (top to bottom), each a box around its writing. */
function linesOf(items: readonly Shape[]): Box[] {
  const heights = items.map((s) => getBounds(s).h).sort((a, b) => a - b)
  const letter = Math.max(1, heights[Math.floor(heights.length / 2)] ?? 1)
  const bs = items
    .map((s) => {
      const b = getBounds(s)
      return { ...b, cy: bodyY(s, b, letter) }
    })
    .sort((a, b) => a.cy - b.cy)
  const lines: { boxes: Box[]; union: Box; body: number[] }[] = []
  for (const b of bs) {
    const cy = b.cy
    const cur = lines[lines.length - 1]
    // Same line: its body is level with the line's (within about half a letter). A tail
    // reaching down toward the next line doesn't pull that line in.
    const mid = cur ? cur.body.reduce((x, y) => x + y, 0) / cur.body.length : 0
    if (cur && Math.abs(cy - mid) <= letter * 0.6) {
      cur.boxes.push(b)
      cur.body.push(cy)
      cur.union = unionOf(cur.boxes)
    } else lines.push({ boxes: [b], union: b, body: [cy] })
  }
  return lines.map((l) => {
    // Struck through the middle of the letters' bodies (not their boxes: tails and tops even out).
    const mid = l.body.reduce((a, b) => a + b, 0) / l.body.length
    return { x: l.union.x, y: mid, w: l.union.w, h: 0 }
  })
}

/** A checklist box's own area (page space), if it was given one. */
export function zoneOf(s: GeoShape): Box | null {
  const z = s.checklistZone
  return z ? { x: s.x + z.x, y: s.y + z.y, w: z.w, h: z.h } : null
}

/**
 * Does a tick stroke really check `box`: its marks cross the box's own width and height (at
 * least a good part of each), and part of it is drawn inside the box, not just next to it.
 */
export function tickHitsBox(s: DrawShape, box: Box): boolean {
  const b = getBounds(s)
  const ox = Math.min(b.x + b.w, box.x + box.w) - Math.max(b.x, box.x)
  const oy = Math.min(b.y + b.h, box.y + box.h) - Math.max(b.y, box.y)
  if (ox < box.w * 0.35 || oy < box.h * 0.35) return false
  // Points inside the box (a little inset: the box's own line doesn't count as inside).
  const inset = Math.min(box.w, box.h) * 0.08
  let inside = 0
  const n = s.points.length / 2
  for (let i = 0; i < s.points.length; i += 2) {
    const x = s.x + s.points[i]
    const y = s.y + s.points[i + 1]
    if (x > box.x + inset && x < box.x + box.w - inset && y > box.y + inset && y < box.y + box.h - inset) inside++
  }
  return inside >= Math.max(1, n * 0.25)
}

export interface ChecklistDecor {
  /** Opacity for the items of checked rows (animating). */
  dim: Map<string, number>
  /** Strike-through lines over checked items, one per line of writing (page space). */
  strikes: { x0: number; x1: number; y: number; width: number; color: string; progress: number }[]
}

/** Dimming and strike-throughs for every checked handwritten checklist item. */
export function checklistDecor(shapes: readonly Shape[], dc: DrawContext): ChecklistDecor {
  const dim = new Map<string, number>()
  const strikes: ChecklistDecor['strikes'] = []
  for (const box of shapes) {
    if (!isChecklistBox(box)) continue
    const progress = taskStrikeProgress(box.id, 0, box.checklist === 'done')
    if (progress <= 0) continue
    const bb = getBounds(box)
    const items = checklistItems(bb, shapes, zoneOf(box), new Set([box.id]))
    if (!items.length) continue
    for (const s of items) dim.set(s.id, 1 - 0.6 * progress)
    const width = Math.max(2, getStrokeWidth(box))
    const color = resolveColor(box.style.color, dc.dark, dc.customColors).solid
    for (const l of linesOf(items)) strikes.push({ x0: l.x, x1: l.x + l.w, y: l.y, width, color, progress })
  }
  return { dim, strikes }
}

/** Draw the strike-throughs (left to right as they animate in). */
export function drawChecklistStrikes(ctx: CanvasRenderingContext2D, decor: ChecklistDecor) {
  ctx.save()
  ctx.lineCap = 'round'
  for (const s of decor.strikes) {
    ctx.strokeStyle = s.color
    ctx.lineWidth = s.width
    ctx.beginPath()
    ctx.moveTo(s.x0, s.y)
    ctx.lineTo(s.x0 + (s.x1 - s.x0) * s.progress, s.y)
    ctx.stroke()
  }
  ctx.restore()
}

/** Tick mark inside a checked box (page-space points). */
export function tickPoints(b: Box) {
  return [
    { x: b.x + b.w * 0.22, y: b.y + b.h * 0.52 },
    { x: b.x + b.w * 0.43, y: b.y + b.h * 0.74 },
    { x: b.x + b.w * 0.8, y: b.y + b.h * 0.28 },
  ]
}
