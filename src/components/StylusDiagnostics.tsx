import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  autoGesture,
  bindSignals,
  clearStylusLog,
  detectProfile,
  gestureOf,
  getStylusDevice,
  getStylusLog,
  getStylusSettings,
  SAME_PRESS_MS,
  setStylusDetecting,
  setStylusSettings,
  STYLUS_ACTIONS,
  subscribeStylus,
  type StylusGesture,
  type StylusLogEntry,
} from '../canvas'
import { Presence } from './Presence'
import { CloseButton } from './fonts/FontManager'
import { broadcastsAvailable, getBroadcastActions, setBroadcastActions } from '../lib/stylusNative'

/*
 * Stylus hardware diagnostics (Settings → Stylus shortcuts): while open, every signal a pen sends
 * (Android keys and buttons from the shell, PointerEvent buttons, stylus keys) lights up with its
 * raw code, event and source, and none of them runs anything. "Auto-bind" ties one to the
 * gesture it most likely is, in one tap: a pen this app has never seen works without an update.
 * Also here: the always-on live signal monitor (a pill at the top, actions keep running).
 */

let open = false
const openListeners = new Set<() => void>()
const setOpen = (v: boolean) => {
  open = v
  for (const l of openListeners) l()
}
export const openStylusDiagnostics = () => setOpen(true)
const useOpen = () =>
  useSyncExternalStore(
    (l) => {
      openListeners.add(l)
      return () => openListeners.delete(l)
    },
    () => open,
  )
const useStylus = <T,>(get: () => T) => useSyncExternalStore(subscribeStylus, get)

const GESTURE_LABEL: Record<StylusGesture, string> = { tap: 'Stylus tap', squeeze: 'Stylus squeeze' }
const actionLabel = (g: StylusGesture) => STYLUS_ACTIONS.find((a) => a.value === getStylusSettings()[g])?.label ?? ''

export function StylusDiagnostics() {
  const isOpen = useOpen()
  return (
    <Presence open={isOpen}>
      <div data-cf-ui className="fixed inset-0 z-[60] grid place-items-center overflow-hidden bg-[var(--color-scrim)] p-3 max-sm:p-0">
        <Diagnostics onClose={() => setOpen(false)} />
      </div>
    </Presence>
  )
}

function Diagnostics({ onClose }: { onClose: () => void }) {
  useStylus(getStylusSettings)
  const log = useStylus(getStylusLog)
  const device = useStylus(getStylusDevice)
  const found = detectProfile()

  // Signals are only shown while this is open; the log starts fresh.
  useEffect(() => {
    clearStylusLog()
    setStylusDetecting(true)
    return () => setStylusDetecting(false)
  }, [])

  // Each signal once (the newest of each), newest first.
  const latest = log[0]
  const rows: StylusLogEntry[] = []
  for (const e of log) if (!rows.some((r) => r.signal.id === e.signal.id)) rows.push(e)

  return (
    <div
      role="dialog"
      aria-label="Stylus hardware diagnostics"
      className="flex max-h-[min(40rem,100%)] w-[min(30rem,100%)] flex-col overflow-hidden rounded-[28px] max-sm:h-full max-sm:max-h-none max-sm:w-full max-sm:rounded-none max-sm:pt-[var(--cf-safe-top)] max-sm:pr-[var(--cf-safe-right)] max-sm:pb-[var(--cf-safe-bottom)] max-sm:pl-[var(--cf-safe-left)] bg-[var(--color-panel)] text-[var(--color-text-1)] shadow-[var(--shadow-3)] cf-enter"
    >
      <div className="flex items-center gap-2 py-2 pr-2 pl-5">
        <h2 className="flex-1 text-base font-medium">Stylus hardware diagnostics</h2>
        <CloseButton onClick={onClose} />
      </div>
      <div className="flex flex-col gap-3 overflow-y-auto px-5 pb-5 text-xs">
        <div className="rounded-2xl bg-[var(--color-surface-low)] px-3 py-2 shadow-[inset_0_0_0_1px_var(--color-divider)]">
          <div className="font-medium">Detected: {found.label}</div>
          <div className="text-[11px] text-[var(--color-text-3)]">{found.reason}</div>
          {device && (
            <div className="mt-1 font-mono text-[10.5px] text-[var(--color-text-3)]">
              {device.manufacturer} {device.model} · Android SDK {device.sdk}
              {(device.styluses ?? []).map((s) => (
                <div key={s.name}>
                  ✎ {s.name}
                  {s.bluetooth ? ' · Bluetooth' : ''}
                  {s.external ? ' · external' : ''}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* The live signal: lights up afresh with each one. */}
        <div
          key={latest?.n ?? 0}
          aria-live="polite"
          className={`grid min-h-24 place-items-center rounded-2xl px-3 py-3 text-center
            ${latest ? 'animate-[cf-stylus-flash_900ms_var(--m3-emph-decel)_both] bg-[var(--color-selected-container)] text-[var(--color-on-selected-container)]' : 'bg-[var(--color-surface-high)] text-[var(--color-text-3)]'}`}
        >
          {latest ? (
            <div className="flex flex-col gap-0.5">
              <span className="font-mono text-2xl font-semibold">{String(latest.signal.raw)}</span>
              <span className="text-sm font-medium">{latest.signal.label}</span>
              <span className="font-mono text-[11px] opacity-80">
                {latest.signal.source} · {latest.signal.type}
                {latest.signal.extra ? ` · ${latest.signal.extra}` : ''}
              </span>
            </div>
          ) : (
            <span>Squeeze, double-tap or click a button on your stylus…</span>
          )}
        </div>

        {rows.length > 0 && (
          <ul className="flex flex-col gap-1.5">
            {rows.map((e) => (
              <SignalRow key={e.signal.id} entry={e} />
            ))}
          </ul>
        )}
        <BroadcastActions />
        <p className="text-[11px] text-[var(--color-text-3)]">
          Nothing runs while this is open. Signals the system keeps for itself (e.g. Air command, or a vendor’s own pen service)
          never reach the app and can’t show here.
        </p>
      </div>
    </div>
  )
}

function SignalRow({ entry }: { entry: StylusLogEntry }) {
  const sig = entry.signal
  const bound = gestureOf(sig.id)
  const auto = autoGesture(sig)
  return (
    <li className="flex flex-col gap-1.5 rounded-2xl px-3 py-2 shadow-[inset_0_0_0_1px_var(--color-divider)]">
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 truncate font-medium">{sig.label}</span>
        <span className="shrink-0 font-mono text-[10.5px] text-[var(--color-text-3)]">{sig.id}</span>
      </div>
      <div className="font-mono text-[10.5px] text-[var(--color-text-3)]">
        {sig.source} · {sig.type}
        {sig.extra ? ` · ${sig.extra}` : ''}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-auto text-[11px]">{bound ? `→ ${GESTURE_LABEL[bound]}: ${actionLabel(bound)}` : 'Not bound'}</span>
        {bound !== auto && (
          <button
            type="button"
            onClick={() => bindSignals([sig.id], auto)}
            className="h-8 rounded-full bg-[var(--color-selected)] px-3 text-[11px] font-medium text-[var(--color-selected-contrast)]"
          >
            Auto-bind → {GESTURE_LABEL[auto]}
          </button>
        )}
        {(['tap', 'squeeze'] as const)
          .filter((g) => g !== auto || bound === auto)
          .map((g) => (
            <button
              key={g}
              type="button"
              aria-pressed={bound === g}
              onClick={() => bindSignals([sig.id], g)}
              className={`h-8 rounded-full px-3 text-[11px] font-medium shadow-[inset_0_0_0_1px_var(--color-divider)]
                ${bound === g ? 'bg-[var(--color-selected-container)] text-[var(--color-on-selected-container)] shadow-none' : ''}`}
            >
              {g === 'tap' ? 'Tap' : 'Squeeze'}
            </button>
          ))}
        {bound && (
          <button type="button" onClick={() => bindSignals([sig.id], 'none')} className="h-8 rounded-full px-3 text-[11px] font-medium shadow-[inset_0_0_0_1px_var(--color-divider)]">
            Ignore
          </button>
        )}
      </div>
    </li>
  )
}

/**
 * The always-on live signal monitor (Settings → Stylus shortcuts): a small pill at the top of the
 * screen that flashes each raw signal as it arrives (KeyCode | ScanCode | Device…), with one tap
 * to assign that exact signal (all the ways it arrived) to Squeeze or Double-tap. Actions keep
 * running meanwhile. With nothing arriving, it says where the gesture is probably going instead.
 */
export function StylusSignalMonitor() {
  const settings = useStylus(getStylusSettings)
  const log = useStylus(getStylusLog)
  if (!settings.overlay) return null
  const latest = log[0]
  // The latest press: every signal it came as (within the same-press window), the first one shown.
  const press = latest ? log.filter((e) => latest.at - e.at < SAME_PRESS_MS && e.outcome !== 'info').reverse() : []
  const shown = press[0] ?? latest
  const ids = [...new Set(press.map((e) => e.signal.id))]
  const bound = ids.length ? gestureOf(ids[0]) : null
  const fields = shown?.signal.fields?.map(([k, v]) => `${k}: ${v}`).join(' | ') ?? shown?.signal.label

  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(var(--cf-safe-top)+4.25rem)] z-[55] flex justify-center px-3">
      <div
        key={shown?.n ?? 0}
        aria-live="polite"
        className={`pointer-events-auto flex max-w-[min(40rem,100%)] flex-wrap items-center gap-x-2 gap-y-1.5 rounded-[24px] py-1.5 pr-1.5 pl-4 text-xs
          bg-[var(--color-surface-high)] text-[var(--color-text-1)] shadow-[var(--shadow-3)]
          ${shown ? 'animate-[cf-stylus-flash_700ms_var(--m3-emph-decel)_both]' : ''}`}
      >
        <span className="size-2 shrink-0 rounded-full bg-[var(--color-selected)]" aria-hidden />
        {shown ? (
          <span className="min-w-0 flex-1 basis-48 font-mono text-[11px] leading-snug break-words">
            {fields}
            {ids.length > 1 && <span className="text-[var(--color-text-3)]"> · +{ids.length - 1} more way{ids.length > 2 ? 's' : ''}</span>}
            {shown.outcome === 'ran' && <span className="text-[var(--color-text-3)]"> → {shown.action}</span>}
          </span>
        ) : (
          <span className="min-w-0 flex-1 basis-48 leading-snug">
            Live signal monitor: squeeze or double-tap the pen.{' '}
            <span className="text-[var(--color-text-3)]">
              Nothing shows? The tablet’s system settings (Stylus / Smart pen → shortcuts) are taking the gesture: set it to app-defined or pass-through.
            </span>
          </span>
        )}
        {shown && shown.outcome !== 'info' && (
          <span className="flex shrink-0 gap-1">
            {(['squeeze', 'tap'] as const).map((g) => (
              <button
                key={g}
                type="button"
                aria-pressed={bound === g}
                onClick={() => bindSignals(ids, g)}
                className={`h-8 rounded-full px-3 text-[11px] font-medium transition-colors
                  ${bound === g ? 'bg-[var(--color-selected)] text-[var(--color-selected-contrast)]' : 'bg-[var(--color-selected-container)] text-[var(--color-on-selected-container)]'}`}
              >
                {bound === g ? '✓ ' : 'Assign to '}
                {g === 'squeeze' ? 'Squeeze' : 'Double-tap'}
              </button>
            ))}
          </span>
        )}
        <button
          type="button"
          title="Turn off the signal monitor"
          aria-label="Turn off the signal monitor"
          onClick={() => setStylusSettings({ overlay: false })}
          className="grid size-8 shrink-0 place-items-center rounded-full"
        >
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
    </div>
  )
}

/** Broadcasts the Android shell listens for: the standard ones, and the user's own (by name). */
function BroadcastActions() {
  const [list, setList] = useState<{ defaults: string[]; custom: string[] } | null>(null)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!broadcastsAvailable()) return
    getBroadcastActions().then(setList, () => setError('The stylus bridge isn’t available in this build.'))
  }, [])
  if (!broadcastsAvailable()) return null
  const save = (custom: string[]) =>
    setBroadcastActions(custom).then(setList, (e: unknown) => setError(e instanceof Error ? e.message : 'Couldn’t save'))
  const add = () => {
    const a = draft.trim()
    if (!/^[\w.$-]+$/.test(a)) return setError('An action name looks like com.vendor.pen.ACTION')
    setError(null)
    setDraft('')
    if (list && !list.custom.includes(a)) void save([...list.custom, a])
  }
  return (
    <details className="rounded-2xl px-3 py-2 shadow-[inset_0_0_0_1px_var(--color-divider)]">
      <summary className="cursor-pointer font-medium">Broadcasts listened for</summary>
      <p className="mt-1 text-[11px] text-[var(--color-text-3)]">
        Some tablets announce pen gestures as a broadcast. Android only matches exact names (no wildcards) and vendors don’t publish
        theirs: find it with <span className="font-mono">adb logcat</span> while squeezing the pen, add it here, and it shows above.
      </p>
      <ul className="mt-1.5 flex flex-col gap-1 font-mono text-[10.5px]">
        {list?.defaults.map((a) => (
          <li key={a} className="break-all text-[var(--color-text-3)]">
            {a}
          </li>
        ))}
        {list?.custom.map((a) => (
          <li key={a} className="flex items-center gap-2 break-all">
            <span className="min-w-0 flex-1">{a}</span>
            <button type="button" onClick={() => void save(list.custom.filter((x) => x !== a))} className="h-7 shrink-0 rounded-full px-2.5 font-sans text-[11px] shadow-[inset_0_0_0_1px_var(--color-divider)]">
              Remove
            </button>
          </li>
        ))}
      </ul>
      <form
        className="mt-2 flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault()
          add()
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="com.vendor.pen.ACTION"
          aria-label="Broadcast action name"
          className="h-9 min-w-0 flex-1 rounded-full bg-[var(--color-surface-high)] px-3.5 font-mono text-[11px] outline-none shadow-[inset_0_0_0_1px_var(--color-divider)]"
        />
        <button type="submit" className="h-9 shrink-0 rounded-full bg-[var(--color-selected-container)] px-3.5 text-[11px] font-medium text-[var(--color-on-selected-container)]">
          Add
        </button>
      </form>
      {error && <p className="mt-1 text-[11px] text-[var(--color-warn)]">{error}</p>}
    </details>
  )
}
