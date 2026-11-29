import { hasRunningAnims, snapAnim } from './anim'
import { checklistDecor, drawChecklistStrikes, isChecklistBox, zoneOf } from './checklist'
import { drawShape, drawTextDecorations } from './draw'
import type { Editor, LiveTransform } from './editor'
import { getBounds } from './geometry'
import { boxesOverlap, expandBox, mapBox, unionBoxes, type Box } from './math'
import { drawLoupe } from './loupe'
import { getSelectionUi } from './selection'
import { isHtmlShape } from './types'

/** Alignment guides: distinct from the blue selection chrome. */
const GUIDE = '#ff2d87'
/** Equal-spacing arrows. */
const SPACING = '#9b51e0'
const ACCENT = '#3b82f6'
const MARQUEE_FILL = 'rgba(59, 130, 246, 0.08)'
const LASER = '#ff2d55'

/** The moving-group picture's largest side and area (device px): beyond that it's drawn coarser. */
const PROXY_MAX_SIDE = 4096
const PROXY_MAX_AREA = 16_777_216

/** A big selection drawn once, for the length of one move / resize / turn (see `Editor.liveTransform`). */
interface Proxy {
  /** The gesture it was made for (its starting shapes). */
  key: readonly unknown[]
  /** null: no bitmap could be made; the shapes are drawn through the transform instead. */
  image: HTMLCanvasElement | OffscreenCanvas | null
  /** The page area the picture covers. */
  box: Box
  /** The topmost moving shape: the picture is drawn at its place in the stack. */
  topId: string
}
export const LASER_FADE_MS = 900

/**
 * Canvas 2D renderer for everything drawn on the canvas, plus selection chrome.
 *
 * - Frames are batched: `requestRender()` can be called any number of times per frame (every
 *   pointer move, every store change); drawing happens once, in requestAnimationFrame.
 * - The backing store matches devicePixelRatio, so strokes are sharp on phones.
 * - Shapes outside the viewport are skipped (cheap bounds check against cached bounds).
 * - Paths are built once per shape object and cached.
 * - Shapes are drawn in page space (one transform for the camera); selection chrome is drawn
 *   in screen space so handles keep a constant size at every zoom level.
 *
 * The canvas is transparent: the background grid and HTML shapes (notes, media) are layers
 * underneath it, so ink always draws over them.
 */
export class Renderer {
  private readonly canvas: HTMLCanvasElement
  /** Topmost canvas for selection chrome, lasso, laser and eraser cursor (above HTML shapes). */
  private readonly overlay: HTMLCanvasElement
  private readonly octx: CanvasRenderingContext2D
  private readonly editor: Editor
  private readonly ctx: CanvasRenderingContext2D
  private readonly resizeObserver: ResizeObserver
  private dpr = 1
  private frame = 0
  private proxy: Proxy | null = null

  constructor(canvas: HTMLCanvasElement, overlay: HTMLCanvasElement, editor: Editor) {
    this.canvas = canvas
    this.overlay = overlay
    this.octx = overlay.getContext('2d')!
    this.editor = editor
    this.ctx = canvas.getContext('2d')!
    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(canvas)
    this.resize()
  }

  dispose() {
    this.resizeObserver.disconnect()
    cancelAnimationFrame(this.frame)
    this.frame = 0
  }

  /** Draw now, synchronously (a pending frame is dropped): e.g. a theme switch, so the new look is all there at once. */
  renderNow() {
    if (this.frame) cancelAnimationFrame(this.frame)
    this.frame = 0
    this.render()
  }

  requestRender() {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.render()
    })
  }

  private resize() {
    const rect = this.canvas.getBoundingClientRect()
    this.dpr = Math.min(window.devicePixelRatio || 1, 3)
    for (const c of [this.canvas, this.overlay]) {
      c.width = Math.max(1, Math.round(rect.width * this.dpr))
      c.height = Math.max(1, Math.round(rect.height * this.dpr))
    }
    this.editor.setViewportSize(rect.width, rect.height)
    this.render() // synchronously, so a resize never shows a blank frame
  }

  private render() {
    const { ctx, dpr, editor } = this
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)

    // Shapes (page space)
    ctx.setTransform(...editor.cameraMatrix(dpr))
    const view = editor.getViewportPageBounds()
    const dc = editor.drawContext
    const { editingId, erasingIds, snapPreview } = editor
    // Checked handwritten checklist items: their rows dim, and get struck through (below).
    const decor = checklistDecor(editor.store.getAll(), dc)
    const live = editor.liveTransform
    const proxy = live ? this.proxyFor(live) : (this.proxy = null)
    for (let s of editor.store.getAll()) {
      if (isHtmlShape(s)) continue
      if (live && live.ids.has(s.id)) {
        // Moving as one picture: drawn once, where its topmost shape is in the stack.
        if (proxy && s.id === proxy.topId) this.drawProxy(live, proxy, view)
        continue
      }
      if (s.id === editingId) {
        // Text being typed is shown by the edit overlay (its checkboxes/list markers stay
        // here); a shape being labelled is drawn bare.
        if (s.type === 'text') drawTextDecorations(ctx, s, dc)
        if (s.type !== 'geo') continue
        s = { ...s, text: '' }
      }
      if (!boxesOverlap(getBounds(s), view)) continue
      const snap = snapAnim(s.id)
      if (snap) {
        // Just snapped: the hand-drawn stroke fades out as the clean shape fades and settles in.
        ctx.globalAlpha = (1 - snap.progress) * 0.45
        drawShape(ctx, snap.ghost, dc)
        const b = getBounds(s)
        const k = 0.96 + 0.04 * snap.progress
        ctx.save()
        ctx.translate(b.x + b.w / 2, b.y + b.h / 2)
        ctx.scale(k, k)
        ctx.translate(-(b.x + b.w / 2), -(b.y + b.h / 2))
        ctx.globalAlpha = snap.progress
        drawShape(ctx, s, dc)
        ctx.restore()
        ctx.globalAlpha = 1
      } else if (decor.dim.has(s.id)) {
        ctx.globalAlpha = decor.dim.get(s.id)!
        drawShape(ctx, s, dc)
        ctx.globalAlpha = 1
      } else if (erasingIds.has(s.id) || s.id === snapPreview?.strokeId) {
        // Fading out (eraser), or the stroke under a hold-to-straighten preview.
        ctx.globalAlpha = s.id === snapPreview?.strokeId ? 0.35 : 0.25
        drawShape(ctx, s, dc)
        ctx.globalAlpha = 1
      } else {
        drawShape(ctx, s, dc)
      }
    }
    if (decor.strikes.length) drawChecklistStrikes(ctx, decor)
    // The shape the stroke will become if the pen lifts now: faint, on top of it.
    if (snapPreview) {
      ctx.globalAlpha = 0.6
      drawShape(ctx, snapPreview.shape, dc)
      ctx.globalAlpha = 1
    }

    // ---- Overlay canvas (above HTML shapes): chrome in screen space ----
    const octx = this.octx
    octx.setTransform(1, 0, 0, 1, 0, 0)
    octx.clearRect(0, 0, this.overlay.width, this.overlay.height)
    octx.setTransform(dpr, 0, 0, dpr, 0, 0)

    // Hover outline
    const hovered = editor.hoveredId ? editor.store.get(editor.hoveredId) : undefined
    if (hovered && !editor.selectedIds.has(hovered.id)) {
      const b = getBounds(hovered)
      // Its box on screen (turned with the view).
      const corners = [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }].map((q) => editor.pageToScreen(q))
      octx.strokeStyle = ACCENT
      octx.lineWidth = 1.5
      octx.beginPath()
      corners.forEach((q, i) => (i ? octx.lineTo(q.x, q.y) : octx.moveTo(q.x, q.y)))
      octx.closePath()
      octx.stroke()
    }

    this.drawGuides()
    this.drawSelection()
    this.drawPointSnap()
    this.drawChecklistZone()
    this.drawLasso()
    this.drawEraserCursor()
    this.drawLaser()
    const loupe = editor.loupe
    if (loupe) {
      const state = drawLoupe(octx, editor, loupe, { w: this.overlay.width / dpr, h: this.overlay.height / dpr })
      if (state === 'done') editor.dropLoupe()
      else if (state) this.requestRender()
    }
    // Checklist strike-throughs animate for a moment after a tick.
    if (hasRunningAnims()) this.requestRender()
  }

  /**
   * The picture of a moving selection: its shapes drawn once into a bitmap at the current zoom
   * and screen density, at the start of the gesture. Every frame after that is one drawImage
   * through the live transform, however many strokes it holds; the paths are only rebuilt once
   * the shapes really change, on release.
   */
  private proxyFor(live: LiveTransform): Proxy | null {
    if (this.proxy?.key === live.shapes) return this.proxy
    const { editor } = this
    const order = editor.store.getAll()
    let topId: string | null = null
    for (let i = order.length - 1; i >= 0 && !topId; i--) if (live.ids.has(order[i].id)) topId = order[i].id
    const area = unionBoxes(live.shapes.map(getBounds))
    if (!topId || !area) return (this.proxy = null)
    const z = editor.camera.z
    const box = expandBox(area, 2 / z)
    let k = z * this.dpr
    k = Math.min(k, PROXY_MAX_SIDE / box.w, PROXY_MAX_SIDE / box.h, Math.sqrt(PROXY_MAX_AREA / (box.w * box.h)))
    const w = Math.ceil(box.w * k)
    const h = Math.ceil(box.h * k)
    let image: HTMLCanvasElement | OffscreenCanvas | null = null
    try {
      if (w >= 1 && h >= 1 && Number.isFinite(k)) {
        if (typeof OffscreenCanvas === 'function') image = new OffscreenCanvas(w, h)
        else {
          image = document.createElement('canvas')
          image.width = w
          image.height = h
        }
        const pctx = image.getContext('2d') as unknown as CanvasRenderingContext2D | null
        if (!pctx) image = null
        else {
          pctx.setTransform(k, 0, 0, k, -box.x * k, -box.y * k)
          const dc = editor.drawContext
          for (const s of live.shapes) if (!isHtmlShape(s)) drawShape(pctx, s, dc)
        }
      }
    } catch {
      image = null
    }
    return (this.proxy = { key: live.shapes, image, box, topId })
  }

  private drawProxy(live: LiveTransform, proxy: Proxy, view: Box) {
    const ctx = this.ctx
    if (!boxesOverlap(mapBox(live.m, proxy.box), view)) return
    ctx.save()
    ctx.transform(...live.m)
    if (proxy.image) {
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'medium'
      ctx.drawImage(proxy.image, proxy.box.x, proxy.box.y, proxy.box.w, proxy.box.h)
    } else {
      // No bitmap (out of memory…): the cached paths through the transform, still no rebuilding.
      const dc = this.editor.drawContext
      for (const s of live.shapes) if (!isHtmlShape(s)) drawShape(ctx, s, dc)
    }
    ctx.restore()
  }

  /**
   * The point-snap marker (see pointSnap.ts), small and quiet, in the guides' pink: a ring on a
   * vertex, a ring with a cross on a crossing, a dot in a ring on a line or outline, a small
   * plus on a grid node.
   */
  private drawPointSnap() {
    const snap = this.editor.pointSnap
    if (!snap) return
    const ctx = this.octx
    const q = this.editor.pageToScreen(snap.p)
    ctx.save()
    ctx.setLineDash([])
    ctx.lineCap = 'round'
    // A white halo first, so it reads on any ink.
    for (const [color, width] of [['rgb(255 255 255 / 0.9)', 4], [GUIDE, 1.75]] as const) {
      ctx.strokeStyle = color
      ctx.lineWidth = width
      ctx.beginPath()
      if (snap.kind === 'grid') {
        ctx.moveTo(q.x - 5, q.y)
        ctx.lineTo(q.x + 5, q.y)
        ctx.moveTo(q.x, q.y - 5)
        ctx.lineTo(q.x, q.y + 5)
      } else {
        ctx.arc(q.x, q.y, 6, 0, Math.PI * 2)
        if (snap.kind === 'intersection') {
          ctx.moveTo(q.x - 3.5, q.y - 3.5)
          ctx.lineTo(q.x + 3.5, q.y + 3.5)
          ctx.moveTo(q.x + 3.5, q.y - 3.5)
          ctx.lineTo(q.x - 3.5, q.y + 3.5)
        }
      }
      ctx.stroke()
    }
    if (snap.kind === 'edge') {
      ctx.fillStyle = GUIDE
      ctx.beginPath()
      ctx.arc(q.x, q.y, 2, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }

  /**
   * Smart guides while dragging: thin pink lines across the objects that line up, and purple
   * double-headed arrows across gaps that are equal.
   */
  private drawGuides() {
    const guides = this.editor.guides
    if (!guides.length) return
    const ctx = this.octx
    const ed = this.editor
    ctx.setLineDash([])
    ctx.lineWidth = 1
    ctx.strokeStyle = GUIDE
    ctx.beginPath()
    for (const g of guides) {
      if (g.kind === 'spacing') continue
      const a = ed.pageToScreen(g.axis === 'x' ? { x: g.at, y: g.from } : { x: g.from, y: g.at })
      const b = ed.pageToScreen(g.axis === 'x' ? { x: g.at, y: g.to } : { x: g.to, y: g.at })
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
    }
    ctx.stroke()
    // Equal gaps: an arrow across each, with short end bars.
    ctx.strokeStyle = SPACING
    ctx.fillStyle = SPACING
    ctx.lineWidth = 1.5
    for (const g of guides) {
      if (g.kind !== 'spacing') continue
      const a = ed.pageToScreen(g.axis === 'x' ? { x: g.from, y: g.at } : { x: g.at, y: g.from })
      const b = ed.pageToScreen(g.axis === 'x' ? { x: g.to, y: g.at } : { x: g.at, y: g.to })
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      if (len < 2) continue
      const ux = (b.x - a.x) / len
      const uy = (b.y - a.y) / len
      const head = Math.min(7, len / 3)
      ctx.beginPath()
      ctx.moveTo(a.x + ux * head, a.y + uy * head)
      ctx.lineTo(b.x - ux * head, b.y - uy * head)
      // End bars across the gap's two edges.
      for (const p of [a, b]) {
        ctx.moveTo(p.x - uy * 6, p.y + ux * 6)
        ctx.lineTo(p.x + uy * 6, p.y - ux * 6)
      }
      ctx.stroke()
      for (const [p, s] of [[a, 1], [b, -1]] as const) {
        ctx.beginPath()
        ctx.moveTo(p.x, p.y)
        ctx.lineTo(p.x + s * ux * head - uy * head * 0.55, p.y + s * uy * head + ux * head * 0.55)
        ctx.lineTo(p.x + s * ux * head + uy * head * 0.55, p.y + s * uy * head - ux * head * 0.55)
        ctx.closePath()
        ctx.fill()
      }
    }
  }

  private drawSelection() {
    const ui = getSelectionUi(this.editor)
    if (!ui) return
    const ctx = this.octx
    ctx.strokeStyle = ACCENT
    ctx.fillStyle = '#fff'
    ctx.lineWidth = 1.5
    if (ui.kind === 'box') {
      // The box (turned with a turned shape).
      ctx.beginPath()
      ui.corners.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)))
      ctx.closePath()
      ctx.stroke()
      // Rotation handle: a stem from the top edge and a round knob with a turning arrow.
      if (ui.rotate) {
        const { p, anchor } = ui.rotate
        ctx.beginPath()
        ctx.moveTo(anchor.x, anchor.y)
        ctx.lineTo(p.x, p.y)
        ctx.stroke()
        ctx.beginPath()
        ctx.arc(p.x, p.y, 9, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
        ctx.beginPath()
        ctx.arc(p.x, p.y, 4.5, -Math.PI * 0.85, Math.PI * 0.45)
        ctx.stroke()
        const tip = { x: p.x + Math.cos(Math.PI * 0.45) * 4.5, y: p.y + Math.sin(Math.PI * 0.45) * 4.5 }
        ctx.beginPath()
        ctx.moveTo(tip.x - 3.2, tip.y - 0.6)
        ctx.lineTo(tip.x, tip.y)
        ctx.lineTo(tip.x + 0.4, tip.y - 3.2)
        ctx.stroke()
      }
      const size = 10
      const turn = ui.frame.rotation
      for (const { p } of ui.handles) {
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(turn)
        ctx.beginPath()
        ctx.roundRect(-size / 2, -size / 2, size, size, 2.5)
        ctx.fill()
        ctx.stroke()
        ctx.restore()
      }
      // Corner-rounding dots: small, filled with the accent, so they don't read as resize handles.
      // The highlighted one (rounded on its own) is bigger, with a halo and a ring.
      for (const { p, active } of ui.radius) {
        if (active) {
          ctx.beginPath()
          ctx.arc(p.x, p.y, 11, 0, Math.PI * 2)
          ctx.fillStyle = 'rgba(59, 130, 246, 0.2)'
          ctx.fill()
        }
        ctx.beginPath()
        ctx.arc(p.x, p.y, active ? 6.5 : 4.5, 0, Math.PI * 2)
        ctx.fillStyle = active ? '#fff' : ACCENT
        ctx.fill()
        ctx.lineWidth = active ? 3 : 1.5
        ctx.strokeStyle = active ? ACCENT : '#fff'
        ctx.stroke()
        ctx.lineWidth = 1.5
      }
      ctx.strokeStyle = ACCENT
      ctx.fillStyle = '#fff'
    } else {
      for (const { id, p } of ui.handles) {
        // The bend handle (middle of a line/arrow) is smaller and tinted, so it reads as "curve me".
        const mid = id === 'mid'
        ctx.beginPath()
        ctx.arc(p.x, p.y, mid ? 5.5 : 7, 0, Math.PI * 2)
        ctx.fillStyle = mid ? ACCENT : '#fff'
        ctx.fill()
        ctx.strokeStyle = mid ? '#fff' : ACCENT
        ctx.stroke()
      }
      ctx.strokeStyle = ACCENT
      ctx.fillStyle = '#fff'
    }
  }

  /** Lasso loop: tinted fill (closed back to the start) and a dashed outline. */
  /**
   * A checklist item's own area: a dashed outline while it's being dragged out, and while its
   * box is the selection.
   */
  private drawChecklistZone() {
    const ed = this.editor
    const sel = ed.selectedIds.size === 1 ? ed.getSelectedShapes()[0] : undefined
    const s = ed.zoneEdit ? ed.store.get(ed.zoneEdit) : sel
    if (!s || !isChecklistBox(s)) return
    const z = zoneOf(s)
    if (!z) return
    const ctx = this.octx
    const pts = [{ x: z.x, y: z.y }, { x: z.x + z.w, y: z.y }, { x: z.x + z.w, y: z.y + z.h }, { x: z.x, y: z.y + z.h }].map((q) => ed.pageToScreen(q))
    ctx.save()
    ctx.setLineDash([6, 4])
    ctx.lineWidth = 1.5
    ctx.strokeStyle = ACCENT
    ctx.fillStyle = 'rgba(66, 133, 244, 0.06)'
    ctx.beginPath()
    pts.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)))
    ctx.closePath()
    ctx.fill()
    ctx.stroke()
    ctx.restore()
  }

  private drawLasso() {
    const loop = this.editor.lasso
    if (!loop || loop.length < 2) return
    const ctx = this.octx
    const editor = this.editor
    ctx.beginPath()
    loop.forEach((q, i) => {
      const p = editor.pageToScreen(q)
      if (i === 0) ctx.moveTo(p.x, p.y)
      else ctx.lineTo(p.x, p.y)
    })
    ctx.fillStyle = MARQUEE_FILL
    ctx.fill()
    ctx.strokeStyle = ACCENT
    ctx.lineWidth = 1.5
    ctx.lineJoin = 'round'
    ctx.setLineDash([6, 4])
    ctx.stroke()
    ctx.setLineDash([])
  }

  private drawEraserCursor() {
    const c = this.editor.eraserCursor
    if (!c) return
    const ctx = this.octx
    const editor = this.editor
    const p = editor.pageToScreen(c.p)
    ctx.beginPath()
    ctx.arc(p.x, p.y, c.r * editor.camera.z, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(128, 128, 128, 0.15)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(128, 128, 128, 0.8)'
    ctx.lineWidth = 1
    ctx.stroke()
  }

  /** Fading trail; keeps requesting frames until it has faded out. */
  private drawLaser() {
    const pts = this.editor.laserPoints
    if (pts.length === 0) return
    const now = performance.now()
    const ctx = this.octx
    const editor = this.editor
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = LASER
    ctx.shadowColor = LASER
    ctx.shadowBlur = 8
    let alive = false
    for (let i = 1; i < pts.length; i++) {
      const age = now - pts[i].t
      if (age > LASER_FADE_MS || pts[i].t - pts[i - 1].t > 200) continue
      alive = true
      const a = editor.pageToScreen(pts[i - 1])
      const b = editor.pageToScreen(pts[i])
      ctx.globalAlpha = 1 - age / LASER_FADE_MS
      ctx.lineWidth = 2 + 3 * (1 - age / LASER_FADE_MS)
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    ctx.shadowBlur = 0
    if (alive) this.requestRender()
    else editor.pruneLaser()
  }
}
