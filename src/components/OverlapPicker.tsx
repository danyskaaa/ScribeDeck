import { useEffect, useMemo } from 'react'
import { exportSvg, useEditor, useEditorValue, type Shape } from '../canvas'

/*
 * A tap where several objects lie on top of each other: instead of guessing, this list on the
 * right edge of the screen shows each of them (a small picture and a name), topmost first.
 * Tapping one selects it; pointing at one outlines it on the canvas; a tap anywhere else on
 * the canvas closes the list with nothing selected.
 */
export function OverlapPicker() {
  const editor = useEditor()
  const picker = useEditorValue((e) => e.overlapPicker)
  const dark = useEditorValue((e) => e.isDark)
  // How many of them still exist (an undo may have removed some meanwhile).
  const count = useEditorValue((e) => e.overlapPicker?.ids.filter((id) => e.store.get(id)).length ?? 0)

  // Escape closes it.
  useEffect(() => {
    if (!picker) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      editor.closeOverlapPicker()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [picker, editor])

  if (!picker || !count) return null
  return (
    <div
      data-cf-ui
      role="listbox"
      aria-label="Objects here"
      className="absolute top-1/2 right-3 z-30 flex max-h-[min(34rem,calc(100%-6rem))] w-[11.5rem] -translate-y-1/2 flex-col overflow-hidden rounded-2xl
        bg-[var(--color-panel)] text-[var(--color-text-1)] shadow-[var(--shadow-3)] animate-[cf-slide-in_280ms_var(--m3-emph-decel)_both]"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerLeave={() => editor.setHovered(null)}
    >
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-1.5">
        <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--color-text-3)]">{count} objects here</span>
        <button
          type="button"
          aria-label="Close"
          title="Close"
          onClick={() => editor.closeOverlapPicker()}
          className="grid size-6 place-items-center rounded-md"
        >
          <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden>
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      <div className="cf-scroll flex flex-col gap-1 overflow-y-auto px-1.5 pb-1.5">
        {picker.ids.map((id, i) => (
          <Item key={id} id={id} dark={dark} top={i === 0} />
        ))}
      </div>
    </div>
  )
}

function Item({ id, dark, top }: { id: string; dark: boolean; top: boolean }) {
  const editor = useEditor()
  const shape = useEditorValue((e) => e.store.get(id))
  const thumb = useMemo(() => (shape ? thumbnailOf(shape, dark) : null), [shape, dark])
  if (!shape) return null
  const name = nameOf(shape)
  return (
    <button
      type="button"
      role="option"
      aria-selected={false}
      title={name}
      onClick={() => editor.pickOverlapping(shape.id)}
      onPointerEnter={() => editor.setHovered(shape.id)}
      onFocus={() => editor.setHovered(shape.id)}
      className="flex items-center gap-2.5 rounded-xl p-1.5 text-left transition-colors"
    >
      <span className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-lg bg-[var(--color-muted-1)] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.06)]">
        {thumb ? <img src={thumb} alt="" draggable={false} className="max-h-full max-w-full object-contain p-1" /> : null}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-xs font-medium">{name}</span>
        <span className="block text-[10px] text-[var(--color-text-3)]">{top ? 'On top' : shape.groupId ? 'Group' : 'Below'}</span>
      </span>
    </button>
  )
}

/** A small picture of the object (its group, if it's in one), as an SVG data URL. */
function thumbnailOf(s: Shape, dark: boolean): string | null {
  try {
    const svg = exportSvg([s], { background: false, padding: 6, dark })
    return svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}` : null
  } catch {
    return null
  }
}

const GEO_NAMES: Record<string, string> = { rectangle: 'Rectangle', ellipse: 'Ellipse', triangle: 'Triangle', star: 'Star', diamond: 'Diamond', heart: 'Heart' }

/** A short name for the object, with a few words of its text when it has some. */
function nameOf(s: Shape): string {
  const words = (t?: string) => (t?.trim() ? `“${t.trim().replace(/\s+/g, ' ').slice(0, 24)}”` : '')
  switch (s.type) {
    case 'draw':
      return 'Pen stroke'
    case 'highlight':
      return 'Highlight'
    case 'fill':
      return 'Fill'
    case 'line':
      return 'Line'
    case 'arrow':
      return 'Arrow'
    case 'text':
      return words(s.text) || 'Text'
    case 'note':
      if (s.bare) return words(s.text) || 'Text box'
      return words(s.text) ? `Sticker ${words(s.text)}` : 'Sticker'
    case 'geo':
      return words(s.text) || (s.checklist ? 'Checkbox' : GEO_NAMES[s.geo] ?? 'Shape')
    case 'image':
      return 'Picture'
    case 'video':
      return 'Video'
    default:
      return 'Link'
  }
}
