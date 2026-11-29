import { taskStrikeProgress } from './anim'
import { tickPoints } from './checklist'
import { fitGeoText, fitNoteText, noteAlign, notePadding, paperMarks, fontFor, getBounds, getStrokeWidth, getTextLayout, isHighlighter, movedOrigin, layoutText, listMarkers, notePin, taskBox, textLineX } from './geometry'
import type { GeoShape, TextFormat, TextShape } from './types'
import { DEFAULT_PIN_COLOR, LINE_HEIGHT, mix, noteSwatchOf, resolveColor, textBoxColor, type ResolvedColor } from './palette'
import { chiselD, dashArray, getShapePaths, highlighterLines } from './paths'
import { shapeClipD } from './mask'
import type { HtmlShape, Shape } from './types'
import { chalkFringe, chalkInk } from './chalk'

/** Everything needed to turn color tokens into pixels. */
export interface DrawContext {
  dark: boolean
  customColors: Record<string, string>
}

export const colorsFor = (s: Shape, dc: DrawContext): ResolvedColor => resolveColor(s.style.color, dc.dark, dc.customColors)

/** Colours for a shape's inside: its own fill colour if it has one, else the outline colour. */
export const fillColorsFor = (s: Shape, dc: DrawContext): ResolvedColor =>
  s.type === 'geo' && s.fillColor ? resolveColor(s.fillColor, dc.dark, dc.customColors) : colorsFor(s, dc)

/** Opacity of highlighter ink. */
export const HIGHLIGHT_ALPHA = 0.55

const pathCache = new WeakMap<Shape, { main: Path2D; extra: Path2D | null }>()

function getPath2D(s: Parameters<typeof getShapePaths>[0]) {
  let p = pathCache.get(s)
  if (!p) {
    const { d, extra } = getShapePaths(s)
    p = { main: new Path2D(d), extra: extra ? new Path2D(extra) : null }
    pathCache.set(s, p)
  }
  return p
}

const HATCH_GAP = 8

const chiselCache = new WeakMap<Shape, Path2D>()

/** Highlighter ink of a shape as a filled chisel-nib path (cached per shape). */
function chiselPath(s: Parameters<typeof highlighterLines>[0]): Path2D {
  let p = chiselCache.get(s)
  if (!p) {
    p = new Path2D(chiselD(highlighterLines(s), getStrokeWidth(s)))
    chiselCache.set(s, p)
  }
  return p
}

/**
 * Draws one canvas-rendered shape in page space (the caller has applied the camera transform).
 * HTML shapes (notes, media, links) are skipped here; see `drawHtmlShapeFallback` for exports.
 */
export function drawShape(ctx: CanvasRenderingContext2D, s: Shape, dc: DrawContext) {
  // A moved copy (dragging): draw the original, shifted, with its cached paths.
  const origin = movedOrigin(s)
  if (origin) {
    ctx.save()
    ctx.translate(s.x - origin.x, s.y - origin.y)
    drawShape(ctx, origin, dc)
    ctx.restore()
    return
  }
  const c = colorsFor(s, dc)
  const width = getStrokeWidth(s)
  ctx.save()
  ctx.globalAlpha *= s.style.opacity ?? 1
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = width
  // Highlighter ink (strokes, and shapes snapped from them): translucent, blended like a marker.
  const marker = isHighlighter(s)
  const ink = marker ? c.highlight : c.solid
  if (marker) {
    ctx.globalAlpha *= HIGHLIGHT_ALPHA
    if (!dc.dark) ctx.globalCompositeOperation = 'multiply'
  }

  switch (s.type) {
    case 'draw':
    case 'highlight': {
      const color = ink
      if (s.type === 'highlight') {
        // A marker: a flat, slanted chisel tip (square-cut ends), not a round brush.
        ctx.fillStyle = color
        ctx.fill(chiselPath(s))
        break
      }
      // Chalk: the same stroke, its ink a porous grain, its edges crumbly (chalk.ts).
      const chalk = s.type === 'draw' && !!s.chalk
      const body = chalk ? chalkInk(ctx, color) : color
      if (s.points.length <= 2) {
        ctx.fillStyle = body
        ctx.beginPath()
        ctx.arc(s.x + (s.points[0] ?? 0), s.y + (s.points[1] ?? 0), width / 2, 0, Math.PI * 2)
        ctx.fill()
      } else if (getShapePaths(s).inkFill) {
        // Pressure stroke: its varying width is drawn as a filled outline.
        ctx.fillStyle = body
        ctx.fill(getPath2D(s).main, 'nonzero')
        if (chalk) {
          ctx.strokeStyle = chalkInk(ctx, color, true)
          ctx.lineWidth = chalkFringe(width)
          ctx.stroke(getPath2D(s).main)
        }
      } else {
        ctx.strokeStyle = body
        // Pen strokes follow the line style too (dashed / dotted); highlighter stays solid.
        if (s.type === 'draw') ctx.setLineDash(dashArray(s.style.dash, width))
        ctx.stroke(getPath2D(s).main)
        if (chalk) {
          ctx.strokeStyle = chalkInk(ctx, color, true)
          ctx.lineWidth = width + chalkFringe(width) * 2
          ctx.stroke(getPath2D(s).main)
        }
      }
      break
    }
    case 'fill': {
      const alpha = ctx.globalAlpha
      ctx.globalAlpha = alpha * (s.fillOpacity ?? 1)
      // Tinted or hatched like the shape it was cut from; else solid (a bucket fill).
      if (s.fillStyle) fillPath(ctx, getPath2D(s).main, { ...s, style: { ...s.style, fill: s.fillStyle } }, c, 'evenodd')
      else {
        ctx.fillStyle = c.solid
        ctx.fill(getPath2D(s).main, 'evenodd')
      }
      ctx.globalAlpha = alpha * (s.lineOpacity ?? 1)
      // A shape the eraser cut into: its outline follows the cut.
      if (s.outlineColor) {
        ctx.strokeStyle = resolveColor(s.outlineColor, dc.dark, dc.customColors).solid
        ctx.lineJoin = 'miter'
        ctx.miterLimit = 4
        ctx.setLineDash(dashArray(s.style.dash, width))
        ctx.stroke(getPath2D(s).main)
      }
      break
    }
    case 'geo': {
      const { main, extra } = getPath2D(s)
      // Fill and outline each have their own opacity (on top of the shape's).
      const alpha = ctx.globalAlpha
      ctx.globalAlpha = alpha * (s.fillOpacity ?? 1)
      fillPath(ctx, main, s, fillColorsFor(s, dc))
      ctx.globalAlpha = alpha * (s.lineOpacity ?? 1)
      // Crisp corners on squares and polygons (rounding is the shape's own corner radius).
      ctx.lineJoin = 'miter'
      ctx.miterLimit = 4
      if (s.highlighter && !s.noStroke) {
        ctx.fillStyle = ink
        ctx.fill(chiselPath(s))
      } else if (!s.noStroke) {
        ctx.strokeStyle = ink
        ctx.setLineDash(dashArray(s.style.dash, width))
        ctx.stroke(main)
        if (extra) ctx.stroke(extra)
      }
      if (s.checklist === 'done') {
        // A checked checklist box: its tick, in the box's own ink.
        const [a, b, c2] = tickPoints({ x: s.x, y: s.y, w: s.w, h: s.h })
        ctx.setLineDash([])
        ctx.lineJoin = 'round'
        ctx.lineWidth = width * 1.3
        ctx.strokeStyle = ink
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.lineTo(c2.x, c2.y)
        ctx.stroke()
      }
      ctx.globalAlpha = alpha
      if (s.text?.trim()) {
        ctx.setLineDash([])
        ctx.globalCompositeOperation = 'source-over'
        drawGeoText(ctx, s, geoTextColor(s, c, fillColorsFor(s, dc)))
      }
      break
    }
    case 'line':
    case 'arrow': {
      if (s.highlighter) {
        ctx.fillStyle = ink
        ctx.fill(chiselPath(s))
        break
      }
      const { main, extra } = getPath2D(s)
      ctx.strokeStyle = ink
      ctx.setLineDash(dashArray(s.style.dash, width))
      ctx.stroke(main)
      if (extra) {
        ctx.setLineDash([])
        ctx.stroke(extra)
      }
      break
    }
    case 'text': {
      const layout = getTextLayout(s)
      rotateAroundBox(ctx, s.x, s.y, layout.width, layout.height, s.rotation)
      mirrorInBox(ctx, s.x, s.y, layout.width, layout.height, s)
      clipErased(ctx, s)
      const anchor = s.align === 'center' ? s.x + layout.gutter + (layout.width - layout.gutter) / 2 : s.align === 'right' ? s.x + layout.width : s.x + layout.gutter
      drawTextLines(ctx, layout.lines, anchor, s.y, s.fontSize, c.solid, s, Infinity, s.align ?? 'left')
      if (layout.gutter) drawTextGutter(ctx, s, c.solid)
      break
    }
  }
  ctx.restore()
}

/**
 * While a text block is being typed into (the edit overlay shows its text), its gutter still
 * shows on the canvas: checklist boxes and list markers.
 */
export function drawTextDecorations(ctx: CanvasRenderingContext2D, s: TextShape, dc: DrawContext) {
  const layout = getTextLayout(s)
  if (!layout.gutter) return
  ctx.save()
  ctx.globalAlpha *= s.style.opacity ?? 1
  rotateAroundBox(ctx, s.x, s.y, layout.width, layout.height, s.rotation)
  drawTextGutter(ctx, s, colorsFor(s, dc).solid)
  ctx.restore()
}

/**
 * Text colour inside a geometric shape: the chosen one, else the shape's colour, or (on a solid
 * fill of that same colour) white/black, whichever reads better.
 */
export function geoTextColor(s: GeoShape, c: ResolvedColor, fill: ResolvedColor = c) {
  if (s.textColor) return s.textColor
  if (s.style.fill !== 'solid') return c.solid
  return luminance(fill.solid) > 0.55 ? '#1d1d1d' : '#ffffff'
}

function luminance(hex: string) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return 0
  const n = parseInt(m[1], 16)
  return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
}

/** Centred, auto-sized text inside a geometric shape (rotating with it). */
function drawGeoText(ctx: CanvasRenderingContext2D, s: GeoShape, color: string) {
  const { fontSize, layout, box, top } = fitGeoText(s)
  ctx.save()
  rotateAroundBox(ctx, s.x, s.y, s.w, s.h, s.rotation)
  drawTextLines(ctx, layout.lines, s.x + box.x + box.w / 2, s.y + top, fontSize, color, s, Infinity, 'center')
  ctx.restore()
}

/**
 * Checklist boxes in the text's gutter, and for ticked items a strike-through across every line
 * of the paragraph (in the text colour), drawn left to right as it animates in.
 */
export function drawTextGutter(ctx: CanvasRenderingContext2D, s: TextShape, color: string) {
  const layout = getTextLayout(s)
  const { lines, paras } = layout
  const lh = s.fontSize * LINE_HEIGHT
  const lw = Math.max(1, s.fontSize / 12)
  ctx.font = fontFor(s.fontSize, s)
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = lw
  ctx.setLineDash([])
  lines.forEach((line, i) => {
    const p = paras[i]
    const task = s.tasks?.[p]
    if (task == null) return
    if (i === 0 || paras[i - 1] !== p) {
      const b = taskBox(s, i)
      ctx.beginPath()
      ctx.roundRect(b.x, b.y, b.w, b.h, b.w * 0.18)
      ctx.stroke()
      if (task) {
        ctx.beginPath()
        ctx.moveTo(b.x + b.w * 0.22, b.y + b.h * 0.52)
        ctx.lineTo(b.x + b.w * 0.43, b.y + b.h * 0.74)
        ctx.lineTo(b.x + b.w * 0.8, b.y + b.h * 0.28)
        ctx.lineWidth = lw * 1.4
        ctx.stroke()
        ctx.lineWidth = lw
      }
    }
    // Strike-through: the paragraph's lines share one progress, line by line.
    const progress = taskStrikeProgress(s.id, p, !!task)
    if (progress <= 0) return
    const first = paras.indexOf(p)
    const count = paras.lastIndexOf(p) - first + 1
    const local = Math.min(1, Math.max(0, progress * count - (i - first)))
    const full = ctx.measureText(line.trimEnd()).width
    const w = full * local
    if (w <= 0) return
    const y = s.y + i * lh + lh / 2
    ctx.fillRect(textLineX(s, layout, full), y - lw / 2, w, lw)
  })
  // List markers, right-aligned in the gutter on each paragraph's first line.
  const markers = listMarkers(s)
  if (!s.list) return
  ctx.font = fontFor(s.fontSize, { ...s, bold: s.list === 'number' ? s.bold : true })
  ctx.textAlign = 'right'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = color
  lines.forEach((_, i) => {
    const p = paras[i]
    if (!markers[p] || (i > 0 && paras[i - 1] === p)) return
    ctx.fillText(markers[p], s.x + layout.gutter - s.fontSize * 0.35, s.y + i * lh + lh / 2)
  })
  ctx.textAlign = 'left'
}

/** Rotate the context about the centre of a box (no-op for 0). */
/** Mirror the context within a box (flipX/flipY of a text block, note or image). */
/** Brush-erased areas of a text or HTML object cut out (in its own frame: call after turning and mirroring). */
function clipErased(ctx: CanvasRenderingContext2D, s: Shape) {
  const d = shapeClipD(s, s.x, s.y)
  if (d) ctx.clip(new Path2D(d), 'evenodd')
}

function mirrorInBox(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, f: { flipX?: boolean; flipY?: boolean }) {
  if (!f.flipX && !f.flipY) return
  ctx.translate(x + w / 2, y + h / 2)
  ctx.scale(f.flipX ? -1 : 1, f.flipY ? -1 : 1)
  ctx.translate(-(x + w / 2), -(y + h / 2))
}

function rotateAroundBox(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rotation = 0) {
  if (!rotation) return
  ctx.translate(x + w / 2, y + h / 2)
  ctx.rotate(rotation)
  ctx.translate(-(x + w / 2), -(y + h / 2))
}

/** Lines of text with optional bold/italic/underline, matching the CSS of the edit overlay. */
function drawTextLines(
  ctx: CanvasRenderingContext2D,
  lines: readonly string[],
  x: number,
  y: number,
  fontSize: number,
  color: string,
  fmt: TextFormat,
  maxLines = Infinity,
  align: 'left' | 'center' | 'right' = 'left',
) {
  const lh = fontSize * LINE_HEIGHT
  ctx.font = fontFor(fontSize, fmt)
  ctx.fillStyle = color
  ctx.textBaseline = 'middle' // matches how CSS centres glyphs in a line box (the edit overlay)
  ctx.textAlign = align
  lines.slice(0, maxLines).forEach((line, i) => {
    const cy = y + i * lh + lh / 2
    ctx.fillText(line, x, cy)
    if ((fmt.underline || fmt.strike) && line) {
      const w = ctx.measureText(line).width
      const left = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x
      const t = Math.max(1, fontSize / 14)
      if (fmt.underline) ctx.fillRect(left, cy + fontSize * 0.42, w, t)
      if (fmt.strike) ctx.fillRect(left, cy - t / 2, w, t)
    }
  })
  ctx.textAlign = 'left'
}

function fillPath(ctx: CanvasRenderingContext2D, path: Path2D, s: Shape, c: ResolvedColor, rule: CanvasFillRule = 'nonzero') {
  switch (s.style.fill) {
    case 'semi':
      ctx.fillStyle = c.semi
      ctx.fill(path, rule)
      return
    case 'solid':
      ctx.fillStyle = c.solid
      ctx.fill(path, rule)
      return
    case 'pattern': {
      ctx.fillStyle = c.semi
      ctx.fill(path, rule)
      const b = getBounds(s)
      ctx.save()
      ctx.clip(path, rule)
      ctx.strokeStyle = c.solid
      ctx.globalAlpha *= 0.45
      ctx.lineWidth = 1.5
      ctx.beginPath()
      for (let d = -b.h; d < b.w; d += HATCH_GAP) {
        ctx.moveTo(b.x + d, b.y + b.h)
        ctx.lineTo(b.x + d + b.h, b.y)
      }
      ctx.stroke()
      ctx.restore()
      return
    }
  }
}

// ---------- HTML shapes, for image export / thumbnails ----------

/** Plain text from Markdown source: enough for previews and image exports. */
export function markdownToPlain(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, (m) => m.replace(/```\w*\n?/g, ''))
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+\[( |x)\]\s+/gim, (_m, x: string) => (x.trim() ? '☑ ' : '☐ '))
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .replace(/^\s*>\s?/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/(^|[^*])\*([^*]+)\*/g, '$1$2')
}

/**
 * Draws a static stand-in for an HTML shape: notes with their text, images (if `images`
 * has the decoded element), and cards for video and links.
 */
/** A sticker's push-pin (canvas): its shadow on the paper, the head, a highlight. */
export function drawNotePin(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string, at?: 'left' | 'right') {
  const { cx, cy, r } = notePin(w, h, at)
  const px = x + cx
  const py = y + cy
  ctx.save()
  ctx.fillStyle = 'rgba(0,0,0,0.2)'
  ctx.beginPath()
  ctx.ellipse(px + r * 0.35, py + r * 0.45, r, r * 0.9, 0, 0, Math.PI * 2)
  ctx.fill()
  const g = ctx.createRadialGradient(px - r * 0.35, py - r * 0.4, r * 0.1, px, py, r)
  g.addColorStop(0, mix(color, '#ffffff', 0.45))
  g.addColorStop(0.55, color)
  g.addColorStop(1, mix(color, '#000000', 0.35))
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(px, py, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = 'rgba(255,255,255,0.55)'
  ctx.beginPath()
  ctx.ellipse(px - r * 0.32, py - r * 0.35, r * 0.38, r * 0.26, -0.5, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

export function drawHtmlShapeFallback(
  ctx: CanvasRenderingContext2D,
  s: HtmlShape,
  dc: DrawContext,
  images: Map<string, CanvasImageSource>,
) {
  ctx.save()
  ctx.globalAlpha *= s.style.opacity ?? 1
  rotateAroundBox(ctx, s.x, s.y, s.w, s.h, s.rotation)
  mirrorInBox(ctx, s.x, s.y, s.w, s.h, s)
  clipErased(ctx, s)
  const card = (fill: string) => {
    ctx.beginPath()
    ctx.roundRect(s.x, s.y, s.w, s.h, s.type === 'note' ? 3 : 8)
    ctx.fillStyle = fill
    ctx.fill()
  }
  const text = (str: string, color: string, size: number, pad: number, fmt: TextFormat = {}) => {
    const { lines } = layoutText(str, size, Math.max(10, s.w - pad * 2), fmt)
    const max = Math.max(0, Math.floor((s.h - pad * 2) / (size * LINE_HEIGHT)))
    drawTextLines(ctx, lines, s.x + pad, s.y + pad, size, color, fmt, max)
  }
  switch (s.type) {
    case 'note': {
      const align = noteAlign(s)
      const pad = notePadding(s)
      const ax = align === 'left' ? s.x + pad : align === 'right' ? s.x + s.w - pad : s.x + s.w / 2
      if (s.bare) {
        // A text box: just its text, from the top.
        const { fontSize, layout } = fitNoteText(markdownToPlain(s.text), s.w, s.h, s)
        drawTextLines(ctx, layout.lines, ax, s.y + pad, fontSize, textBoxColor(s, dc.dark, dc.customColors), s, Infinity, align)
        break
      }
      const sw = noteSwatchOf(s)
      card(sw.fill)
      // Its paper's texture, faint, in the text's colour.
      const marks = paperMarks(s.paperPattern, s.w, s.h)
      if (marks.lines.length || marks.dots.length) {
        ctx.save()
        ctx.globalAlpha *= 0.16
        ctx.strokeStyle = ctx.fillStyle = s.textColor ?? sw.text
        ctx.lineWidth = 1
        ctx.beginPath()
        for (const [x0, y0, x1, y1] of marks.lines) {
          ctx.moveTo(s.x + x0, s.y + y0)
          ctx.lineTo(s.x + x1, s.y + y1)
        }
        ctx.stroke()
        for (const [dx, dy] of marks.dots) {
          ctx.beginPath()
          ctx.arc(s.x + dx, s.y + dy, 1.4, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.restore()
      }
      // Auto-sized to the note, like the live note; centred up and down, lined up as chosen.
      const { fontSize, layout } = fitNoteText(markdownToPlain(s.text), s.w, s.h, s)
      const top = s.y + (s.h - layout.height) / 2
      drawTextLines(ctx, layout.lines, ax, top, fontSize, s.textColor ?? sw.text, s, Infinity, align)
      if (!s.noPin) drawNotePin(ctx, s.x, s.y, s.w, s.h, s.pinColor ?? DEFAULT_PIN_COLOR, s.pinAt)
      break
    }
    case 'image': {
      const img = images.get(s.src)
      if (img) ctx.drawImage(img, s.x, s.y, s.w, s.h)
      else card(dc.dark ? '#2a2f37' : '#e5e7eb')
      break
    }
    case 'video': {
      card('#111')
      ctx.fillStyle = '#fff'
      const r = Math.min(s.w, s.h) * 0.12
      const cx = s.x + s.w / 2
      const cy = s.y + s.h / 2
      ctx.beginPath()
      ctx.moveTo(cx - r * 0.6, cy - r)
      ctx.lineTo(cx + r, cy)
      ctx.lineTo(cx - r * 0.6, cy + r)
      ctx.fill()
      break
    }
    case 'embed':
    case 'bookmark': {
      card(dc.dark ? '#22262d' : '#ffffff')
      ctx.strokeStyle = dc.dark ? '#3a3f48' : '#d0d5dc'
      ctx.lineWidth = 1
      ctx.stroke()
      text(`${hostOf(s.url)}\n${s.url}`, dc.dark ? '#e6e6e6' : '#1d1d1d', 14, 14)
      break
    }
  }
  ctx.restore()
}

export function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}
