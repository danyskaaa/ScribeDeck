import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useEditor, useEditorValue, type ToolId } from '../canvas'
import { usePaletteHex } from '../hooks/usePalette'
import { Icon } from './icons'
import { TouchShield } from './TouchShield'

const EDGE = 12 // the screen margin popups keep (px)
/** Gap between the pen tip and the palette, so the pen doesn't hide it. */
const GAP = 24

/** The preset colours (palette tokens: they follow light / dark), as on the toolbar. */
const COLORS = ['black', 'grey', 'violet', 'blue', 'light-blue', 'green', 'yellow', 'orange', 'red', 'white']

type Entry = { id: string; icon: string; label: string; tool: ToolId; pen?: 'pen' | 'chalk' }
const TOOLS: Entry[] = [
  { id: 'pen', icon: 'tool-pencil', label: 'Pen', tool: 'draw', pen: 'pen' },
  { id: 'chalk', icon: 'tool-chalk', label: 'Chalk', tool: 'draw', pen: 'chalk' },
  { id: 'highlight', icon: 'tool-highlight', label: 'Highlighter', tool: 'highlight' },
  { id: 'eraser', icon: 'tool-eraser', label: 'Eraser', tool: 'eraser' },
  { id: 'select', icon: 'tool-select', label: 'Select', tool: 'select' },
  { id: 'line', icon: 'tool-line', label: 'Line', tool: 'line' },
  { id: 'text', icon: 'tool-text', label: 'Text', tool: 'text' },
  { id: 'laser', icon: 'tool-laser', label: 'Laser pointer', tool: 'laser' },
]

/**
 * The quick tool & colour palette, opened by a stylus shortcut (by default squeezing the pen or
 * clicking its side button): the main tools and the preset colours in one Material 3 card,
 * right beside the pen tip (or mid-screen when the pen was out of range). Choosing a tool closes
 * it; a colour is applied at once and the card stays, so a tool can follow. A press anywhere
 * else closes it and does nothing more.
 */
export function QuickPalette() {
  const editor = useEditor()
  const palette = useEditorValue((e) => e.quickPalette)
  const toolId = useEditorValue((e) => e.toolId)
  const penKind = useEditorValue((e) => e.penKind)
  const color = useEditorValue((e) => e.style.color)
  const viewport = useEditorValue((e) => e.viewportSize)
  const toHex = usePaletteHex()
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number; origin: string } | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!palette || !el) return setPos(null)
    const w = el.offsetWidth
    const h = el.offsetHeight
    const { at, anchored } = palette
    if (!anchored) return setPos({ left: (viewport.w - w) / 2, top: (viewport.h - h) / 2, origin: 'center' })
    // Beside the pen tip: to its right (left if there's no room), level with it, on screen.
    const right = at.x + GAP + w <= viewport.w - EDGE
    const left = right ? at.x + GAP : Math.max(EDGE, at.x - GAP - w)
    const top = Math.min(Math.max(at.y - h / 2, EDGE), viewport.h - h - EDGE)
    setPos({ left, top, origin: `${right ? 'left' : 'right'} center` })
  }, [palette, viewport])

  useEffect(() => {
    if (!palette) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && editor.closeQuickPalette()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [palette, editor])

  if (!palette) return null
  const close = () => editor.closeQuickPalette()
  const isOn = (t: Entry) => t.tool === toolId && (t.tool !== 'draw' || t.pen === penKind)
  const isColor = (c: string) => color === c || toHex(c).toLowerCase() === toHex(color).toLowerCase()

  return (
    <>
      <TouchShield active onDismiss={close} />
      <div
        ref={ref}
        role="dialog"
        aria-label="Tools and colours"
        data-cf-ui
        style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden', transformOrigin: pos?.origin }}
        className="absolute z-30 flex w-[min(17.5rem,calc(100vw-1.5rem))] flex-col gap-2 rounded-[28px] p-3
          bg-[var(--color-panel)] text-[var(--color-text-1)] shadow-[var(--shadow-3)] cf-enter select-none"
      >
        <div role="radiogroup" aria-label="Tools" className="grid grid-cols-4 gap-1">
          {TOOLS.map((t) => {
            const on = isOn(t)
            return (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={on}
                title={t.label}
                onClick={() => {
                  if (t.pen) editor.chooseBrush(t.pen === 'chalk' ? 'chalk' : 'draw')
                  else editor.setTool(t.tool)
                  close()
                }}
                className={`grid h-11 place-items-center rounded-full transition-colors
                  ${on ? 'bg-[var(--color-selected-container)] text-[var(--color-on-selected-container)]' : ''}`}
              >
                <Icon icon={t.icon} label={t.label} size={20} />
              </button>
            )
          })}
        </div>
        <div className="h-px bg-[var(--color-divider)]" />
        <div role="radiogroup" aria-label="Colours" className="grid grid-cols-5 justify-items-center gap-2 py-0.5">
          {COLORS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={isColor(c)}
              title={c}
              aria-label={c}
              onClick={() => editor.setStyle({ color: c })}
              className={`size-8 shrink-0 rounded-full ring-offset-2 ring-offset-[var(--color-panel)] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.15)] transition-shadow
                ${isColor(c) ? 'ring-2 ring-[var(--color-text-1)]' : ''}`}
              style={{ background: toHex(c) }}
            />
          ))}
        </div>
      </div>
    </>
  )
}
