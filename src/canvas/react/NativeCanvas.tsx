import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { GRID_SUBDIVISIONS, patternStepPx } from '../background'
import type { Editor } from '../editor'
import { isHtmlShape } from '../types'
import { EditorContext, useEditorValue } from './hooks'
import { HtmlLayer, type HtmlShapeRenderers } from './HtmlLayer'
import { TextEditorOverlay } from './TextEditorOverlay'


/**
 * Mounts an Editor. Layers, bottom to top:
 *   background + paper: dots, squares, rules or papyrus (CSS) → HTML shapes under → <canvas> shapes → HTML shapes over
 *   → <canvas> overlay (selection chrome; receives input) → text editor → children (UI)
 *
 * While an HTML shape is being edited (typing in a note, playing an embed), the canvas stops
 * taking input so that shape can receive it directly; a press anywhere else ends the edit.
 */
export function NativeCanvas({
  editor,
  htmlShapes,
  children,
}: {
  editor: Editor
  htmlShapes: HtmlShapeRenderers
  children?: ReactNode
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => editor.mount(canvasRef.current!, overlayRef.current!), [editor])

  return (
    <EditorContext.Provider value={editor}>
      <CanvasRoot editor={editor} canvasRef={canvasRef} overlayRef={overlayRef} htmlShapes={htmlShapes}>
        {children}
      </CanvasRoot>
    </EditorContext.Provider>
  )
}

function CanvasRoot({
  editor,
  canvasRef,
  overlayRef,
  htmlShapes,
  children,
}: {
  editor: Editor
  canvasRef: React.RefObject<HTMLCanvasElement | null>
  overlayRef: React.RefObject<HTMLCanvasElement | null>
  htmlShapes: HtmlShapeRenderers
  children?: ReactNode
}) {
  const editingHtmlId = useEditorValue((e) => {
    const s = e.editingId ? e.store.get(e.editingId) : undefined
    return s && isHtmlShape(s) ? s.id : null
  })

  return (
    <div
      className="absolute inset-0 overflow-hidden bg-[var(--cf-canvas-bg)]"
      onPointerDownCapture={(e) => {
        if (!editingHtmlId) return
        const inside = (e.target as Element).closest?.(`[data-shape-id="${editingHtmlId}"]`)
        if (!inside && !(e.target as Element).closest?.('[data-cf-ui]')) {
          e.preventDefault()
          editor.stopEditing()
        }
      }}
    >
      <GridBackground editor={editor} />
      <HtmlLayer renderers={htmlShapes} layer="under" />
      <canvas ref={canvasRef} aria-hidden className="pointer-events-none absolute inset-0 block size-full" />
      <HtmlLayer renderers={htmlShapes} layer="over" />
      {/* Selection chrome, and the element that receives all canvas input.
          touch-none: the browser must not pan/zoom the page; the editor handles every gesture. */}
      <canvas
        ref={overlayRef}
        className="absolute inset-0 block size-full touch-none select-none"
        style={{ pointerEvents: editingHtmlId ? 'none' : undefined }}
      />
      <TextEditorOverlay />
      {children}
    </div>
  )
}

/**
 * The paper (see background.ts) as CSS backgrounds, moved straight from the camera (no React
 * render per frame): dots, squares (a stronger line every 4), ruled rows, or a papyrus texture.
 */
function GridBackground({ editor }: { editor: Editor }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    let last = ''
    const update = () => {
      const { z, r = 0 } = editor.camera
      const bg = editor.background
      const dark = editor.isDark
      const step = patternStepPx(bg, z)
      const { w: vw, h: vh } = editor.viewportSize
      const key = `${bg}|${dark}|${editor.camera.x}|${editor.camera.y}|${r}|${step}|${vw}|${vh}`
      if (key === last) return
      last = key
      const st = el.style
      // The paper turns with the view: a square big enough to cover the screen at any angle,
      // centred on it and turned; the pattern is placed in its own (unturned) space, where
      // page point 0 sits at Cl + R(−r)(t − C).
      const D = Math.ceil(Math.hypot(vw, vh)) + 4
      const C = { x: vw / 2, y: vh / 2 }
      const t = { x: editor.camera.x - C.x, y: editor.camera.y - C.y }
      const cos = Math.cos(r)
      const sin = Math.sin(r)
      const x = D / 2 + cos * t.x + sin * t.y
      const y = D / 2 - sin * t.x + cos * t.y
      st.left = `${C.x - D / 2}px`
      st.top = `${C.y - D / 2}px`
      st.width = `${D}px`
      st.height = `${D}px`
      st.transform = r ? `rotate(${r}rad)` : ''

      switch (bg) {
        case 'plain':
          st.backgroundImage = 'none'
          st.backgroundColor = 'transparent'
          return
        case 'dots':
          st.backgroundColor = 'transparent'
          st.backgroundImage = 'radial-gradient(circle, var(--cf-grid) 1px, transparent 1.3px)'
          st.backgroundSize = `${step}px ${step}px`
          st.backgroundPosition = `${x - step / 2}px ${y - step / 2}px`
          return
        case 'grid': {
          const minor = 'var(--cf-grid-line)'
          const major = 'var(--cf-grid-major)'
          // A major line every 5th: 5 × 5 small squares in each big one.
          const big = step * GRID_SUBDIVISIONS
          st.backgroundColor = 'transparent'
          st.backgroundImage = [
            `linear-gradient(to right, ${major} 1px, transparent 1px)`,
            `linear-gradient(to bottom, ${major} 1px, transparent 1px)`,
            `linear-gradient(to right, ${minor} 1px, transparent 1px)`,
            `linear-gradient(to bottom, ${minor} 1px, transparent 1px)`,
          ].join(',')
          st.backgroundSize = `${big}px ${big}px, ${big}px ${big}px, ${step}px ${step}px, ${step}px ${step}px`
          st.backgroundPosition = [big, big, step, step].map(() => `${x - 0.5}px ${y - 0.5}px`).join(',')
          return
        }
        case 'lined':
          st.backgroundColor = 'transparent'
          st.backgroundImage = 'linear-gradient(to bottom, var(--cf-rule) 1px, transparent 1px)'
          st.backgroundSize = `100% ${step}px`
          st.backgroundPosition = `0 ${y - 0.5}px`
          return
        case 'papyrus': {
          let tile = 360 * z
          while (tile < 180) tile *= 2
          while (tile > 720) tile /= 2
          st.backgroundColor = 'var(--cf-papyrus)'
          st.backgroundImage = papyrusTexture(dark)
          st.backgroundSize = `${tile}px ${tile}px`
          st.backgroundPosition = `${x}px ${y}px`
          return
        }
      }
    }
    update()
    return editor.subscribe(update)
  }, [editor])
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <div ref={ref} data-cf-paper className="absolute" />
    </div>
  )
}

const papyrusCache: Record<string, string> = {}
/**
 * Papyrus: long fibres running across and (fainter) down, over a fine grain, as tileable SVG
 * noise; warm brown on the cream paper, pale on dark.
 */
function papyrusTexture(dark: boolean): string {
  const k = dark ? 'dark' : 'light'
  if (papyrusCache[k]) return papyrusCache[k]
  const [r, g, b] = dark ? [0.92, 0.82, 0.62] : [0.42, 0.3, 0.12]
  const layer = (id: string, freq: string, octaves: number, a: number, cut: number) =>
    `<filter id="${id}" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="${freq}" numOctaves="${octaves}" seed="7" stitchTiles="stitch"/>` +
    `<feColorMatrix values="0 0 0 0 ${r}  0 0 0 0 ${g}  0 0 0 0 ${b}  ${a} 0 0 0 ${cut}"/></filter><rect width="100%" height="100%" filter="url(#${id})"/>`
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">` +
    layer('h', '0.004 0.16', 3, dark ? 0.55 : 0.75, dark ? -0.3 : -0.38) +
    layer('v', '0.16 0.004', 3, dark ? 0.35 : 0.45, dark ? -0.22 : -0.26) +
    layer('n', '0.9', 2, dark ? 0.25 : 0.35, -0.12) +
    `</svg>`
  return (papyrusCache[k] = `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`)
}
