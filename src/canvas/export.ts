import { colorsFor, drawHtmlShapeFallback, drawShape, fillColorsFor, geoTextColor, HIGHLIGHT_ALPHA, hostOf, markdownToPlain, type DrawContext } from './draw'
import { fitGeoText, fitNoteText, noteAlign, notePadding, paperMarks, getBounds, getStrokeWidth, getTextLayout, isHighlighter, layoutText, listMarkers, measureWidth, notePin, taskBox, textLineX } from './geometry'
import { expandBox, unionBoxes, type Box } from './math'
import { CANVAS_BACKGROUND, DEFAULT_PIN_COLOR, fontFamilyFor, LINE_HEIGHT, noteSwatchOf, resolveColor, textBoxColor } from './palette'
import { chiselD, dashArray, getShapePaths, highlighterLines } from './paths'
import { checklistDecor, drawChecklistStrikes, tickPoints } from './checklist'
import { splitHtmlLayers } from './layers'
import { shapeClipD } from './mask'
import { isHtmlShape, type HtmlShape, type Shape, type TextFormat } from './types'

/*
 * Image export: PNG (and thumbnails) via the same Canvas 2D drawing code as the editor, and
 * SVG via the same path data. HTML shapes are exported as static stand-ins (notes as text,
 * images as images, embeds/videos as cards).
 */

export interface ExportOptions {
  /** Pixels per page unit. */
  scale?: number
  padding?: number
  background?: boolean
  dark?: boolean
  customColors?: Record<string, string>
  /** SVG only: show exactly this page area (cropped), instead of the shapes' bounds. */
  bounds?: Box
}

const exportBounds = (shapes: readonly Shape[], padding: number): Box | null => {
  const b = unionBoxes(shapes.map(getBounds))
  return b && expandBox(b, padding)
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

/** Render shapes into a new canvas. Returns null when there's nothing to draw. */
export async function renderToCanvas(shapes: readonly Shape[], opts: ExportOptions = {}): Promise<HTMLCanvasElement | null> {
  const { scale = 2, padding = 32, background = true, dark = false, customColors = {} } = opts
  const b = exportBounds(shapes, padding)
  if (!b) return null
  const canvas = document.createElement('canvas')
  // Browsers cap canvas area (~16k × 16k, less on phones); shrink rather than fail.
  const s = Math.min(scale, 8192 / Math.max(b.w, b.h, 1))
  canvas.width = Math.max(1, Math.ceil(b.w * s))
  canvas.height = Math.max(1, Math.ceil(b.h * s))
  const ctx = canvas.getContext('2d')!
  if (background) {
    ctx.fillStyle = dark ? CANVAS_BACKGROUND.dark : CANVAS_BACKGROUND.light
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }
  ctx.setTransform(s, 0, 0, s, -b.x * s, -b.y * s)

  const dc: DrawContext = { dark, customColors }
  const images = new Map<string, CanvasImageSource>()
  await Promise.all(
    shapes
      .filter((x): x is HtmlShape & { type: 'image' } => x.type === 'image')
      .map(async (x) => {
        const img = await loadImage(x.src)
        if (img) images.set(x.src, img)
      }),
  )
  // Same stacking as the editor: HTML shapes under the canvas, canvas shapes, HTML shapes over it.
  const layers = splitHtmlLayers(shapes)
  for (const x of layers.under) drawHtmlShapeFallback(ctx, x, dc, images)
  const decor = checklistDecor(shapes, dc)
  for (const x of shapes) {
    if (isHtmlShape(x)) continue
    ctx.globalAlpha = decor.dim.get(x.id) ?? 1
    drawShape(ctx, x, dc)
    ctx.globalAlpha = 1
  }
  drawChecklistStrikes(ctx, decor)
  for (const x of layers.over) drawHtmlShapeFallback(ctx, x, dc, images)
  return canvas
}

export async function exportPng(shapes: readonly Shape[], opts?: ExportOptions): Promise<Blob | null> {
  const canvas = await renderToCanvas(shapes, opts)
  if (!canvas) return null
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'))
}

/** Small PNG data URL for the canvas drawer, or null for an empty canvas. */
export async function renderThumbnail(shapes: readonly Shape[], opts: ExportOptions & { width?: number } = {}) {
  const b = exportBounds(shapes, 24)
  if (!b) return null
  const width = opts.width ?? 320
  const scale = Math.min(1, width / Math.max(b.w, b.h * 1.6, 1)) * 1.5
  const canvas = await renderToCanvas(shapes, { ...opts, scale, padding: 24 })
  return canvas?.toDataURL('image/png') ?? null
}

// ---------- SVG ----------

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * The Chalk brush's look in SVG: fractal noise as the ink's coverage (pores where it's low),
 * and a slight displacement of the edges so they crumble. `width`: the stroke's width (the
 * edge displacement scales with it).
 */
export function chalkFilterSvg(id: string, width: number): string {
  const rough = Math.max(0.6, Math.min(3, width * 0.12))
  return (
    `<defs><filter id="${id}" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">` +
    `<feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="7" result="grain"/>` +
    `<feDisplacementMap in="SourceGraphic" in2="grain" scale="${rough}" xChannelSelector="R" yChannelSelector="G" result="rough"/>` +
    `<feColorMatrix in="grain" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -2.2 1.75" result="pores"/>` +
    `<feComposite in="rough" in2="pores" operator="in"/>` +
    `</filter></defs>`
  )
}

export function exportSvg(shapes: readonly Shape[], opts: ExportOptions = {}): string | null {
  const { padding = 32, background = true, dark = false, customColors = {} } = opts
  const b = opts.bounds ?? exportBounds(shapes, padding)
  if (!b) return null
  const dc: DrawContext = { dark, customColors }
  const defs: string[] = []
  const body: string[] = []

  const layers = splitHtmlLayers(shapes)
  const ordered: Shape[] = [...layers.under, ...shapes.filter((s) => !isHtmlShape(s)), ...layers.over]
  const decor = checklistDecor(shapes, dc)
  for (const s of ordered) {
    const op = (s.style.opacity ?? 1) * (decor.dim.get(s.id) ?? 1)
    // Paths already have rotation baked in; boxes and text rotate as a group about their centre.
    const rot = s.type !== 'geo' && 'rotation' in s && s.rotation ? s.rotation : 0
    const b0 = rot ? getBounds({ ...s, rotation: 0 } as Shape) : null
    // Mirrored text, notes and images (shapes have their mirroring baked into their outline).
    const flip = s.type !== 'geo' && 'flipX' in s && (s.flipX || s.flipY) ? s : null
    const fb = flip ? getBounds({ ...s, rotation: 0 } as Shape) : null
    const flipT = flip && fb
      ? `translate(${fb.x + fb.w / 2} ${fb.y + fb.h / 2}) scale(${flip.flipX ? -1 : 1} ${flip.flipY ? -1 : 1}) translate(${-(fb.x + fb.w / 2)} ${-(fb.y + fb.h / 2)})`
      : ''
    const turnT = rot && b0 ? `rotate(${(rot * 180) / Math.PI} ${b0.x + b0.w / 2} ${b0.y + b0.h / 2})` : ''
    const rotAttr = turnT || flipT ? ` transform="${[turnT, flipT].filter(Boolean).join(' ')}"` : ''
    // Brush-erased areas (text and HTML objects): cut out in the object's own (turned) frame.
    const clipD = shapeClipD(s, s.x, s.y)
    let clipAttr = ''
    if (clipD) {
      const id = `erased-${defs.length}`
      defs.push(`<clipPath id="${id}" clipPathUnits="userSpaceOnUse"><path d="${clipD}" clip-rule="evenodd"/></clipPath>`)
      clipAttr = ` clip-path="url(#${id})"`
    }
    const g = (inner: string) => {
      const content = clipAttr ? `<g${clipAttr}>${inner}</g>` : inner
      body.push(op < 1 || rotAttr ? `<g${op < 1 ? ` opacity="${op}"` : ''}${rotAttr}>${content}</g>` : content)
    }
    const c = colorsFor(s, dc)
    const width = getStrokeWidth(s)
    switch (s.type) {
      case 'highlight':
        g(`<path d="${chiselD(highlighterLines(s), width)}" fill="${c.highlight}" fill-opacity="${HIGHLIGHT_ALPHA}"/>`)
        break
      case 'draw': {
        const color = c.solid
        // Chalk: the same path through a grain filter (fractal noise cutting pores into the ink
        // and roughening its edges), like chalk.ts draws it on screen.
        const chalk = s.chalk ? `cf-chalk-${s.id.replace(/[^a-zA-Z0-9_-]/g, '')}` : null
        const filter = chalk ? ` filter="url(#${chalk})"` : ''
        if (chalk) g(chalkFilterSvg(chalk, width))
        g(
          s.points.length <= 2
            ? `<circle cx="${s.x + (s.points[0] ?? 0)}" cy="${s.y + (s.points[1] ?? 0)}" r="${width / 2}" fill="${color}"${filter}/>`
            : getShapePaths(s).inkFill
              ? `<path d="${getShapePaths(s).d}" fill="${color}" fill-rule="nonzero"${filter}/>`
              : `<path d="${getShapePaths(s).d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${filter}${
                dashArray(s.style.dash, width).length ? ` stroke-dasharray="${dashArray(s.style.dash, width).join(' ')}"` : ''
              }/>`,
        )
        break
      }
      case 'fill': {
        const dash = dashArray(s.style.dash, width)
        const outline = s.outlineColor
          ? ` stroke="${resolveColor(s.outlineColor, dark, customColors).solid}" stroke-width="${width}" stroke-linejoin="miter"${dash.length ? ` stroke-dasharray="${dash.join(' ')}"` : ''}`
          : ''
        const fo = s.fillOpacity !== undefined && s.fillOpacity < 1 ? ` fill-opacity="${s.fillOpacity}"` : ''
        const lo = s.outlineColor && s.lineOpacity !== undefined && s.lineOpacity < 1 ? ` stroke-opacity="${s.lineOpacity}"` : ''
        // Tinted or hatched like the shape it was cut from; else solid.
        let paint = c.solid
        if (s.fillStyle === 'semi') paint = c.semi
        else if (s.fillStyle === 'pattern') {
          const id = `hatch-${defs.length}`
          defs.push(
            `<pattern id="${id}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><rect width="8" height="8" fill="${c.semi}"/><line x1="0" y1="0" x2="0" y2="8" stroke="${c.solid}" stroke-opacity="0.45" stroke-width="3"/></pattern>`,
          )
          paint = `url(#${id})`
        }
        g(`<path d="${getShapePaths(s).d}" fill="${paint}" fill-rule="evenodd"${fo}${outline}${lo}/>`)
        break
      }
      case 'geo':
      case 'line':
      case 'arrow': {
        const { d, extra } = getShapePaths(s)
        const dash = dashArray(s.style.dash, width)
        const dashAttr = dash.length ? ` stroke-dasharray="${dash.join(' ')}"` : ''
        const marker = isHighlighter(s)
        // Shapes: the outline's and the fill's own opacity.
        const lineOp = s.type === 'geo' && !marker && s.lineOpacity !== undefined && s.lineOpacity < 1 ? s.lineOpacity : null
        const fillOp = s.type === 'geo' && !marker && s.fillOpacity !== undefined && s.fillOpacity < 1 ? s.fillOpacity : null
        const stroke = `stroke="${marker ? c.highlight : c.solid}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${
          marker ? ` stroke-opacity="${HIGHLIGHT_ALPHA}"` : lineOp !== null ? ` stroke-opacity="${lineOp}"` : ''}`
        const fc = fillColorsFor(s, dc)
        let fill = 'none'
        if (s.type === 'geo' && s.style.fill !== 'none') {
          if (s.style.fill === 'solid') fill = fc.solid
          else if (s.style.fill === 'semi') fill = fc.semi
          else {
            const id = `hatch-${defs.length}`
            defs.push(
              `<pattern id="${id}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)"><rect width="8" height="8" fill="${fc.semi}"/><line x1="0" y1="0" x2="0" y2="8" stroke="${fc.solid}" stroke-opacity="0.45" stroke-width="3"/></pattern>`,
            )
            fill = `url(#${id})`
          }
          if (marker) fill += `" fill-opacity="${HIGHLIGHT_ALPHA}`
          else if (fillOp !== null) fill += `" fill-opacity="${fillOp}`
        }
        const outline = s.type === 'geo' && s.noStroke
          ? 'stroke="none"'
          : `${s.type === 'geo' ? stroke.replace('stroke-linejoin="round"', 'stroke-linejoin="miter" stroke-miterlimit="4"') : stroke}${dashAttr}`
        let out = marker && !(s.type === 'geo' && s.noStroke)
          ? `${fill !== 'none' ? `<path d="${d}" fill="${fill}" stroke="none"/>` : ''}<path d="${chiselD(highlighterLines(s), width)}" fill="${c.highlight}" fill-opacity="${HIGHLIGHT_ALPHA}"/>`
          : `<path d="${d}" fill="${fill}" ${outline}/>`
        if (extra && !marker && !(s.type === 'geo' && s.noStroke)) out += `<path d="${extra}" fill="none" ${stroke}${s.type === 'geo' ? dashAttr : ''}/>`
        if (s.type === 'geo' && s.checklist === 'done') {
          const t = tickPoints({ x: s.x, y: s.y, w: s.w, h: s.h })
          out += `<path d="M${t[0].x} ${t[0].y}L${t[1].x} ${t[1].y}L${t[2].x} ${t[2].y}" fill="none" stroke="${c.solid}" stroke-width="${width * 1.3}" stroke-linecap="round" stroke-linejoin="round"${lineOp !== null ? ` stroke-opacity="${lineOp}"` : ''}/>`
        }
        if (s.type === 'geo' && s.text?.trim()) {
          // The label rotates with the shape (whose outline already has the rotation baked in).
          const fit = fitGeoText(s)
          const label = linesSvg(fit.layout.lines, s.x + fit.box.x + fit.box.w / 2, s.y + fit.top, fit.fontSize, geoTextColor(s, c, fc), s, 'middle')
          out += s.rotation
            ? `<g transform="rotate(${(s.rotation * 180) / Math.PI} ${s.x + s.w / 2} ${s.y + s.h / 2})">${label}</g>`
            : label
        }
        g(out)
        break
      }
      case 'text': {
        const l = getTextLayout(s)
        const anchorX = s.align === 'center' ? s.x + l.gutter + (l.width - l.gutter) / 2 : s.align === 'right' ? s.x + l.width : s.x + l.gutter
        let out = linesSvg(l.lines, anchorX, s.y, s.fontSize, c.solid, s, s.align === 'center' ? 'middle' : s.align === 'right' ? 'end' : 'start')
        if (s.list) {
          const markers = listMarkers(s)
          const lh = s.fontSize * LINE_HEIGHT
          l.lines.forEach((_, i) => {
            const p = l.paras[i]
            if (markers[p] && (i === 0 || l.paras[i - 1] !== p)) {
              out += linesSvg([markers[p]], s.x + l.gutter - s.fontSize * 0.35, s.y + i * lh, s.fontSize, c.solid, { font: s.font }, 'end')
            }
          })
        }
        if (l.gutter) {
          // Checklist boxes, ticks and strike-throughs (finished state).
          const lw = Math.max(1, s.fontSize / 12)
          const lh = s.fontSize * LINE_HEIGHT
          const line = `stroke="${c.solid}" stroke-width="${lw}" fill="none" stroke-linecap="round" stroke-linejoin="round"`
          l.lines.forEach((text, i) => {
            const task = s.tasks?.[l.paras[i]]
            if (task == null) return
            if (i === 0 || l.paras[i - 1] !== l.paras[i]) {
              const bx = taskBox(s, i)
              out += `<rect x="${bx.x}" y="${bx.y}" width="${bx.w}" height="${bx.h}" rx="${bx.w * 0.18}" ${line}/>`
              if (task) out += `<path d="M${bx.x + bx.w * 0.22} ${bx.y + bx.h * 0.52}L${bx.x + bx.w * 0.43} ${bx.y + bx.h * 0.74}L${bx.x + bx.w * 0.8} ${bx.y + bx.h * 0.28}" ${line.replace(`stroke-width="${lw}"`, `stroke-width="${lw * 1.4}"`)}/>`
            }
            if (task) {
              const w = measureWidth(text.trimEnd(), s.fontSize, s)
              out += `<rect x="${textLineX(s, l, w)}" y="${s.y + i * lh + lh / 2 - lw / 2}" width="${w}" height="${lw}" fill="${c.solid}"/>`
            }
          })
        }
        g(out)
        break
      }
      case 'note': {
        const align = noteAlign(s)
        const pad = notePadding(s)
        const ax = align === 'left' ? s.x + pad : align === 'right' ? s.x + s.w - pad : s.x + s.w / 2
        const anchor = align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle'
        if (s.bare) {
          const fit = fitNoteText(markdownToPlain(s.text), s.w, s.h, s)
          g(linesSvg(fit.layout.lines, ax, s.y + pad, fit.fontSize, textBoxColor(s, dark, customColors), s, anchor))
          break
        }
        const sw = noteSwatchOf(s)
        const fit = fitNoteText(markdownToPlain(s.text), s.w, s.h, s)
        const top = s.y + (s.h - fit.layout.height) / 2
        // The paper's and the pin's own opacity (0 = gone; the text stays).
        const paperA = Math.min(1, Math.max(0, s.paperOpacity ?? 1))
        const pinA = Math.min(1, Math.max(0, s.pinOpacity ?? 1))
        // Its paper's texture, faint, in the text's colour.
        const marks = paperMarks(s.paperPattern, s.w, s.h)
        const ink = s.textColor ?? sw.text
        const texture =
          marks.lines.map(([x0, y0, x1, y1]) => `<line x1="${s.x + x0}" y1="${s.y + y0}" x2="${s.x + x1}" y2="${s.y + y1}" stroke="${ink}" stroke-opacity="${0.16 * paperA}" stroke-width="1"/>`).join('') +
          marks.dots.map(([dx, dy]) => `<circle cx="${s.x + dx}" cy="${s.y + dy}" r="1.4" fill="${ink}" fill-opacity="${0.16 * paperA}"/>`).join('')
        let pinSvg = ''
        if (!s.noPin && pinA > 0) {
          const pin = notePin(s.w, s.h, s.pinAt)
          const pc = s.pinColor ?? DEFAULT_PIN_COLOR
          const px = s.x + pin.cx
          const py = s.y + pin.cy
          // The push-pin: its shadow on the paper, the head, a highlight.
          pinSvg =
            `<ellipse cx="${px + pin.r * 0.35}" cy="${py + pin.r * 0.45}" rx="${pin.r}" ry="${pin.r * 0.9}" fill="#000" fill-opacity="0.2"/>` +
            `<circle cx="${px}" cy="${py}" r="${pin.r}" fill="${pc}"/>` +
            `<circle cx="${px}" cy="${py}" r="${pin.r}" fill="none" stroke="#000" stroke-opacity="0.25" stroke-width="${pin.r * 0.12}"/>` +
            `<ellipse cx="${px - pin.r * 0.32}" cy="${py - pin.r * 0.35}" rx="${pin.r * 0.38}" ry="${pin.r * 0.26}" fill="#fff" fill-opacity="0.55"/>`
          if (pinA < 1) pinSvg = `<g opacity="${pinA}">${pinSvg}</g>`
        }
        const paperRect = paperA > 0 ? `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" rx="3" fill="${sw.fill}"${paperA < 1 ? ` fill-opacity="${paperA}"` : ''}/>` : ''
        g(paperRect + texture + linesSvg(fit.layout.lines, ax, top, fit.fontSize, ink, s, anchor) + pinSvg)
        break
      }
      case 'image':
        g(`<image x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" href="${esc(s.src)}" preserveAspectRatio="none"/>`)
        break
      case 'video':
        g(`<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" rx="8" fill="#111"/>`)
        break
      case 'embed':
      case 'bookmark': {
        const fg = dark ? '#e6e6e6' : '#1d1d1d'
        g(`<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" rx="8" fill="${dark ? '#22262d' : '#fff'}" stroke="${dark ? '#3a3f48' : '#d0d5dc'}"/>` +
          textSvg(`${hostOf(s.url)}\n${s.url}`, s.x + 14, s.y + 14, s.w - 28, 14, fg, s.h - 28))
        break
      }
    }
  }

  for (const k of decor.strikes) {
    body.push(`<line x1="${k.x0}" y1="${k.y}" x2="${k.x1}" y2="${k.y}" stroke="${k.color}" stroke-width="${k.width}" stroke-linecap="round"/>`)
  }
  const bg = background ? `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${dark ? CANVAS_BACKGROUND.dark : CANVAS_BACKGROUND.light}"/>` : ''
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x} ${b.y} ${b.w} ${b.h}" width="${Math.ceil(b.w)}" height="${Math.ceil(b.h)}">` +
    (defs.length ? `<defs>${defs.join('')}</defs>` : '') +
    bg +
    body.join('') +
    '</svg>'
  )
}

function textSvg(text: string, x: number, y: number, w: number, fontSize: number, color: string, maxH = Infinity, fmt: TextFormat = {}) {
  const { lines } = layoutText(text, fontSize, Math.max(10, w), fmt)
  const lh = fontSize * LINE_HEIGHT
  return linesSvg(lines.slice(0, Math.max(1, Math.floor(maxH / lh))), x, y, fontSize, color, fmt)
}

function linesSvg(lines: readonly string[], x: number, y: number, fontSize: number, color: string, fmt: TextFormat, anchor: 'start' | 'middle' | 'end' = 'start') {
  const lh = fontSize * LINE_HEIGHT
  const spans = lines.map((l, i) => `<tspan x="${x}" y="${y + i * lh + lh / 2}">${esc(l) || ' '}</tspan>`).join('')
  const style = `${fmt.bold ? ' font-weight="700"' : ''}${fmt.italic ? ' font-style="italic"' : ''}${fmt.underline || fmt.strike ? ` text-decoration="${[fmt.underline && 'underline', fmt.strike && 'line-through'].filter(Boolean).join(' ')}"` : ''}${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}`
  return `<text font-family="${esc(fontFamilyFor(fmt.font))}" font-size="${fontSize}" fill="${color}"${style} dominant-baseline="central" xml:space="preserve">${spans}</text>`
}
