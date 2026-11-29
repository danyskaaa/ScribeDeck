import { useLayoutEffect, useRef, useState, type MouseEvent } from 'react'
import { useEditor, useEditorValue } from '../canvas'
import { voice } from '../lib/voice'
import { Icon } from './icons'
import { TouchShield } from './TouchShield'

const EDGE = 12 // the screen margin popups keep (px)
/** Gap between the pen's tap and the prompt, so the pen hand doesn't hide it. */
const LIFT = 24

/**
 * The pen tapped the canvas with the text tool: rather than popping the keyboard up unasked,
 * offer the two ways to put text there, Keyboard or Voice. Placed above the tap (below it if
 * there's no room); a tap anywhere else closes it.
 */
export function TextPrompt() {
  const editor = useEditor()
  const prompt = useEditorValue((e) => e.textPrompt)
  const viewport = useEditorValue((e) => e.viewportSize)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!prompt || !el) return setPos(null)
    const w = el.offsetWidth
    const h = el.offsetHeight
    const left = Math.min(Math.max(prompt.screen.x - w / 2, EDGE), viewport.w - w - EDGE)
    const above = prompt.screen.y - LIFT - h
    const top = above >= EDGE ? above : Math.min(prompt.screen.y + LIFT, viewport.h - h - EDGE)
    setPos({ left, top })
  }, [prompt, viewport])

  if (!prompt) return null
  const close = () => editor.closeTextPrompt()
  const page = prompt.page

  return (
    <>
      <TouchShield active onDismiss={close} />
      <div
        ref={ref}
        role="dialog"
        aria-label="Add text"
        data-cf-ui
        style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
        className="absolute z-20 flex gap-1 rounded-2xl p-1.5 text-sm
          bg-[var(--color-panel)] text-[var(--color-text-1)] shadow-[var(--shadow-3)] cf-enter origin-top"
      >
        <Choice
          icon="keyboard"
          label="Keyboard"
          // Inside this tap, so the soft keyboard is allowed to open.
          onClick={() => {
            close()
            editor.createTextBox(page)
          }}
        />
        <Choice
          icon="mic"
          label="Voice"
          accent
          onClick={(e) => {
            // The indicator appears right where this button was.
            const anchor = e.currentTarget.getBoundingClientRect()
            close()
            void voice.start({ anchor, source: 'text-tool', label: 'Text', onText: (text) => editor.createTextBox(page, text) })
          }}
        />
      </div>
    </>
  )
}

function Choice({ icon, label, accent = false, onClick }: { icon: string; label: string; accent?: boolean; onClick: (e: MouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-w-20 flex-col items-center gap-1 rounded-xl px-4 py-2.5 text-xs font-medium transition-colors
        ${accent ? 'bg-[var(--color-primary-container)] text-[var(--color-on-primary-container)]' : 'bg-[var(--color-surface-high)]'}`}
    >
      <Icon icon={icon} label="" />
      {label}
    </button>
  )
}
