import { ERASER_SIZE_MAX, ERASER_SIZE_MIN, useEditor, useEditorValue, type EraserMode } from '../../canvas'
import { PillSlider } from '../PillSlider'
import { Popover, Section } from './primitives'

const MODES: { value: EraserMode; label: string; hint: string; icon: React.ReactNode }[] = [
  {
    value: 'object',
    label: 'Delete entire object',
    hint: 'Anything the eraser touches is removed',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="4" y="5" width="12" height="10" rx="2" strokeDasharray="3 2.5" />
        <path d="M14 13l6 6M20 13l-6 6" />
      </svg>
    ),
  },
  {
    value: 'stroke',
    label: 'Erase like a brush',
    hint: 'Cuts lines and shapes exactly where it passes; never deletes whole objects',
    icon: (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M3 9c2-3 4-3 5 0M16 9c1.5-3 3.5-3 5 0" />
        <circle cx="12" cy="10" r="3.2" fill="currentColor" fillOpacity={0.15} />
        <path d="M5 19h14" opacity={0.5} />
      </svg>
    ),
  },
]

/** The eraser's two modes and its size (a live preview circle shows it at its real size on screen). */
export function EraserPopover({ onDone }: { onDone: () => void }) {
  const editor = useEditor()
  const mode = useEditorValue((e) => e.eraserMode)
  const size = useEditorValue((e) => e.eraserSize)
  const zoom = useEditorValue((e) => e.camera.z)

  return (
    <Popover className="w-64">
      <Section title="Eraser">
        <div role="radiogroup" aria-label="Eraser mode" className="flex flex-col gap-1">
          {MODES.map((m) => {
            const active = mode === m.value
            return (
              <button
                key={m.value}
                type="button"
                role="radio"
                aria-checked={active}
                // Picking a mode closes the menu: the very next stroke erases (an open menu would
                // take that press just to close itself).
                onClick={() => {
                  editor.setEraserMode(m.value)
                  onDone()
                }}
                className={`flex items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors
                  ${active ? 'bg-[var(--color-selected-container)] text-[var(--color-on-selected-container)]' : ''}`}
              >
                <span className={`grid size-9 shrink-0 place-items-center rounded-lg `}>
                  {m.icon}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{m.label}</span>
                  <span className="block text-[11px] leading-snug text-[var(--color-text-3)]">{m.hint}</span>
                </span>
              </button>
            )
          })}
        </div>
      </Section>
      <Section title="Size" aside={<span className="tabular-nums normal-case">{Math.round(size * 2)} px</span>}>
        {/* Shown exactly as big as it erases at the current zoom (it's a size on the canvas,
            so zooming in makes it look bigger). Too big for the box: shown clipped, with the
            size it appears at. */}
        <div className="relative mb-1.5 grid h-[5.5rem] place-items-center overflow-hidden rounded-lg bg-[var(--color-muted-1)]">
          <span
            aria-hidden
            className="shrink-0 rounded-full border-[1.5px] border-[var(--color-text-3)] bg-[var(--color-muted-2)]"
            style={{ width: Math.max(2, size * 2 * zoom), height: Math.max(2, size * 2 * zoom) }}
          />
          {Math.abs(zoom - 1) > 0.01 && (
            <span className="absolute right-1.5 bottom-1 text-[10px] tabular-nums text-[var(--color-text-3)]">
              {Math.round(size * 2 * zoom)} px on screen at {Math.round(zoom * 100)}%
            </span>
          )}
        </div>
        <PillSlider
          min={ERASER_SIZE_MIN}
          max={ERASER_SIZE_MAX}
          value={size}
          display={String(Math.round(size * 2))}
          widest={String(ERASER_SIZE_MAX * 2)}
          unit="px"
          label="Eraser size"
          onChange={(v) => editor.setEraserSize(v)}
        />
      </Section>
    </Popover>
  )
}
