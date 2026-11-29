import { useSyncExternalStore } from 'react'
import {
  activeProfile,
  detectProfile,
  getStylusDevice,
  getStylusLog,
  getStylusSettings,
  setStylusSettings,
  STYLUS_ACTIONS,
  subscribeStylus,
  type StylusAction,
  type StylusGesture,
  type StylusProfile,
} from '../canvas'
import { PillSegmented } from './PillSegmented'
import { Switch } from './Switch'
import { openStylusDiagnostics } from './StylusDiagnostics'

const useStylus = <T,>(get: () => T) => useSyncExternalStore(subscribeStylus, get)

/** The rows each kind of pen gets: what its hardware can do. */
const ROWS: Record<StylusProfile, { gesture: StylusGesture; label: string; hint: string }[]> = {
  // One barrel button: it reports as the primary button (= the squeeze gesture).
  emr: [{ gesture: 'squeeze', label: 'Pen button click', hint: 'The S Pen’s barrel button, hovering or drawing' }],
  active: [
    { gesture: 'tap', label: 'Stylus tap', hint: 'Double tap on the barrel, second button' },
    { gesture: 'squeeze', label: 'Stylus squeeze', hint: 'Squeeze, or the barrel button' },
  ],
  standard: [
    { gesture: 'tap', label: 'Stylus tap', hint: 'If your pen has one: double tap, second button' },
    { gesture: 'squeeze', label: 'Stylus squeeze', hint: 'If your pen has one: squeeze, barrel button' },
  ],
}

const PROFILES = [
  { value: 'auto', label: 'Auto' },
  { value: 'emr', label: 'S Pen' },
  { value: 'active', label: 'Active' },
  { value: 'standard', label: 'Plain' },
] as const

/**
 * Settings → Stylus shortcuts (kept on this device): which kind of pen this is (found out, or
 * chosen), the action for each thing its hardware can do, the fallbacks, and the way into the
 * hardware diagnostics (raw codes, one-tap binding).
 */
export function StylusSettings() {
  const settings = useStylus(getStylusSettings)
  // Re-read whenever the device or a new signal is known (both notify).
  useStylus(getStylusDevice)
  useStylus(getStylusLog)
  const found = detectProfile()
  const profile = activeProfile(settings)

  return (
    <div className="flex flex-col gap-2.5 text-xs">
      <div className="flex items-start gap-2 rounded-2xl bg-[var(--color-surface-low)] px-3 py-2 shadow-[inset_0_0_0_1px_var(--color-divider)]">
        <PenGlyph />
        <span className="flex min-w-0 flex-col">
          <span className="font-medium">Detected: {found.label}</span>
          <span className="text-[11px] text-[var(--color-text-3)]">{found.reason}</span>
        </span>
      </div>
      <PillSegmented
        label="Pen type"
        options={PROFILES}
        value={settings.profile}
        onPick={(v) => setStylusSettings({ profile: v })}
        height="h-8"
      />

      {ROWS[profile].map((r) => (
        <label key={r.gesture} className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 flex-col">
            <span className="font-medium">{r.label}</span>
            <span className="text-[11px] text-[var(--color-text-3)]">{r.hint}</span>
          </span>
          <ActionSelect value={settings[r.gesture]} label={`${r.label} action`} onChange={(a) => setStylusSettings({ [r.gesture]: a })} />
        </label>
      ))}
      <p className="text-[11px] text-[var(--color-text-3)]">Fingers, with any pen: two-finger tap undoes; one finger selects and pans.</p>

      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 flex-col">
          <span className="font-medium">Pen-tip double tap</span>
          <span className="text-[11px] text-[var(--color-text-3)]">Fallback: two quick taps of the tip = Stylus tap</span>
        </span>
        <Switch checked={settings.tipDoubleTap} label="Pen-tip double tap" onChange={(v) => setStylusSettings({ tipDoubleTap: v })} />
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 flex-col">
          <span className="font-medium">Always-on live signal monitor</span>
          <span className="text-[11px] text-[var(--color-text-3)]">Every raw pen signal at the top of the screen, with one-tap assign</span>
        </span>
        <Switch checked={settings.overlay} label="Always-on live signal monitor" onChange={(v) => setStylusSettings({ overlay: v })} />
      </div>
      <button
        type="button"
        onClick={openStylusDiagnostics}
        className="h-9 rounded-full bg-[var(--color-selected-container)] px-4 text-xs font-medium text-[var(--color-on-selected-container)]"
      >
        Stylus hardware diagnostics
      </button>
    </div>
  )
}

export function ActionSelect({ value, label, onChange }: { value: StylusAction; label: string; onChange: (a: StylusAction) => void }) {
  return (
    <span className="relative shrink-0">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as StylusAction)}
        aria-label={label}
        className="h-9 appearance-none rounded-full bg-[var(--color-surface-high)] pr-8 pl-3.5 text-xs font-medium text-[var(--color-text-1)]
          outline-none shadow-[inset_0_0_0_1px_var(--color-divider)] focus-visible:shadow-[inset_0_0_0_2px_var(--color-selected)]"
      >
        {STYLUS_ACTIONS.map((a) => (
          <option key={a.value} value={a.value}>
            {a.label}
          </option>
        ))}
      </select>
      <svg aria-hidden viewBox="0 0 24 24" className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 fill-current text-[var(--color-text-3)]">
        <path d="M7 10l5 5 5-5z" />
      </svg>
    </span>
  )
}

const PenGlyph = () => (
  <svg viewBox="0 0 24 24" className="mt-0.5 size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M4 20l1.2-4.4L16 4.8a2.1 2.1 0 013 3L8.4 18.6zM14 7l3 3" />
  </svg>
)
