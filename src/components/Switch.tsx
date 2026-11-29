/*
 * The Material 3 switch: a 52 × 32 track (outlined when off, primary when on) and a thumb of
 * 16 px off, 24 px on (28 px while pressed), with a 40 px state-layer halo round the thumb on
 * hover / press. The halo reaches 4 px past the track, so the switch keeps a 4 px margin all
 * round: nothing beside it (or a scrolling menu's edge) can cut it off. Styles: index.css
 * (.cf-switch).
 */
export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)} className="cf-switch">
      <span aria-hidden className="cf-switch-thumb" />
    </button>
  )
}
