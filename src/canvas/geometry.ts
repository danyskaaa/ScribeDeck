import {
  boxContainsBox,
  boxContainsPoint,
  boxesOverlap,
  distToSegment,
  expandBox,
  pointInPolygon,
  segmentIntersectsBox,
  type Box,
  type Vec,
} from './math'
import { endTangentAngle, mapLinear, sampleLinear } from './curves'
import { fontFamilyFor, highlightSizeFor, highlightWidthFor, LINE_HEIGHT, strokeWidthFor } from './palette'
import { geoLocalOutline, maxPressureFactor, scaleCorners } from './paths'
import { isBoxShape, isHtmlShape, isRotatable, type FillShape, type GeoShape, type LinearShape, type RotatableShape, type Shape, type ShapeStyle, type TextFormat, type TextShape } from './types'

/*
 * Pure shape geometry: bounds, outlines, hit-testing and transforms. Results that cost
 * something are cached per shape object; shapes are immutable, so the cache can never go stale.
 */

export const fontFor = (size: number, fmt: TextFormat = {}) =>
  `${fmt.italic ? 'italic ' : ''}${fmt.bold ? '700 ' : ''}${size}px ${fontFamilyFor(fmt.font)}`

// ---------- rotation ----------

export const rotatePoint = (p: Vec, c: Vec, angle: number): Vec => {
  if (!angle) return p
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const dx = p.x - c.x
  const dy = p.y - c.y
  return { x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos }
}

/** The unrotated box of a rotatable shape (text: its laid-out height). */
export function getLocalBox(s: RotatableShape): Box {
  if (s.type === 'text') {
    const l = getTextLayout(s)
    return { x: s.x, y: s.y, w: l.width, h: l.height }
  }
  return { x: s.x, y: s.y, w: s.w, h: s.h }
}

export const boxCenter = (b: Box): Vec => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })

/** Corners of a rotatable shape's box, rotated (page space). */
export function getRotatedCorners(s: RotatableShape): Vec[] {
  const b = getLocalBox(s)
  const c = boxCenter(b)
  return rectCorners(b.x, b.y, b.w, b.h).map((p) => rotatePoint(p, c, s.rotation ?? 0))
}

const rectCorners = (x: number, y: number, w: number, h: number): Vec[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

const aabb = (pts: readonly Vec[]): Box => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const p of pts) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x)
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y)
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
}

/** Highlighter ink: the highlighter tool's strokes, and shapes snapped from them. */
export const isHighlighter = (s: Shape) =>
  s.type === 'highlight' || ((s.type === 'geo' || s.type === 'line' || s.type === 'arrow') && !!s.highlighter)

export const getStrokeWidth = (s: Shape) =>
  (s.type === 'fill' && !s.outlineColor) || (s.type === 'geo' && s.noStroke) ? 0 : isHighlighter(s) ? highlightWidthFor(s.style.size) : strokeWidthFor(s.style.size)

/**
 * Arrowhead length: grows with the line's thickness and with the arrow's length (a long arrow
 * gets a proportionally bigger head), but never more than about half the arrow.
 */
export function arrowHeadSize(strokeWidth: number, length = Infinity) {
  const base = Math.max(16, strokeWidth * 4.5)
  const bySize = Math.min(length * 0.12, base + strokeWidth * 8 + 40)
  return Math.min(Math.max(base, bySize), length * 0.45)
}

/** The two barb ends of an arrow's head (page space); the tip is the arrow's end. */
export function arrowHeadPoints(s: LinearShape): Vec[] {
  const len = Math.hypot(s.end.x, s.end.y)
  if (len === 0) return []
  const head = arrowHeadSize(getStrokeWidth(s), len)
  const a = endTangentAngle(s)
  const ex = s.x + s.end.x
  const ey = s.y + s.end.y
  return [-ARROW_SPREAD, ARROW_SPREAD].map((d) => ({ x: ex - head * Math.cos(a + d), y: ey - head * Math.sin(a + d) }))
}
const ARROW_SPREAD = Math.PI / 6.5

/**
 * The style with its stroke `k` times as thick (scaling a drawing scales its lines). Sizes
 * become exact widths; highlighter sizes map back through its own width curve.
 */
export function scaleStroke<T extends Shape>(s: T, k: number): T {
  if ((s.type === 'fill' && !s.outlineColor) || !Number.isFinite(k) || Math.abs(k - 1) < 1e-6) return s
  const w = Math.max(0.1, getStrokeWidth(s) * k)
  const size = isHighlighter(s) ? highlightSizeFor(w) : w
  const style: ShapeStyle = { ...s.style, size: Math.round(size * 1000) / 1000 }
  return { ...s, style }
}

/** Absolute rings of a fill region (page space). */
export function fillRings(s: FillShape): Vec[][] {
  const rings: Vec[][] = []
  const starts = [0, ...(s.breaks ?? []), s.points.length]
  for (let r = 0; r < starts.length - 1; r++) {
    const ring: Vec[] = []
    for (let i = starts[r]; i < starts[r + 1]; i += 2) ring.push({ x: s.x + s.points[i], y: s.y + s.points[i + 1] })
    if (ring.length > 2) rings.push(ring)
  }
  return rings
}

/** Shapes whose corners always keep their aspect ratio when resized. */
export const isAspectLocked = (s: Shape) => s.type === 'image' || s.type === 'video' || s.type === 'text'

// ---------- text layout ----------

export interface TextLayout {
  lines: string[]
  height: number
  /** Width of the widest line. */
  width: number
  /** Paragraph (Enter-separated part of the text) each line belongs to. */
  paras: number[]
}

/** Text shape layout: lines start `gutter` to the right of x (room for checklist boxes). */
export interface TextShapeLayout extends TextLayout {
  gutter: number
}

let measureCtx: CanvasRenderingContext2D | null = null
const layoutCache = new Map<string, TextLayout>()

/** Word-wraps `text` to `maxWidth` the same way for the renderer, export and hit-testing. */
export function layoutText(text: string, fontSize: number, maxWidth: number, fmt: TextFormat = {}): TextLayout {
  const key = `${fontSize}|${maxWidth}|${fmt.font ?? ''}${fmt.bold ? 'b' : ''}${fmt.italic ? 'i' : ''}|${text}`
  const hit = layoutCache.get(key)
  if (hit) return hit

  measureCtx ??= document.createElement('canvas').getContext('2d')!
  const ctx = measureCtx
  ctx.font = fontFor(fontSize, fmt)
  const lines: string[] = []
  const paras: number[] = []
  text.split('\n').forEach((paragraph, p) => {
    let line = ''
    for (const word of paragraph.split(/(?<=\s)/)) {
      if (line && ctx.measureText(line + word).width > maxWidth) {
        lines.push(line.trimEnd())
        paras.push(p)
        line = word.trimStart()
      } else {
        line += word
      }
    }
    lines.push(line)
    paras.push(p)
  })
  let width = 0
  for (const l of lines) width = Math.max(width, ctx.measureText(l).width)
  const layout = { lines, height: Math.max(lines.length, 1) * fontSize * LINE_HEIGHT, width, paras }

  if (layoutCache.size > 500) layoutCache.clear()
  layoutCache.set(key, layout)
  return layout
}

/** Width reserved left of the text for checklist boxes (0 when the text has none). */
export const taskGutter = (s: TextShape) => (s.tasks?.some((t) => t != null) ? s.fontSize * 1.3 : 0)

/** Width reserved left of the text for its checklist boxes and list markers (bullets, "12."). */
export const textGutter = (s: TextShape) =>
  Math.max(taskGutter(s), s.list === 'number' ? s.fontSize * 1.7 : s.list === 'bullet' ? s.fontSize * 1.1 : 0)

/**
 * The list marker for each paragraph of a list ("•", or its number), or '' where there's none
 * (empty paragraphs, and checklist items, which show their box instead).
 */
export function listMarkers(s: TextShape): string[] {
  const paras = s.text.split('\n')
  if (!s.list) return paras.map(() => '')
  let n = 0
  return paras.map((p, i) => {
    if (!p.trim() || s.tasks?.[i] != null) return ''
    n++
    return s.list === 'bullet' ? '•' : `${n}.`
  })
}

/** Left x of a laid-out line of width `lineW` in a text shape (alignment within its text column). */
export function textLineX(s: TextShape, layout: TextShapeLayout, lineW: number) {
  const left = s.x + layout.gutter
  const col = layout.width - layout.gutter
  return s.align === 'center' ? left + (col - lineW) / 2 : s.align === 'right' ? left + col - lineW : left
}

/** Checklist box of a paragraph: a square centred on its first line, inside the gutter (page space, unrotated). */
export function taskBox(s: TextShape, lineIndex: number): Box {
  const lh = s.fontSize * LINE_HEIGHT
  const size = s.fontSize * 0.78
  return { x: s.x + s.fontSize * 0.1, y: s.y + lineIndex * lh + (lh - size) / 2, w: size, h: size }
}

let layoutCacheByShape = new WeakMap<TextShape, TextShapeLayout>()

/**
 * Layout of a text shape. Free-form text (`autoWidth`) never wraps: its box is as wide as its
 * longest line (at least a caret's worth); otherwise it wraps to `w`. Checklist text has a
 * gutter for its boxes on the left; `width` includes it.
 */
export function getTextLayout(s: TextShape): TextShapeLayout {
  let out = layoutCacheByShape.get(s)
  if (out) return out
  const gutter = textGutter(s)
  if (!s.autoWidth) {
    out = { ...layoutText(s.text, s.fontSize, Math.max(s.fontSize, s.w - gutter), s), width: s.w, gutter }
  } else {
    const l = layoutText(s.text, s.fontSize, Infinity, s)
    out = { ...l, width: Math.max(Math.ceil(l.width) + 2, s.fontSize * 0.6) + gutter, gutter }
  }
  layoutCacheByShape.set(s, out)
  return out
}

/**
 * Forget every measurement that depends on font metrics. Called when web fonts finish loading:
 * text measured with a fallback font would otherwise keep the wrong size and line breaks.
 */
export function resetTextMeasurements() {
  layoutCache.clear()
  layoutCacheByShape = new WeakMap()
  boundsCache = new WeakMap()
  outlineCache = new WeakMap()
}

/** Width of one line of text in a given font. */
export function measureWidth(text: string, fontSize: number, fmt: TextFormat = {}) {
  measureCtx ??= document.createElement('canvas').getContext('2d')!
  measureCtx.font = fontFor(fontSize, fmt)
  return measureCtx.measureText(text).width
}

/** Inner padding of sticky notes (page units at 100%), shared by the HTML view and exports. */
export const NOTE_PADDING = 14

/**
 * A sticker's push-pin, in its own box: head centre and radius. Top centre, sized with the
 * sticker (within reason), so the paper looks pinned to the board.
 */
export function notePin(w: number, h: number, at?: 'left' | 'right') {
  const r = Math.min(22, Math.max(7, Math.min(w, h) * 0.055))
  // Left or right: in from the corner (where a pin would really go), clear of the edge.
  const side = Math.max(r * 2.4, w * 0.16)
  return { cx: at === 'left' ? side : at === 'right' ? w - side : w / 2, cy: r * 1.25, r }
}

/** Spacing of a sticker's paper texture (page units): ruled lines and squares, and dots. */
export const PAPER_STEP = 22

/**
 * A sticker's paper texture as lines and dots in its own box (0…w, 0…h): ruled lines (from a
 * top margin down), squares, or dots. The same for the live sticker, the canvas and exports.
 */
export function paperMarks(pattern: 'lined' | 'grid' | 'dots' | undefined, w: number, h: number) {
  const lines: [number, number, number, number][] = []
  const dots: [number, number][] = []
  const s = PAPER_STEP
  if (pattern === 'lined') for (let y = s * 1.6; y < h - 4; y += s) lines.push([0, y, w, y])
  if (pattern === 'grid') {
    for (let y = s; y < h; y += s) lines.push([0, y, w, y])
    for (let x = s; x < w; x += s) lines.push([x, 0, x, h])
  }
  if (pattern === 'dots') for (let y = s; y < h; y += s) for (let x = s; x < w; x += s) dots.push([x, y])
  return { lines, dots }
}

/** Where a sticker's text lines up: left, centred (a sticker's default) or right (a text box: left). */
export const noteAlign = (s: { align?: 'left' | 'center' | 'right'; bare?: boolean }) => s.align ?? (s.bare ? 'left' : 'center')

export const TEXT_SCALE_MIN = 0.4
/** 100 % = the automatic fit, the largest that fits: text can't grow beyond it in its box. */
export const TEXT_SCALE_MAX = 1

/**
 * The text-size slider's value as stored: snapped to its 5 % steps, and the top step (100 %)
 * is "Auto" (undefined), cleanly: no in-between values that would show one and store the other.
 */
export function snapTextScale(v: number): number | undefined {
  const stepped = Math.round(v * 20) / 20
  return stepped >= TEXT_SCALE_MAX ? undefined : Math.max(TEXT_SCALE_MIN, stepped)
}
export const MIN_FITTED_FONT = 6

/**
 * Automatic size of text inside a sticker or shape, with the user's proportion (`scale`, 1 =
 * automatic, the most). The automatic size is capped at 40% of the box's smaller side, then
 * shrunk until the text fits; a scale below 1 shrinks the result proportionally, and it follows
 * the box when it's resized. (Scales above 1, from older canvases, count as 1: the text was
 * already as big as fits, so they changed nothing.)
 * Used by the DOM note (with real layout) and the canvas (with `fitText`).
 */
export function fittedCap(boxW: number, boxH: number) {
  return Math.max(MIN_FITTED_FONT, Math.min(boxW, boxH) * 0.4)
}
export const applyShrink = (fontSize: number, scale = 1) => Math.max(MIN_FITTED_FONT * 0.5, fontSize * Math.min(1, scale))

/**
 * Largest font size (up to `cap`) at which `text`, wrapped to `maxW`, fits `maxW × maxH`.
 * Binary search on canvas measurements.
 */
export function fitText(text: string, maxW: number, maxH: number, cap: number, fmt: TextFormat = {}) {
  maxW = Math.max(4, maxW)
  maxH = Math.max(4, maxH)
  const fits = (size: number) => {
    const l = layoutText(text, size, maxW, fmt)
    return l.height <= maxH + 0.5 && l.width <= maxW + 0.5
  }
  let lo = MIN_FITTED_FONT
  let hi = Math.max(lo, Math.min(cap, maxH / LINE_HEIGHT))
  if (!text.trim() || !fits(lo)) hi = lo
  else if (fits(hi)) lo = hi
  for (let i = 0; i < 16 && hi - lo > 0.25; i++) {
    const mid = (lo + hi) / 2
    if (fits(mid)) lo = mid
    else hi = mid
  }
  return lo
}

/** Inside a text box (a bare note): just enough room that letters never touch its frame. */
export const TEXT_BOX_PADDING = 4

/** The inset of a sticker's text, or a text box's. */
export const notePadding = (s: { bare?: boolean }) => (s.bare ? TEXT_BOX_PADDING : NOTE_PADDING)

/**
 * The biggest text a sticker or a text box starts from before shrinking to fit: a sticker 40 %
 * of its smaller side; a text box (no paper margin to keep) lets one short line fill its height.
 */
export const noteFontCap = (s: { w: number; h: number; bare?: boolean }) =>
  s.bare ? Math.max(MIN_FITTED_FONT, (s.h - TEXT_BOX_PADDING * 2) / LINE_HEIGHT) : fittedCap(s.w, s.h)

/**
 * Sticker text: centred, auto-sized to the note; a text box's the same but from the top left
 * (the live note does the same in the DOM).
 */
export function fitNoteText(text: string, w: number, h: number, fmt: TextFormat & { textScale?: number; bare?: boolean } = {}) {
  const pad = notePadding(fmt)
  const maxW = Math.max(10, w - pad * 2)
  const maxH = Math.max(10, h - pad * 2)
  const fontSize = applyShrink(fitText(text, maxW, maxH, noteFontCap({ w, h, bare: fmt.bare }), fmt), fmt.textScale)
  return { fontSize, layout: layoutText(text, fontSize, maxW, fmt) }
}

/**
 * The area text may use inside a geometric shape (relative to the shape's box, unrotated):
 * the biggest comfortable rectangle inside the outline, so text stays clear of slanted edges.
 */
export function geoTextBox(s: GeoShape): Box {
  const { w, h } = s
  const pad = Math.min(12, Math.min(w, h) * 0.1)
  const inset = (fx: number, fy: number, oy = 0): Box => ({
    x: (w * (1 - fx)) / 2,
    y: (h * (1 - fy)) / 2 + h * oy,
    w: w * fx,
    h: h * fy,
  })
  let b: Box
  switch (s.geo) {
    case 'ellipse':
    case 'cloud':
      b = inset(0.7, 0.7)
      break
    case 'oval':
      b = w > h ? inset(1 - (h / w) * 0.3, 0.7) : inset(0.7, 1 - (w / h) * 0.3)
      break
    case 'triangle':
      b = inset(0.5, 0.45, 0.2)
      break
    case 'diamond':
      b = inset(0.5, 0.5)
      break
    case 'star':
      b = inset(0.42, 0.4, 0.06)
      break
    case 'heart':
      b = inset(0.6, 0.45, -0.02)
      break
    case 'pentagon':
    case 'hexagon':
    case 'octagon':
      b = inset(0.72, 0.72, s.geo === 'pentagon' ? 0.05 : 0)
      break
    case 'rhombus':
    case 'rhombus-2':
    case 'trapezoid':
      b = inset(0.7, 1)
      break
    case 'arrow-left':
    case 'arrow-right':
      b = inset(0.62, 0.5)
      break
    case 'arrow-up':
    case 'arrow-down':
      b = inset(0.5, 0.62)
      break
    default:
      b = inset(1, 1)
  }
  const out = { x: b.x + pad, y: b.y + pad, w: Math.max(4, b.w - pad * 2), h: Math.max(4, b.h - pad * 2) }
  // A mirrored shape (an upside-down triangle…) has its text area mirrored too.
  if (s.flipX) out.x = w - out.x - out.w
  if (s.flipY) out.y = h - out.y - out.h
  return out
}

/** Layout of the text inside a geometric shape: centred lines in its text box (relative to the shape). */
export function fitGeoText(s: GeoShape) {
  const box = geoTextBox(s)
  const text = s.text ?? ''
  const fontSize = applyShrink(fitText(text, box.w, box.h, fittedCap(box.w, box.h), s), s.textScale)
  const layout = layoutText(text, fontSize, box.w, s)
  return { fontSize, layout, box, top: box.y + (box.h - layout.height) / 2 }
}

// ---------- bounds ----------

let boundsCache = new WeakMap<Shape, Box>()

/** Page-space bounds, including stroke width. */
export function getBounds(s: Shape): Box {
  let b = boundsCache.get(s)
  if (b) return b
  const origin = movedFrom.get(s)
  if (origin) {
    const o = getBounds(origin)
    b = { x: o.x + s.x - origin.x, y: o.y + s.y - origin.y, w: o.w, h: o.h }
    boundsCache.set(s, b)
    return b
  }
  const half = getStrokeWidth(s) / 2
  switch (s.type) {
    case 'draw':
    case 'highlight':
    case 'fill': {
      let minX = Infinity
      let minY = Infinity
      let maxX = -Infinity
      let maxY = -Infinity
      for (let i = 0; i < s.points.length; i += 2) {
        minX = Math.min(minX, s.points[i])
        maxX = Math.max(maxX, s.points[i])
        minY = Math.min(minY, s.points[i + 1])
        maxY = Math.max(maxY, s.points[i + 1])
      }
      // Pressure strokes are wider where pressed hard.
      const reach = s.type === 'draw' ? half * maxPressureFactor(s) : half
      b = expandBox({ x: s.x + minX, y: s.y + minY, w: maxX - minX, h: maxY - minY }, reach)
      break
    }
    case 'line':
    case 'arrow': {
      // The curve itself plus the arrowhead's two barbs: exactly what's drawn.
      const pts = sampleLinear(s)
      if (s.type === 'arrow') pts.push(...arrowHeadPoints(s))
      b = expandBox(aabb(pts), half)
      break
    }
    case 'geo':
      // The outline itself (a turned ellipse or triangle is smaller than its turned box).
      b = expandBox(aabb(getOutline(s).points), half)
      break
    default: {
      // Box shapes and text: the axis-aligned box around the (possibly rotated) box.
      const r = s as RotatableShape
      b = r.rotation ? aabb(getRotatedCorners(r)) : getLocalBox(r)
    }
  }
  boundsCache.set(s, b)
  return b
}

// ---------- outlines (for hit-testing and marquee selection) ----------

interface Outline {
  points: Vec[]
  closed: boolean
  /** Hits anywhere inside count (filled shapes, text, notes, media). */
  solid: boolean
}

let outlineCache = new WeakMap<Shape, Outline>()


function getOutline(s: Shape): Outline {
  let o = outlineCache.get(s)
  if (o) return o
  switch (s.type) {
    case 'draw':
    case 'highlight': {
      const points: Vec[] = []
      for (let i = 0; i < s.points.length; i += 2) points.push({ x: s.x + s.points[i], y: s.y + s.points[i + 1] })
      o = { points, closed: false, solid: false }
      break
    }
    case 'fill':
      // Hit-tested inside its outer ring (holes are rare and small; a tap there still finds it).
      o = { points: fillRings(s)[0] ?? [], closed: true, solid: true }
      break
    case 'geo': {
      const { outline } = geoLocalOutline(s)
      const c = { x: s.x + s.w / 2, y: s.y + s.h / 2 }
      o = {
        points: outline.map((p) => rotatePoint({ x: p.x + s.x, y: p.y + s.y }, c, s.rotation ?? 0)),
        closed: true,
        solid: s.style.fill !== 'none',
      }
      break
    }
    case 'line':
    case 'arrow':
      o = { points: sampleLinear(s), closed: false, solid: false }
      break
    default:
      o = { points: getRotatedCorners(s as RotatableShape), closed: true, solid: true }
  }
  outlineCache.set(s, o)
  return o
}

function* segments(o: Outline): Generator<[Vec, Vec]> {
  const n = o.points.length
  for (let i = 0; i < n - 1; i++) yield [o.points[i], o.points[i + 1]]
  if (o.closed && n > 2) yield [o.points[n - 1], o.points[0]]
}

/** Is page point `p` on the shape? `tolerance` is in page units. */
/** Is `p` inside a fill region (all its rings, even-odd: pieces count, holes don't)? */
function insideFill(s: FillShape, p: Vec): boolean {
  let inside = false
  for (const r of fillRings(s)) if (pointInPolygon(p, r)) inside = !inside
  return inside
}

/** Is `p` in the solid part of a shape (a filled inside, a fill region, a box shape)? */
function inSolid(s: Shape, o: Outline, p: Vec) {
  return s.type === 'fill' ? insideFill(s, p) : o.solid && pointInPolygon(p, o.points)
}

/** The outline's segments; for a fill region, every ring's (pieces left after a cut, holes). */
function* outlineSegments(s: Shape, o: Outline): Generator<[Vec, Vec]> {
  if (s.type !== 'fill') {
    yield* segments(o)
    return
  }
  for (const r of fillRings(s)) for (let i = 0; i < r.length; i++) yield [r[i], r[(i + 1) % r.length]]
}

export function hitTest(s: Shape, p: Vec, tolerance: number): boolean {
  if (!boxContainsPoint(expandBox(getBounds(s), tolerance), p)) return false
  const o = getOutline(s)
  if (inSolid(s, o, p)) return true
  const reach = tolerance + getStrokeWidth(s) / 2
  if (o.points.length === 1) return Math.hypot(p.x - o.points[0].x, p.y - o.points[0].y) <= reach
  for (const [a, b] of outlineSegments(s, o)) if (distToSegment(p, a, b) <= reach) return true
  return false
}

/** Is `p` inside the shape's closed outline (regardless of fill)? */
export function insideOutline(s: Shape, p: Vec): boolean {
  const o = getOutline(s)
  if (s.type === 'fill') return boxContainsPoint(getBounds(s), p) && insideFill(s, p)
  return o.closed && boxContainsPoint(getBounds(s), p) && pointInPolygon(p, o.points)
}

/** Distance from page point `p` to the shape (0 when on or inside it). For forgiving taps. */
export function distanceToShape(s: Shape, p: Vec): number {
  const o = getOutline(s)
  if (inSolid(s, o, p)) return 0
  const half = getStrokeWidth(s) / 2
  if (o.points.length === 1) return Math.max(0, Math.hypot(p.x - o.points[0].x, p.y - o.points[0].y) - half)
  let d = Infinity
  for (const [a, b] of outlineSegments(s, o)) d = Math.min(d, distToSegment(p, a, b))
  return Math.max(0, d - half)
}

/** Distance from `p` to the shape's outline itself (its line), even inside a filled shape. */
export function distanceToOutline(s: Shape, p: Vec): number {
  const o = getOutline(s)
  if (o.points.length === 1) return Math.hypot(p.x - o.points[0].x, p.y - o.points[0].y)
  let d = Infinity
  for (const [a, b] of outlineSegments(s, o)) d = Math.min(d, distToSegment(p, a, b))
  return d
}

/** Does the segment a–b (an eraser stroke) touch the shape? */
export function segmentHitsShape(s: Shape, a: Vec, b: Vec, tolerance: number): boolean {
  const len = Math.hypot(b.x - a.x, b.y - a.y)
  const steps = Math.max(1, Math.ceil(len / Math.max(tolerance, 1)))
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    if (hitTest(s, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, tolerance)) return true
  }
  return false
}

/** Marquee rule: the box fully contains the shape, or crosses its outline. */
export function intersectsBox(s: Shape, box: Box): boolean {
  const b = getBounds(s)
  if (!boxesOverlap(b, box)) return false
  if (boxContainsBox(box, b)) return true
  const o = getOutline(s)
  if (o.points.length === 1) return boxContainsPoint(box, o.points[0])
  for (const [a, c] of segments(o)) if (segmentIntersectsBox(a, c, box)) return true
  return false
}

// ---------- transforms ----------

/**
 * Moved copies → the shape they were moved from (only x and y differ). Dragging makes a new
 * shape object on every pointer move; drawing and measuring the original, offset, reuses its
 * cached paths, bounds and text layout instead of rebuilding them each frame.
 */
const movedFrom = new WeakMap<Shape, Shape>()

/** The shape `s` is a moved copy of (same in all but x/y), if it is one. */
export const movedOrigin = (s: Shape): Shape | undefined => movedFrom.get(s)

export const translateShape = <T extends Shape>(s: T, dx: number, dy: number): T => {
  const moved = { ...s, x: s.x + dx, y: s.y + dy }
  movedFrom.set(moved, movedFrom.get(s) ?? s)
  return moved
}

const MIN_BOX = 8

/**
 * Resize `s` with the affine map `map` (page → page), whose scale factors are sx/sy (they may be
 * negative when the user drags a handle past the opposite side, which mirrors the shape).
 * Freehand strokes always scale their thickness with them; shapes, lines and arrows do too
 * when `scaleStrokes` (resizing a group as a whole), but keep it when resized on their own.
 */
export function resizeShape(s: Shape, map: (p: Vec) => Vec, sx: number, sy: number, scaleStrokes = false): Shape {
  const next = resizeGeometry(s, map, sx, sy)
  if (!scaleStrokes || (s.type !== 'geo' && s.type !== 'line' && s.type !== 'arrow')) return next
  const k = Math.sqrt(Math.abs(sx * sy))
  const scaled = scaleStroke(next, k)
  return scaled.type === 'geo' ? scaleCorners(scaled, k) : scaled
}

/**
 * Mirror a shape left↔right (`axis` 'h') or top↔bottom ('v') about the line through `c`.
 * Paths mirror their points; everything else moves to its mirrored place, turns the other way,
 * and mirrors its content (a shape's outline, a text block, a note, an image).
 */
export function flipShape(s: Shape, axis: 'h' | 'v', c: Vec): Shape {
  const h = axis === 'h'
  const map = (p: Vec): Vec => (h ? { x: 2 * c.x - p.x, y: p.y } : { x: p.x, y: 2 * c.y - p.y })
  switch (s.type) {
    case 'draw':
    case 'highlight':
    case 'fill': {
      const o = map({ x: s.x, y: s.y })
      return { ...s, x: o.x, y: o.y, points: s.points.map((v, i) => ((i % 2 === 0) === h ? -v : v)) }
    }
    case 'line':
    case 'arrow':
      return mapLinear(s, map)
  }
  const r = s as RotatableShape
  const b = getLocalBox(r)
  const centre = map(boxCenter(b))
  const moved = { ...r, x: centre.x - b.w / 2, y: centre.y - b.h / 2, ...(r.rotation ? { rotation: -r.rotation } : {}) }
  // The object itself mirrors too (its outline, text, picture), in its own frame.
  return h ? { ...moved, flipX: !moved.flipX || undefined } : { ...moved, flipY: !moved.flipY || undefined }
}

function resizeGeometry(s: Shape, map: (p: Vec) => Vec, sx: number, sy: number): Shape {
  if (isRotatable(s) && s.rotation) {
    // Rotated box: move its centre with the map and scale its own width/height.
    const b = getLocalBox(s)
    const c = map(boxCenter(b))
    const min = isHtmlShape(s) ? 40 : MIN_BOX
    if (s.type === 'text') {
      const fontSize = sy === 1 ? s.fontSize : Math.max(4, s.fontSize * Math.abs(sy))
      const next = textResized(s, Math.max(fontSize, b.w * Math.abs(sx)), fontSize, sy === 1)
      const l = getTextLayout(next)
      return { ...next, x: c.x - l.width / 2, y: c.y - l.height / 2 }
    }
    const w = Math.max(min, s.w * Math.abs(sx))
    const h = Math.max(min, s.h * Math.abs(sy))
    return { ...s, w, h, x: c.x - w / 2, y: c.y - h / 2 }
  }
  if (isBoxShape(s)) {
    const a = map({ x: s.x, y: s.y })
    const b = map({ x: s.x + s.w, y: s.y + s.h })
    const min = isHtmlShape(s) ? 40 : MIN_BOX
    return {
      ...s,
      x: Math.min(a.x, b.x),
      y: Math.min(a.y, b.y),
      w: Math.max(min, Math.abs(b.x - a.x)),
      h: Math.max(min, Math.abs(b.y - a.y)),
    }
  }
  switch (s.type) {
    case 'draw':
    case 'highlight':
    case 'fill': {
      const o = map({ x: s.x, y: s.y })
      const points = s.points.map((v, i) => (i % 2 === 0 ? v * sx : v * sy))
      // A drawing scaled up or down keeps its look: its lines scale with it.
      return scaleStroke({ ...s, x: o.x, y: o.y, points }, Math.sqrt(Math.abs(sx * sy)))
    }
    case 'line':
    case 'arrow':
      return mapLinear(s, map)
    case 'text': {
      // Side handles re-wrap; top/bottom and corner handles also scale the font.
      const { width, height } = getTextLayout(s)
      const a = map({ x: s.x, y: s.y })
      const b = map({ x: s.x + width, y: s.y + height })
      const fontSize = sy === 1 ? s.fontSize : Math.max(4, s.fontSize * Math.abs(sy))
      const w = Math.max(fontSize, Math.abs(b.x - a.x))
      return { ...textResized(s, w, fontSize, sy === 1), x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }
    }
  }
  return s
}

/**
 * New width/font size for a resized text shape. A side handle (`rewrap`) gives free-form text a
 * fixed width it wraps to; other handles only scale the font, so free-form text stays free-form.
 */
function textResized(s: TextShape, w: number, fontSize: number, rewrap: boolean): TextShape {
  if (s.autoWidth && rewrap) return { ...s, w, fontSize, autoWidth: undefined }
  return { ...s, w, fontSize }
}

/**
 * Lasso rule: the shape lies entirely inside the closed loop `poly`. Its outline points and
 * the midpoints between them are tested, so a concave lasso that cuts across an edge between
 * two sample points still excludes the shape.
 */
export function enclosedByLasso(s: Shape, poly: readonly Vec[], polyBounds: Box): boolean {
  if (!boxesOverlap(polyBounds, getBounds(s))) return false
  const pts = getOutline(s).points
  for (let i = 0; i < pts.length; i++) {
    if (!pointInPolygon(pts[i], poly)) return false
    const next = pts[i + 1]
    if (next && !pointInPolygon({ x: (pts[i].x + next.x) / 2, y: (pts[i].y + next.y) / 2 }, poly)) return false
  }
  return pts.length > 0
}
