import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useEditor, useEditorValue } from '../canvas'
import { Icon } from './icons'
import { TouchShield } from './TouchShield'

const EDGE = 12 // the screen margin popups keep (px)
/** Gap between the press point and the menu, so the finger doesn't hide it. */
const LIFT = 28

/**
 * Menu for a long press on empty canvas: Paste (centred where the press was) and Select all.
 * Everything you can do with objects is in the object menu, which appears for any selection
 * (a long press on an object selects it). Placed above the press point (below it if there's
 * no room), always fully on screen.
 */
export function ContextMenu() {
  const editor = useEditor()
  const menu = useEditorValue((e) => e.contextMenu)
  const hasClipboard = useEditorValue((e) => e.hasClipboard)
  const viewport = useEditorValue((e) => e.viewportSize)
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!menu || !el) return setPos(null)
    const w = el.offsetWidth
    const h = el.offsetHeight
    const left = Math.min(Math.max(menu.screen.x - w / 2, EDGE), viewport.w - w - EDGE)
    const above = menu.screen.y - LIFT - h
    const top = above >= EDGE ? above : Math.min(menu.screen.y + LIFT, viewport.h - h - EDGE)
    setPos({ left, top })
  }, [menu, viewport])

  if (!menu) return null
  const close = () => editor.closeContextMenu()
  const run = (fn: () => void) => () => {
    fn()
    close()
  }

  return (
    <>
      <TouchShield active onDismiss={close} />
      <div
        ref={ref}
        role="menu"
        data-cf-ui
        style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
        className="absolute z-20 flex items-stretch overflow-hidden rounded-xl text-sm
          bg-[var(--color-panel)] text-[var(--color-text-1)] shadow-[var(--shadow-3)] cf-enter origin-top-left"
      >
        <Item icon="paste" label="Paste" disabled={!hasClipboard} onClick={run(() => editor.paste(menu.page))} />
        <Item icon="select-all" label="Select all" disabled={false} onClick={run(() => editor.selectAll())} />
      </div>
    </>
  )
}

function Item({ icon, label, disabled, onClick }: { icon: string; label: string; disabled: boolean; onClick: () => void }): ReactNode {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className="flex min-w-16 flex-1 flex-col items-center gap-0.5 px-3 py-2 text-xs font-medium transition-colors
        disabled:opacity-35
        [&+&]:border-l [&+&]:border-[var(--color-divider)]"
    >
      <Icon icon={icon} label="" />
      {label}
    </button>
  )
}
