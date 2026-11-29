import { useEffect, useState, useSyncExternalStore } from 'react'
import { getBounds, useEditor, type DrawShape, type ShapeStyle } from '../../canvas'
import { handwritingAvailable, recognizeHandwriting } from '../../lib/handwriting'
import {
  activeProfile,
  addConfusions,
  confusionsIn,
  emptyProfile,
  errorRate,
  lexiconOf,
  measureInk,
  PHRASES,
  resetProfile,
  saveProfile,
  type CalibrationPhrase,
  type HandwritingProfile,
  type InkMetrics,
  type Sample,
} from '../../lib/handwritingProfile'
import { CloseButton } from '../fonts/FontManager'
import { InkPad, type PadStroke } from '../InkPad'
import { Presence } from '../Presence'

/*
 * "Train handwriting recognition" (the top bar, beside Fonts): write a set of known phrases
 * (Cyrillic and Latin pangrams, joined-up letter pairs, digits; your own too) on ruled lines,
 * at your usual size, speed and slant. Saving analyses them (lib/handwritingProfile.ts): your
 * writing's geometry; your phrases read by the recogniser as it is and with your slant
 * straightened (kept if that reads better); your misreadings, to correct later readings with.
 * See progress, rewrite any phrase, reset the profile. The pad: stylus draws, two-finger tap
 * Undo, one-finger double tap Redo (InkPad).
 */

let open = false
const listeners = new Set<() => void>()
const setOpen = (v: boolean) => {
  open = v
  for (const l of listeners) l()
}
export const openCalibration = () => setOpen(true)
const useOpen = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => open,
  )

/** The pad: three ruled lines. Units: y down. */
const PAD_W = 1500
const LINE_H = 230
const LINES = 3
const PAD_H = LINE_H * LINES
const BASE = 160 // baseline within a line
const XH = 55 // x-height above it
const ASC = 115 // ascender / capitals above it
const INK = 6

export function CalibrationDialog() {
  const isOpen = useOpen()
  return (
    <Presence open={isOpen}>
      <div data-cf-ui className="fixed inset-0 z-[60] grid place-items-center overflow-hidden bg-[var(--color-scrim)] sm:p-3">
        <Calibration onClose={() => setOpen(false)} />
      </div>
    </Presence>
  )
}

function Calibration({ onClose }: { onClose: () => void }) {
  const editor = useEditor()
  const [profile, setProfile] = useState<HandwritingProfile>(() => activeProfile())
  const phrases = [...PHRASES, ...profile.customPhrases]
  const [writing, setWriting] = useState<CalibrationPhrase | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null)
  const [custom, setCustom] = useState('')
  const [confirmReset, setConfirmReset] = useState(false)
  const written = phrases.filter((p) => profile.samples[p.id]).length
  const nextUnwritten = (after?: string) => {
    const start = after ? phrases.findIndex((p) => p.id === after) + 1 : 0
    return [...phrases.slice(start), ...phrases.slice(0, start)].find((p) => !profile.samples[p.id] && p.id !== after) ?? null
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !writing && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [writing, busy, onClose])

  const style: ShapeStyle = { ...editor.style }
  const analyseAndSave = async (p: HandwritingProfile) => {
    setMessage(null)
    try {
      const next = await analyse(p, style, setBusy)
      await saveProfile(next)
      setProfile(next)
      setMessage({
        text: next.accuracy
          ? `Profile saved. On your phrases: ${pct(next.accuracy.before)} read right before, ${pct(next.accuracy.after)} with your profile.`
          : 'Profile saved (your writing’s shape). Recognition testing needs the Android app; it runs next time you save there.',
      })
    } catch (e) {
      setMessage({ text: `Couldn’t finish: ${e instanceof Error ? e.message : e}`, error: true })
    } finally {
      setBusy(null)
    }
  }

  if (writing) {
    return (
      <WritePhrase
        key={writing.id}
        phrase={writing}
        index={phrases.findIndex((p) => p.id === writing.id)}
        total={phrases.length}
        initial={profile.samples[writing.id]?.strokes ?? []}
        onBack={() => setWriting(null)}
        onSkip={() => setWriting(nextUnwritten(writing.id))}
        onDone={(strokes) => {
          const sample: Sample = { phraseId: writing.id, text: writing.text, lang: writing.lang, strokes, written: Date.now() }
          const next = { ...profile, samples: { ...profile.samples, [writing.id]: sample } }
          setProfile(next)
          // Kept straight away (the analysis comes with Save profile).
          void saveProfile(next)
          setWriting(nextUnwritten(writing.id))
        }}
      />
    )
  }

  return (
    <div
      role="dialog"
      aria-label="Train handwriting recognition"
      className="cf-enter cf-scroll cf-sheet flex h-full w-full max-w-[44rem] flex-col gap-4 overflow-y-auto overflow-x-hidden bg-[var(--color-surface-high)] p-5 text-[var(--color-text-1)] shadow-[var(--shadow-3)] sm:h-auto sm:max-h-[calc(100dvh-1.5rem)] sm:rounded-[28px]"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-[22px] leading-7">Train handwriting recognition</h2>
          <p className="mt-1 text-sm text-[var(--color-text-3)]">
            Write each phrase as you normally write. Converting handwriting to text then adapts to your slant and your usual misreadings.
          </p>
        </div>
        <CloseButton onClick={onClose} />
      </div>

      {/* Progress */}
      <div className="flex flex-col gap-2 rounded-2xl bg-[var(--color-surface-lowest)] p-4 shadow-[0_0_0_1px_var(--color-divider)]">
        <div className="flex items-center gap-3 text-sm">
          <span className="shrink-0 tabular-nums">
            {written} of {phrases.length} phrases written
          </span>
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--color-selected-container)]" aria-hidden>
            <div className="h-full rounded-full bg-[var(--color-selected)] transition-[width] duration-300" style={{ width: `${(written / phrases.length) * 100}%` }} />
          </div>
        </div>
        {profile.metrics ? <MetricsSummary p={profile} /> : <p className="text-sm text-[var(--color-text-3)]">No profile yet: write a few phrases, then save.</p>}
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!!busy}
          onClick={() => setWriting(nextUnwritten() ?? phrases[0])}
          className="h-10 rounded-full bg-[var(--color-selected)] px-5 text-sm font-medium text-[var(--color-selected-contrast)] disabled:opacity-40"
        >
          {written ? (written < phrases.length ? 'Continue writing' : 'Write again') : 'Start'}
        </button>
        <button
          type="button"
          disabled={!written || !!busy}
          onClick={() => void analyseAndSave(profile)}
          className="h-10 rounded-full bg-[var(--color-selected-container)] px-5 text-sm font-medium text-[var(--color-on-selected-container)] disabled:opacity-40"
        >
          {busy ?? 'Save profile'}
        </button>
        {confirmReset ? (
          <>
            <button
              type="button"
              onClick={() =>
                void resetProfile().then(() => {
                  setProfile(emptyProfile())
                  setConfirmReset(false)
                  setMessage({ text: 'Profile reset: recognition is back to its standard behaviour.' })
                })
              }
              className="h-10 rounded-full bg-[var(--color-warn)] px-4 text-sm font-medium text-[var(--color-on-warn)]"
            >
              Reset everything
            </button>
            <button type="button" onClick={() => setConfirmReset(false)} className="h-10 rounded-full px-4 text-sm font-medium">
              Keep
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={!written && !profile.metrics}
            onClick={() => setConfirmReset(true)}
            className="h-10 rounded-full px-4 text-sm font-medium shadow-[inset_0_0_0_1px_var(--color-outline)] disabled:opacity-40"
          >
            Reset profile
          </button>
        )}
      </div>
      {message && (
        <p role="status" className={`rounded-xl px-3 py-2 text-sm ${message.error ? 'bg-[var(--color-warn)]/12 text-[var(--color-warn)]' : 'bg-[var(--color-surface-low)]'}`}>
          {message.text}
        </p>
      )}

      {/* The phrases: tap one to write (or rewrite) it */}
      <section className="flex flex-col gap-1">
        <h3 className="px-1 text-sm font-medium text-[var(--color-selected)]">Phrases</h3>
        <ul className="flex flex-col overflow-hidden rounded-2xl bg-[var(--color-surface-lowest)] shadow-[0_0_0_1px_var(--color-divider)]">
          {phrases.map((p, i) => {
            const done = !!profile.samples[p.id]
            return (
              <li key={p.id} className={i ? 'border-t border-[var(--color-divider)]' : ''}>
                <div className="flex items-center gap-2 pr-2">
                  <button type="button" onClick={() => setWriting(p)} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-2.5 text-left">
                    <span
                      aria-hidden
                      className={`grid size-6 shrink-0 place-items-center rounded-full text-xs ${done ? 'bg-[var(--color-selected)] text-[var(--color-selected-contrast)]' : 'shadow-[inset_0_0_0_1.5px_var(--color-outline)]'}`}
                    >
                      {done ? '✓' : ''}
                    </span>
                    <span className="min-w-0 flex-1 text-sm">{p.text}</span>
                    <span className="shrink-0 text-xs text-[var(--color-text-3)]">{done ? 'Rewrite' : 'Write'}</span>
                  </button>
                  {p.custom && (
                    <button
                      type="button"
                      title="Remove this phrase"
                      aria-label="Remove this phrase"
                      onClick={() => {
                        const { [p.id]: _gone, ...samples } = profile.samples
                        void _gone
                        const next = { ...profile, samples, customPhrases: profile.customPhrases.filter((c) => c.id !== p.id) }
                        setProfile(next)
                        void saveProfile(next)
                      }}
                      className="grid size-8 place-items-center rounded-full text-[var(--color-text-3)]"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
        {/* Your own practice phrases */}
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            const text = custom.replace(/\s+/g, ' ').trim()
            if (!text) return
            const lang: CalibrationPhrase['lang'] = /[Ѐ-ӿ]/.test(text) ? (/[a-z]/i.test(text) ? 'auto:en+ru' : 'ru') : 'en-US'
            const phrase: CalibrationPhrase = { id: `custom-${Date.now().toString(36)}`, text, lang, custom: true }
            const next = { ...profile, customPhrases: [...profile.customPhrases, phrase] }
            setProfile(next)
            void saveProfile(next)
            setCustom('')
          }}
        >
          <input
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
            placeholder="Add your own phrase (words you often write)…"
            aria-label="Your own practice phrase"
            className="h-11 min-w-0 flex-1 rounded-xl bg-[var(--color-surface-lowest)] px-3 text-sm shadow-[inset_0_0_0_1px_var(--color-outline)] outline-none focus:shadow-[inset_0_0_0_2px_var(--color-selected)]"
          />
          <button type="submit" disabled={!custom.trim()} className="h-11 rounded-full bg-[var(--color-selected-container)] px-4 text-sm font-medium text-[var(--color-on-selected-container)] disabled:opacity-40">
            Add
          </button>
        </form>
      </section>
    </div>
  )
}

const pct = (v: number) => `${Math.round(v * 100)} %`
const deg = (r: number) => `${Math.round((r * 180) / Math.PI)}°`

function MetricsSummary({ p }: { p: HandwritingProfile }) {
  const m = p.metrics!
  const rows: [string, string][] = [
    ['Slant', `${deg(Math.abs(m.slant))} ${Math.abs(m.slant) < 0.03 ? '(upright)' : m.slant > 0 ? 'to the right' : 'to the left'}${p.deslant ? ' · straightened before reading' : ''}`],
    ['Capitals', `${m.capRatio.toFixed(2)} × the x-height`],
    ['Spacing', `${m.strokeGap.toFixed(2)} x-heights between strokes`],
    ['Joined-up', m.strokesPerLetter < 0.6 ? 'very (cursive)' : m.strokesPerLetter < 1 ? 'partly' : 'mostly separate letters'],
  ]
  return (
    <div className="flex flex-col gap-2 text-sm">
      {p.accuracy && (
        <p>
          Read right on your phrases: <b>{pct(p.accuracy.before)}</b> → <b>{pct(p.accuracy.after)}</b> with your profile
        </p>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-[var(--color-text-3)]">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {p.confusions.length > 0 && (
        <p className="text-[13px] text-[var(--color-text-3)]">
          Your usual misreadings:{' '}
          {p.confusions
            .slice(0, 8)
            .map((c) => `«${c.read}» → «${c.meant}»${c.count > 1 ? ` ×${c.count}` : ''}`)
            .join(', ')}
        </p>
      )}
    </div>
  )
}

/** Writing one phrase on the ruled pad. */
function WritePhrase({
  phrase,
  index,
  total,
  initial,
  onBack,
  onSkip,
  onDone,
}: {
  phrase: CalibrationPhrase
  index: number
  total: number
  initial: PadStroke[]
  onBack: () => void
  onSkip: () => void
  onDone: (strokes: PadStroke[]) => void
}) {
  const [hist, setHist] = useState<{ strokes: PadStroke[]; redo: PadStroke[] }>({ strokes: initial, redo: [] })
  const undo = () => setHist((h) => (h.strokes.length ? { strokes: h.strokes.slice(0, -1), redo: [...h.redo, h.strokes[h.strokes.length - 1]] } : h))
  const redo = () => setHist((h) => (h.redo.length ? { strokes: [...h.strokes, h.redo[h.redo.length - 1]], redo: h.redo.slice(0, -1) } : h))
  return (
    <div
      role="dialog"
      aria-label="Write the phrase"
      className="cf-enter cf-scroll cf-sheet flex h-full w-full max-w-[60rem] flex-col gap-3 overflow-y-auto overflow-x-hidden bg-[var(--color-surface-high)] p-4 text-[var(--color-text-1)] shadow-[var(--shadow-3)] sm:h-auto sm:max-h-[calc(100dvh-1.5rem)] sm:rounded-[28px]"
    >
      <div className="flex items-center gap-2">
        <CloseButton label="Back to the phrases" onClick={onBack} />
        <span className="text-sm text-[var(--color-text-3)]">
          Phrase {index + 1} of {total}
        </span>
      </div>
      <p className="px-1 text-xl leading-snug">{phrase.text}</p>
      <InkPad
        width={PAD_W}
        height={PAD_H}
        strokes={hist.strokes}
        ink={INK}
        onStroke={(s) => setHist((h) => ({ strokes: [...h.strokes, s], redo: [] }))}
        onUndo={undo}
        onRedo={redo}
        label="Writing pad"
        paint={(g, toPx, _k, size, c) => {
          for (let l = 0; l < LINES; l++) {
            const lines: [number, boolean, boolean][] = [
              [l * LINE_H + BASE - ASC, false, true],
              [l * LINE_H + BASE - XH, false, false],
              [l * LINE_H + BASE, true, false],
            ]
            for (const [y, strong, faint] of lines) {
              const py = Math.round(toPx(0, y).y) + 0.5
              g.strokeStyle = strong ? c.accent : c.sub
              g.globalAlpha = strong ? 0.55 : faint ? 0.15 : 0.3
              g.lineWidth = strong ? 1.5 : 1
              g.setLineDash(strong ? [] : [4, 5])
              g.beginPath()
              g.moveTo(0, py)
              g.lineTo(size.w, py)
              g.stroke()
            }
          }
        }}
      />
      <p className="text-center text-xs text-[var(--color-text-3)]">
        Baseline, x-height and capitals are marked · stylus writes · two-finger tap: undo · double-tap with one finger: redo
      </p>
      {/* (Phones: one row of five, pinned to the bottom.) */}
      <div className="cf-sheet-bar flex flex-wrap items-center justify-end gap-2 max-sm:mt-auto max-sm:grid max-sm:grid-cols-5 max-sm:gap-1.5">
        <Pill onClick={() => setHist({ strokes: [], redo: [] })} disabled={!hist.strokes.length} tonal>
          Clear
        </Pill>
        <Pill onClick={undo} disabled={!hist.strokes.length} tonal>
          Undo
        </Pill>
        <Pill onClick={redo} disabled={!hist.redo.length} tonal>
          Redo
        </Pill>
        <span className="flex-1 max-sm:hidden" />
        <Pill onClick={onSkip}>Skip</Pill>
        <Pill onClick={() => onDone(hist.strokes)} disabled={!hist.strokes.length} primary>
          Next ›
        </Pill>
      </div>
    </div>
  )
}

function Pill({ children, onClick, disabled, tonal = false, primary = false }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; tonal?: boolean; primary?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`h-10 shrink-0 rounded-full px-4 text-sm font-medium whitespace-nowrap disabled:opacity-38 max-sm:min-w-0 max-sm:px-1
        ${primary ? 'bg-[var(--color-selected)] text-[var(--color-selected-contrast)]' : tonal ? 'bg-[var(--color-selected-container)] text-[var(--color-on-selected-container)]' : 'shadow-[inset_0_0_0_1px_var(--color-outline)]'}`}
    >
      {children}
    </button>
  )
}

/** A written phrase as pen strokes the recogniser and the metrics take (absolute points). */
export function sampleShapes(sample: Sample, style: ShapeStyle): DrawShape[] {
  return sample.strokes.map((s, i) => ({ id: `cal-${sample.phraseId}-${i}`, type: 'draw', x: 0, y: 0, points: s.points, style }) as DrawShape)
}

/**
 * Analyse the written phrases into a profile: geometry from the ink; then, where recognition
 * works, each phrase read as the recogniser reads it and with the slant straightened, the
 * better way kept; the misreadings of the chosen way as confusions; and the accuracy before and
 * with the whole profile. `status` reports what it's doing.
 */
export async function analyse(p: HandwritingProfile, style: ShapeStyle, status: (s: string) => void): Promise<HandwritingProfile> {
  const samples = Object.values(p.samples).filter((s) => s.strokes.length)
  if (!samples.length) return p
  status('Measuring…')
  const shapes = samples.map((s) => sampleShapes(s, style))
  const letters = (t: string) => (t.match(/[\p{L}\p{N}]/gu) ?? []).length
  // Geometry: each phrase measured, averaged by its length.
  const ms = samples.map((s, i) => ({ m: measureInk(shapes[i], letters(s.text)), w: letters(s.text) || 1 }))
  const W = ms.reduce((a, x) => a + x.w, 0)
  const avg = (f: (m: InkMetrics) => number) => ms.reduce((a, x) => a + f(x.m) * x.w, 0) / W
  const metrics: InkMetrics = {
    slant: avg((m) => m.slant),
    xHeight: avg((m) => m.xHeight),
    capRatio: avg((m) => m.capRatio),
    strokeGap: avg((m) => m.strokeGap),
    strokesPerLetter: avg((m) => m.strokesPerLetter),
  }
  const lexicon = lexiconOf([...samples.map((s) => s.text)])
  const base: HandwritingProfile = { ...p, metrics, lexicon, confusions: [], deslant: false }
  if (!handwritingAvailable()) return { ...base, confusions: p.confusions, accuracy: null }

  const read = async (i: number, profile: HandwritingProfile | null) =>
    (await recognizeHandwriting(shapes[i], samples[i].lang, getBounds, (s) => shapes[i].indexOf(s), profile)).join(' ')
  const total = (errs: number[]) => errs.reduce((a, e, i) => a + e * (letters(samples[i].text) || 1), 0) / W

  const rawReads: string[] = []
  const slantReads: string[] = []
  for (let i = 0; i < samples.length; i++) {
    status(`Reading ${i + 1} of ${samples.length}…`)
    rawReads.push(await read(i, null))
    // Straightened only: no confusions or words yet, so it's the slant alone that's tested.
    slantReads.push(await read(i, { ...base, deslant: true }))
  }
  const errRaw = total(samples.map((s, i) => errorRate(s.text, rawReads[i])))
  const errSlant = total(samples.map((s, i) => errorRate(s.text, slantReads[i])))
  // Straightening is kept only if it clearly reads your writing better.
  const deslant = errSlant < errRaw - 0.01
  const chosen = deslant ? slantReads : rawReads
  let confusions = addConfusions([], samples.flatMap((s, i) => confusionsIn(s.text, chosen[i])))
  confusions = confusions.slice(0, 200)
  const profile: HandwritingProfile = { ...base, deslant, confusions }

  status('Checking…')
  const afterReads: string[] = []
  for (let i = 0; i < samples.length; i++) afterReads.push(await read(i, profile))
  const errAfter = total(samples.map((s, i) => errorRate(s.text, afterReads[i])))
  return { ...profile, accuracy: { before: 1 - errRaw, after: 1 - errAfter } }
}
