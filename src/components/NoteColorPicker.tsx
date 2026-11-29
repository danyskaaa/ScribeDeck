import { getNoteColorLabel, getNoteSwatch, NOTE_COLORS, useEditorValue, type NoteColor } from '../canvas'

/** Swatch grid for sticky-note backgrounds. `value` is null when nothing (or a mix) is chosen. */
export function NoteColorPicker({ value, onPick }: { value: NoteColor | null; onPick: (color: NoteColor) => void }) {
  const isDark = useEditorValue((e) => e.isDark)
  return (
    <div className="grid grid-cols-[repeat(4,2.75rem)] gap-1.5">
      {NOTE_COLORS.map((color) => {
        const swatch = getNoteSwatch(color, isDark)
        const active = color === value
        return (
          <button
            key={color}
            type="button"
            title={getNoteColorLabel(color)}
            aria-label={getNoteColorLabel(color)}
            aria-pressed={active}
            onClick={() => onPick(color)}
            className={`grid h-9 place-items-center rounded-md transition-transform hover:scale-105
              ring-offset-1 ring-offset-[var(--color-panel)]
              ${active ? 'ring-2 ring-[var(--color-selected)]' : 'ring-1 ring-black/10'}`}
            style={{ background: swatch.fill, color: swatch.text }}
          >
            {active && (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M20 6 9 17l-5-5" />
              </svg>
            )}
          </button>
        )
      })}
    </div>
  )
}
