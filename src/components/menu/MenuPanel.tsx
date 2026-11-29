import { useEditor, useEditorValue } from '../../canvas'
import { drawer, useDrawerOpen } from '../../lib/drawerState'
import { useCanvasList, useCurrentCanvasId } from '../../lib/library'
import { Icon, RailButton } from '../rail/primitives'
import { CanvasDrawer } from './CanvasDrawer'

/** Top-left pill styled like the rail: the canvases drawer trigger, plus undo and redo. Placed by App's top row. */
export function MenuPanel() {
  const editor = useEditor()
  const open = useDrawerOpen()
  const canUndo = useEditorValue((e) => e.store.canUndo)
  const canRedo = useEditorValue((e) => e.store.canRedo)
  const currentId = useCurrentCanvasId()
  const name = useCanvasList().find((c) => c.id === currentId)?.name ?? ''

  return (
    <>
      <div
        data-cf-ui
        className="pointer-events-auto flex shrink-0 items-center gap-1 rounded-[22px] p-1.5
          bg-[var(--color-panel)] text-[var(--color-text-1)] shadow-[var(--shadow-2)]"
      >
        <RailButton label={`Canvases (current: ${name})`} expanded={open} onClick={drawer.toggle}>
          <MenuIcon />
        </RailButton>
        <div className="mx-0.5 h-5 w-px bg-[var(--color-divider)]" />
        <RailButton label="Undo — Ctrl/⌘ Z" disabled={!canUndo} onClick={() => editor.undo()}>
          <Icon icon="undo" label="Undo" />
        </RailButton>
        <RailButton label="Redo — Ctrl/⌘ Shift Z" disabled={!canRedo} onClick={() => editor.redo()}>
          <Icon icon="redo" label="Redo" />
        </RailButton>
      </div>
      <CanvasDrawer open={open} onClose={drawer.close} />
    </>
  )
}

function MenuIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
      <path d="M4 7h16M4 12h16M4 17h10" />
    </svg>
  )
}
