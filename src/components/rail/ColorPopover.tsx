import { useEditor } from '../../canvas'
import { usePaletteHex } from '../../hooks/usePalette'
import { ColorControls } from '../CustomColor'
import { Popover, Section } from './primitives'

/** Merge key: a whole wheel/slider drag is one undo step. */
const DRAG = 'color-mix'

/** The preset colours (palette tokens: they follow light / dark). */
const PRESETS = ['black', 'grey', 'violet', 'blue', 'light-blue', 'green', 'yellow', 'orange', 'red', 'white']

/**
 * The toolbar's colour menu: everything in one card, the preset colours at the top and right
 * below them the custom colour (the wheel, the eyedropper with the hex code, the R/G/B pill
 * sliders). (The object menus' colour rows open these in a panel of their own instead.) It sets
 * the colour for new strokes and shapes and the selection, live; a whole wheel or slider drag
 * is one undo step. The recent colours stacked on the rail give quick access to previous picks.
 */
export function ColorPopover({ color, onPick }: { color: string | null; onPick?: () => void }) {
  const editor = useEditor()
  const toHex = usePaletteHex()
  const hex = color ? toHex(color) : '#000000'

  const apply = (next: string, merge?: string) => editor.setStyle({ color: next.toLowerCase() }, merge)
  const isPreset = (c: string) => color === c || toHex(c).toLowerCase() === hex.toLowerCase()

  // The eyedropper: pick a colour (and the rest of an object's look) from the canvas. The
  // picker closes so the canvas is free to aim at; the magnifier shows what will be taken.
  const pick = () => {
    onPick?.()
    editor.startEyedropper()
  }

  return (
    <Popover className="w-64">
      <Section title="Color">
        <div role="radiogroup" aria-label="Colours" className="grid grid-cols-5 justify-items-center gap-2">
          {PRESETS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={isPreset(c)}
              title={c}
              aria-label={c}
              // A preset keeps its token, so it follows light / dark.
              onClick={() => editor.setStyle({ color: c })}
              className={`size-7 shrink-0 rounded-full ring-offset-2 ring-offset-[var(--color-panel)] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.15)] transition-shadow
                ${isPreset(c) ? 'ring-2 ring-[var(--color-text-1)]' : ''}`}
              style={{ background: toHex(c) }}
            />
          ))}
        </div>
      </Section>
      {/* The custom colour, in the same card. */}
      <Section title="Custom">
        <ColorControls
          hex={hex}
          wheelSize={170}
          onChange={(h, merge) => apply(h, merge && `${DRAG}:${merge}`)}
          // The pen's colour: the toolbar's own eyedropper (this menu closes so the canvas is free).
          onEyedrop={pick}
        />
      </Section>
    </Popover>
  )
}
