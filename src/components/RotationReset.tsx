import { useEditor, useEditorValue } from '../canvas'

/*
 * While the canvas is turned (two fingers twisted), a small compass under the top-right bar:
 * its needle shows which way is up on the page, and the angle; a tap glides the view back
 * upright. Hidden when the view is upright.
 */
export function RotationReset() {
  const editor = useEditor()
  const r = useEditorValue((e) => e.rotation)
  if (!r) return null
  const deg = Math.round((r * 180) / Math.PI)
  return (
    <button
      type="button"
      data-cf-ui
      title="Turn the canvas upright"
      aria-label={`Canvas turned ${deg}°. Turn it upright`}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={() => editor.resetRotation()}
      className="pointer-events-auto absolute top-[4.25rem] right-3 z-20 flex items-center gap-1.5 rounded-full py-1.5 pr-3 pl-1.5
        bg-[var(--color-panel)] text-[var(--color-text-1)] shadow-[var(--shadow-2)] cf-enter
       "
    >
      <span className="grid size-7 place-items-center rounded-full bg-[var(--color-muted-1)]">
        <svg viewBox="0 0 24 24" className="size-5" style={{ transform: `rotate(${r}rad)` }} aria-hidden>
          {/* The needle: red end points to the page's up. */}
          <path d="M12 3l3.2 9H8.8z" fill="var(--md-sys-color-error)" />
          <path d="M12 21l-3.2-9h6.4z" fill="currentColor" opacity={0.45} />
        </svg>
      </span>
      <span className="text-xs font-medium tabular-nums">{deg}°</span>
    </button>
  )
}
