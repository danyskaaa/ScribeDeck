import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { exportSvg, getBounds, useEditor, useEditorValue, type Frame } from '../canvas'
import { useDismiss } from '../hooks/useDismiss'
import { TouchShield } from './TouchShield'
import { Presence } from './Presence'

/*
 * Frames (saved views of the canvas, like scenes): ‹ and › step to the previous / next frame,
 * the frames button lists them all (a picture of each and its name; tap one to go there), and +
 * saves what's on screen now as a new frame.
 */
export function FramesBar() {
  const editor = useEditor()
  const frames = useEditorValue((e) => e.frames)
  const current = useEditorValue((e) => e.currentFrameId)
  const canPrev = useEditorValue((e) => e.canStepFrame(-1))
  const canNext = useEditorValue((e) => e.canStepFrame(1))
  const [open, setOpen] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  useDismiss(rootRef, open, () => setOpen(false))

  useEffect(() => {
    if (!flash) return
    const t = setTimeout(() => setFlash(null), 1600)
    return () => clearTimeout(t)
  }, [flash])

  const index = current ? frames.findIndex((f) => f.id === current) : -1
  const add = () => {
    const f = editor.addFrame()
    setFlash(`${f.name} saved`)
  }

  return (
    <div
      ref={rootRef}
      data-cf-ui
      className="pointer-events-auto relative flex shrink-0 items-center gap-0.5 rounded-[22px] p-1.5
        bg-[var(--color-panel)] text-[var(--color-text-1)] shadow-[var(--shadow-2)] select-none"
    >
      <BarButton label="Previous frame" disabled={!canPrev} onClick={() => editor.stepFrame(-1)}>
        <path d="M15 5l-7 7 7 7" />
      </BarButton>
      <button
        type="button"
        title="Frames"
        aria-label={`Frames${frames.length ? ` (${frames.length})` : ''}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((o) => !o)}
        className={`flex h-9 min-w-9 shrink-0 items-center justify-center gap-1 rounded-full px-2 transition-colors
          ${open ? 'bg-[var(--color-muted-2)]' : ''}`}
      >
        <FrameIcon />
        {frames.length > 0 && (
          <span className="text-xs font-medium tabular-nums text-[var(--color-text-3)]">
            {index >= 0 ? `${index + 1}/${frames.length}` : frames.length}
          </span>
        )}
      </button>
      <BarButton label="Next frame" disabled={!canNext} onClick={() => editor.stepFrame(1)}>
        <path d="M9 5l7 7-7 7" />
      </BarButton>
      <div className="mx-0.5 hidden h-5 w-px bg-[var(--color-divider)] sm:block" />
      <BarButton label="Add frame from this view" onClick={add}>
        <path d="M12 5v14M5 12h14" />
      </BarButton>

      <TouchShield active={open} onDismiss={() => setOpen(false)} />
      <Presence open={open}>
        <FramesList frames={frames} current={current} onAdd={add} onClose={() => setOpen(false)} />
      </Presence>

      {flash && !open && (
        <div
          role="status"
          className="absolute top-full left-1/2 mt-2 -translate-x-1/2 whitespace-nowrap rounded-md px-2.5 py-1 text-xs
            bg-[var(--color-text-1)] text-[var(--color-panel)] shadow-[var(--shadow-2)]"
        >
          {flash}
        </div>
      )}
    </div>
  )
}

function FramesList({ frames, current, onAdd, onClose }: { frames: readonly Frame[]; current: string | null; onAdd: () => void; onClose: () => void }) {
  const editor = useEditor()
  const [renaming, setRenaming] = useState<string | null>(null)
  // Pictures follow the canvas (drawn from the shapes inside each frame).
  const version = useEditorValue((e) => e.store.version)
  const dark = useEditorValue((e) => e.isDark)

  return (
    <div
      role="dialog"
      aria-label="Frames"
      // Phones: across the screen under the top row (12 px margins), wherever the button is.
      className="fixed inset-x-3 top-[calc(var(--cf-safe-top)+4.25rem)] z-50 flex max-h-[min(30rem,calc(100dvh-6rem))] flex-col overflow-hidden
        sm:absolute sm:inset-x-auto sm:top-full sm:left-1/2 sm:mt-2.5 sm:w-[min(19rem,calc(100vw-1.5rem))] sm:-translate-x-1/2
        rounded-2xl bg-[var(--color-panel)] text-[var(--color-text-1)] shadow-[var(--shadow-3)] cf-enter origin-top"
    >
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-1.5">
        <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--color-text-3)]">Frames</span>
        <button
          type="button"
          onClick={onAdd}
          className="flex items-center gap-1 rounded-full bg-[var(--color-selected)] px-2.5 py-1 text-xs font-medium text-[var(--color-selected-contrast)]"
        >
          <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" aria-hidden>
            <path d="M12 5v14M5 12h14" />
          </svg>
          Add this view
        </button>
      </div>
      {frames.length === 0 ? (
        <p className="px-3 pb-3 text-xs leading-relaxed text-[var(--color-text-3)]">
          No frames yet. Move the canvas to a view you want to come back to, then tap + to save it as a frame.
        </p>
      ) : (
        <ol className="cf-scroll flex flex-col gap-1 overflow-y-auto px-1.5 pb-1.5">
          {frames.map((f, i) => (
            <FrameRow
              key={f.id}
              frame={f}
              number={i + 1}
              first={i === 0}
              last={i === frames.length - 1}
              active={f.id === current}
              version={version}
              dark={dark}
              renaming={renaming === f.id}
              onRename={(on) => setRenaming(on ? f.id : null)}
              onGo={() => {
                editor.goToFrame(f.id)
                onClose()
              }}
            />
          ))}
        </ol>
      )}
    </div>
  )
}

function FrameRow({
  frame,
  number,
  first,
  last,
  active,
  version,
  dark,
  renaming,
  onRename,
  onGo,
}: {
  frame: Frame
  number: number
  first: boolean
  last: boolean
  active: boolean
  version: number
  dark: boolean
  renaming: boolean
  onRename: (on: boolean) => void
  onGo: () => void
}) {
  const editor = useEditor()
  const [menu, setMenu] = useState(false)
  const thumb = useMemo(() => frameThumbnail(editor, frame, dark), [editor, frame, dark, version])
  const aspect = Math.min(2, Math.max(0.5, frame.w / (frame.h || 1)))

  return (
    <li className={`rounded-xl ${active ? 'bg-[var(--color-selected-container)] text-[var(--color-on-selected-container)]' : ''}`}>
      <div className="flex items-center gap-2 p-1.5">
        <button
          type="button"
          onClick={onGo}
          title={`Go to ${frame.name}`}
          aria-label={`Go to ${frame.name}`}
          className="grid h-14 w-20 shrink-0 place-items-center overflow-hidden rounded-lg bg-[var(--cf-canvas-bg)] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.08)]"
        >
          {thumb ? (
            <img src={thumb} alt="" draggable={false} style={{ aspectRatio: aspect }} className="max-h-full max-w-full object-contain" />
          ) : null}
        </button>
        <div className="min-w-0 flex-1">
          {renaming ? (
            <input
              autoFocus
              defaultValue={frame.name}
              aria-label="Frame name"
              maxLength={60}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => {
                editor.renameFrame(frame.id, e.currentTarget.value)
                onRename(false)
              }}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter') e.currentTarget.blur()
                else if (e.key === 'Escape') {
                  e.currentTarget.value = frame.name
                  e.currentTarget.blur()
                }
              }}
              className="w-full rounded-md bg-[var(--color-muted-1)] px-1.5 py-1 text-xs font-medium outline-none focus:shadow-[inset_0_0_0_1.5px_var(--color-selected)]"
            />
          ) : (
            <button type="button" onClick={onGo} className="block w-full min-w-0 text-left">
              <span className="block truncate text-xs font-medium">{frame.name}</span>
              <span className="block text-[10px] text-[var(--color-text-3)] tabular-nums">
                {number} · {Math.round(frame.z * 100)}%
              </span>
            </button>
          )}
        </div>
        <button
          type="button"
          title="More"
          aria-label={`${frame.name}: more`}
          aria-expanded={menu}
          onClick={() => setMenu((m) => !m)}
          className={`grid size-8 shrink-0 place-items-center rounded-full transition-colors ${menu ? 'bg-[var(--color-muted-2)]' : ''}`}
        >
          <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden>
            <circle cx="5" cy="12" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="19" cy="12" r="1.8" />
          </svg>
        </button>
      </div>
      {menu && (
        <div className="flex flex-wrap gap-1 px-1.5 pb-1.5">
          <Chip onClick={() => (setMenu(false), onRename(true))}>Rename</Chip>
          <Chip onClick={() => (setMenu(false), editor.updateFrame(frame.id))}>Use current view</Chip>
          {!first && <Chip onClick={() => editor.moveFrame(frame.id, -1)}>Move up</Chip>}
          {!last && <Chip onClick={() => editor.moveFrame(frame.id, 1)}>Move down</Chip>}
          <Chip danger onClick={() => editor.removeFrame(frame.id)}>
            Delete
          </Chip>
        </div>
      )}
    </li>
  )
}

function Chip({ onClick, danger = false, children }: { onClick: () => void; danger?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full bg-[var(--color-muted-1)] px-2.5 py-1 text-[11px] font-medium transition-colors
        ${danger ? 'text-[var(--color-warn)]' : ''}`}
    >
      {children}
    </button>
  )
}

/** A picture of what's inside the frame (cropped to it), as an SVG data URL. */
function frameThumbnail(editor: ReturnType<typeof useEditor>, f: Frame, dark: boolean): string | null {
  try {
    const box = { x: f.x, y: f.y, w: f.w, h: f.h }
    const shapes = editor.store.getAll().filter((s) => overlaps(getBounds(s), box))
    const svg = exportSvg(shapes, { bounds: box, background: true, dark, customColors: editor.customColors })
    return svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : null
  } catch {
    return null
  }
}

type B = { x: number; y: number; w: number; h: number }
const overlaps = (a: B, b: B) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

function BarButton({ label, disabled = false, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      // Phones: only the frames button shows (its list has Add, and a tap goes to a frame).
      className="hidden size-9 shrink-0 place-items-center rounded-full transition-colors disabled:opacity-35 disabled:hover:bg-transparent sm:grid"
    >
      <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
    </button>
  )
}

/** A frame: a rectangle with corner brackets, like a viewfinder. */
function FrameIcon() {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 8V5.5A1.5 1.5 0 015.5 4H8M16 4h2.5A1.5 1.5 0 0120 5.5V8M20 16v2.5a1.5 1.5 0 01-1.5 1.5H16M8 20H5.5A1.5 1.5 0 014 18.5V16" />
      <rect x="8" y="9" width="8" height="6" rx="1" />
    </svg>
  )
}
