import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { library, MAX_CANVASES, useCanvasList, useCurrentCanvasId, type CanvasMeta } from '../../lib/library'
import { Icon } from '../rail/primitives'
import { useListReorder } from './useListReorder'

/**
 * Drawer from the left listing every canvas with a thumbnail.
 * Tap a card to open that canvas; rename or delete it inline; add new canvases; drag a card
 * (long press with a finger or pen, or its grip) to put the canvases in another order.
 *
 * Layout: a card in the left column *below* the top row, so the top navigation stays visible
 * and usable (the menu button toggles the drawer) and nothing overlaps. The tool rail, which
 * lives in the same column, slides out of the way while the drawer is open. The dimmed
 * backdrop also starts below the top row. Rendered into <body>, so it sits above the canvas,
 * the rail and popovers, and pads itself for safe areas (notch, system bars).
 */
export function CanvasDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const canvases = useCanvasList()
  const currentId = useCurrentCanvasId()

  // Refresh the open canvas's preview whenever the drawer opens.
  useEffect(() => {
    if (open) void library.captureThumbnail()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const reorder = useListReorder(
    canvases.map((c) => c.id),
    (ids) => library.reorder(ids),
  )

  const openCanvas = async (id: string) => {
    onClose()
    await library.open(id)
  }

  return createPortal(
    <div
      data-cf-ui
      // The wrapper never takes input (the top row above the backdrop stays usable); only the
      // backdrop and the card do, and only while open.
      className="pointer-events-none fixed inset-0 z-[1000]"
      aria-hidden={!open}
      inert={!open}
    >
      <div
        className={`absolute inset-x-0 bottom-0 top-[var(--cf-drawer-top)] touch-none bg-[var(--color-scrim)] transition-opacity duration-300 ease-[var(--m3-emphasized)] ${open ? 'pointer-events-auto opacity-100' : 'opacity-0'}`}
        // pointerdown (not click): close before the canvas could react to the tap.
        onPointerDown={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onClose()
        }}
      />
      <aside
        role="dialog"
        aria-label="Canvases"
        className={`absolute top-[var(--cf-drawer-top)] bottom-[calc(var(--cf-safe-bottom)+0.75rem)] left-[calc(var(--cf-safe-left)+0.75rem)]
          flex w-[min(20rem,calc(100vw-var(--cf-safe-left)-var(--cf-safe-right)-1.5rem))] flex-col overflow-hidden rounded-[22px]
          bg-[var(--color-panel)] text-[var(--color-text-1)] shadow-[var(--shadow-3)]
          transition-[translate,opacity] duration-300 ease-[var(--m3-emphasized)]
          ${open ? 'pointer-events-auto translate-x-0 opacity-100' : '-translate-x-[calc(100%+2rem)] opacity-0'}`}
      >
        <header className="flex items-center justify-between px-4 pt-4 pb-3">
          <h2 className="text-base font-semibold tracking-tight">Canvases</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="grid size-9 place-items-center rounded-full"
          >
            <Icon icon="cross-2" label="Close" />
          </button>
        </header>

        <div className="px-4 pb-3">
          <button
            type="button"
            onClick={() => {
              onClose()
              void library.create()
            }}
            disabled={canvases.length >= MAX_CANVASES}
            className="flex h-10 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-opacity
              bg-[var(--color-selected)] text-[var(--color-selected-contrast)] disabled:opacity-40"
          >
            <Icon icon="plus" label="New" />
            New canvas
          </button>
        </div>

        <ul ref={reorder.listRef} className="cf-scroll relative flex-1 space-y-3 overflow-y-auto px-4 pt-1 pb-4">
          {canvases.map((c) => (
            <CanvasCard
              key={c.id}
              lifted={reorder.liftedId === c.id}
              itemProps={reorder.itemProps(c.id)}
              handleProps={reorder.handleProps(c.id, c.name)}
              canvas={c}
              active={c.id === currentId}
              canDelete={canvases.length > 1}
              onOpen={() => void openCanvas(c.id)}
              onDelete={() => void library.remove(c.id)}
            />
          ))}
        </ul>
      </aside>
    </div>,
    document.body,
  )
}

type Reorder = ReturnType<typeof useListReorder>

function CanvasCard({
  canvas,
  active,
  canDelete,
  onOpen,
  onDelete,
  lifted,
  itemProps,
  handleProps,
}: {
  lifted: boolean
  itemProps: ReturnType<Reorder['itemProps']>
  handleProps: ReturnType<Reorder['handleProps']>
  canvas: CanvasMeta
  active: boolean
  canDelete: boolean
  onOpen: () => void
  onDelete: () => void
}) {
  const [renaming, setRenaming] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (renaming) inputRef.current?.select()
  }, [renaming])

  useEffect(() => {
    if (!confirmDelete) return
    const t = setTimeout(() => setConfirmDelete(false), 3000)
    return () => clearTimeout(t)
  }, [confirmDelete])

  const commitName = (name: string) => {
    library.rename(canvas.id, name)
    setRenaming(false)
  }

  return (
    <li
      {...itemProps}
      // The highlight is drawn *inside* the card's edge, so it's never clipped by the scrolling
      // list or pushed into the "New canvas" button above it. Lifted (being dragged): it rises
      // above the others (M3 surface-container-highest, level-4 shadow), a little bigger.
      className={`relative overflow-hidden rounded-xl select-none [-webkit-touch-callout:none]
        transition-[scale,box-shadow,background-color] duration-200 ease-[var(--m3-emphasized)]
        ${active ? 'outline-2 -outline-offset-2 outline-[var(--color-selected)]' : 'outline-1 -outline-offset-1 outline-[var(--color-divider)]'}
        ${lifted ? 'z-10 scale-[1.03] cursor-grabbing bg-[var(--md-sys-color-surface-container-highest)] shadow-[var(--shadow-4)]' : ''}`}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-current={active ? 'page' : undefined}
        className="block aspect-[16/10] w-full overflow-hidden bg-[var(--color-muted-1)]"
      >
        {canvas.thumbnail ? (
          <img src={canvas.thumbnail} alt="" draggable={false} className="size-full object-contain" />
        ) : (
          <span className="grid size-full place-items-center text-xs text-[var(--color-text-3)]">
            {canvas.count === 0 ? 'Empty canvas' : 'Open to generate preview'}
          </span>
        )}
      </button>
      <div className="flex items-center gap-1 py-1.5 pr-2.5 pl-1">
        <button
          type="button"
          {...handleProps}
          className={`grid size-8 shrink-0 touch-none place-items-center rounded-full text-[var(--color-text-3)]
            ${lifted ? 'cursor-grabbing' : 'cursor-grab'}`}
        >
          <GripIcon />
        </button>
        {renaming ? (
          <input
            ref={inputRef}
            defaultValue={canvas.name}
            aria-label="Canvas name"
            onBlur={(e) => commitName(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key === 'Enter') commitName(e.currentTarget.value)
              if (e.key === 'Escape') setRenaming(false)
            }}
            className="h-7 min-w-0 flex-1 rounded-md bg-[var(--color-muted-1)] px-1.5 text-sm outline-none
              focus:ring-2 focus:ring-[var(--color-selected)]"
          />
        ) : (
          <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
            <div className="truncate text-sm font-medium">{canvas.name}</div>
            <div className="text-[11px] text-[var(--color-text-3)]">
              {canvas.count} item{canvas.count === 1 ? '' : 's'}
            </div>
          </button>
        )}
        <button
          type="button"
          title="Rename"
          aria-label={`Rename ${canvas.name}`}
          onClick={() => setRenaming(true)}
          className="grid size-8 shrink-0 place-items-center rounded-full"
        >
          <Icon icon="edit" label="Rename" />
        </button>
        {canDelete && (
          <button
            type="button"
            title={confirmDelete ? 'Tap again to delete' : 'Delete'}
            aria-label={confirmDelete ? `Confirm delete ${canvas.name}` : `Delete ${canvas.name}`}
            onClick={() => (confirmDelete ? onDelete() : setConfirmDelete(true))}
            className={`grid h-8 shrink-0 place-items-center rounded-full transition-[width,padding,background-color,color] duration-200 ease-[var(--m3-emphasized)]
              ${confirmDelete
                ? 'bg-[var(--color-warn)] px-2.5 text-xs font-semibold text-[var(--color-on-warn)]'
                : 'w-8'}`}
          >
            {confirmDelete ? 'Delete' : <Icon icon="trash" label="Delete" />}
          </button>
        )}
      </div>
    </li>
  )
}

/** M3 drag indicator: two columns of three dots. */
const GripIcon = () => (
  <svg viewBox="0 0 24 24" className="size-5 fill-current" aria-hidden>
    {[6, 12, 18].map((y) => (
      <g key={y}>
        <circle cx={9} cy={y} r={1.6} />
        <circle cx={15} cy={y} r={1.6} />
      </g>
    ))}
  </svg>
)
