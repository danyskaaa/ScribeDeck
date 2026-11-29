import { useEffect, useState } from 'react'
import { useEditor } from '../../canvas'
import { handwritingFont, saveHandwritingFont, skippedInLastSave, type HandGlyph } from '../../lib/fonts'
import { GLYPH_CHARS, GLYPH_GROUPS, METRICS, type GlyphStroke } from '../../lib/glyphSet'
import { InkPad } from '../InkPad'
import { PillSegmented } from '../PillSegmented'
import { PillSlider } from '../PillSlider'
import { CloseButton } from './FontManager'

/*
 * The handwriting font creator: draw your own font, one character at a time. A drawing pad
 * with the font's guide lines (ascender, cap height, x-height, baseline, descender) and a faint
 * example of the character to write; undo, clear, ink thickness, previous / next; a strip of
 * every character (Cyrillic, Latin, digits, punctuation) to jump to any one, drawn ones marked.
 * The stylus draws; fingers tap: two = Undo, one finger twice (or three) = Redo.
 * Any can be skipped (those show in the system font). Saving traces the drawings into outlines
 * and compiles a real font (lib/fontBuild.ts), installed at once and made the font for new text.
 */

const DEFAULT_INK = 60

export function HandwritingWizard({ editId, onClose }: { editId: string | null; onClose: () => void }) {
  const editor = useEditor()
  const existing = editId ? handwritingFont(editId) : null
  const [name, setName] = useState(existing?.name ?? 'My handwriting')
  // The drawings, and per character the strokes undone (to redo), kept together.
  const [hist, setHist] = useState<{ glyphs: Record<string, HandGlyph>; redo: Record<string, GlyphStroke[]> }>(() => ({ glyphs: existing?.glyphs ?? {}, redo: {} }))
  const glyphs = hist.glyphs
  const [index, setIndex] = useState(0)
  const [ink, setInk] = useState(DEFAULT_INK)
  const [dirty, setDirty] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  const [saving, setSaving] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  const char = GLYPH_CHARS[index]
  const strokes = glyphs[char]?.strokes ?? []
  const drawn = GLYPH_CHARS.filter((c) => glyphs[c]?.strokes.length).length
  const group = GLYPH_GROUPS.find((g) => g.chars.includes(char))!

  // Redrawn: its outlines are traced again on save. A new stroke or Clear ends what can be redone.
  const setStrokes = (next: GlyphStroke[]) => {
    setHist((h) => ({ glyphs: { ...h.glyphs, [char]: { strokes: next } }, redo: { ...h.redo, [char]: [] } }))
    setDirty(true)
  }
  const addStroke = (stroke: GlyphStroke) => {
    setHist((h) => ({ glyphs: { ...h.glyphs, [char]: { strokes: [...(h.glyphs[char]?.strokes ?? []), stroke] } }, redo: { ...h.redo, [char]: [] } }))
    setDirty(true)
  }
  const undo = () =>
    setHist((h) => {
      const cur = h.glyphs[char]?.strokes ?? []
      if (!cur.length) return h
      return { glyphs: { ...h.glyphs, [char]: { strokes: cur.slice(0, -1) } }, redo: { ...h.redo, [char]: [...(h.redo[char] ?? []), cur[cur.length - 1]] } }
    })
  const redo = () =>
    setHist((h) => {
      const back = h.redo[char] ?? []
      if (!back.length) return h
      return { glyphs: { ...h.glyphs, [char]: { strokes: [...(h.glyphs[char]?.strokes ?? []), back[back.length - 1]] } }, redo: { ...h.redo, [char]: back.slice(0, -1) } }
    })
  const canRedo = !!hist.redo[char]?.length
  const go = (d: number) => setIndex((i) => Math.min(GLYPH_CHARS.length - 1, Math.max(0, i + d)))

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return
      if (e.key === 'ArrowRight') go(1)
      else if (e.key === 'ArrowLeft') go(-1)
      else if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) redo()
      else if ((e.ctrlKey || e.metaKey) && e.key === 'z') undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const save = async () => {
    if (!drawn) return setError('Draw at least one character first.')
    setError(null)
    setSaving(0)
    try {
      const id = await saveHandwritingFont(editId, name, glyphs, setSaving)
      editor.setFont(id) // straight away the font for new text and handwriting conversion
      const skipped = skippedInLastSave()
      // Saved either way; anything left out is said (it shows in the system font).
      if (skipped.length) setError(`Saved. Couldn’t trace ${skipped.join(' ')}: redraw ${skipped.length > 1 ? 'them' : 'it'} and save again.`)
      else onClose()
    } catch (e) {
      setError(`Couldn’t make the font: ${e instanceof Error ? e.message : e}`)
    } finally {
      setSaving(null)
    }
  }

  return (
    <div data-cf-ui className="fixed inset-0 z-[61] grid place-items-center overflow-hidden bg-[var(--color-scrim)] sm:p-3">
      <div
        role="dialog"
        aria-label={editId ? 'Edit handwriting font' : 'Create handwriting font'}
        className="cf-enter cf-scroll cf-sheet flex h-full w-full max-w-[52rem] flex-col gap-3 overflow-y-auto overflow-x-hidden bg-[var(--color-surface-high)] p-4 text-[var(--color-text-1)] shadow-[var(--shadow-3)] sm:h-auto sm:max-h-[calc(100dvh-1.5rem)] sm:rounded-[28px]"
      >
        {/* Header: close · name · save */}
        <div className="flex items-center gap-2">
          <CloseButton label="Close the font creator" onClick={() => (dirty && !confirmClose ? setConfirmClose(true) : onClose())} />
          <input
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setDirty(true)
            }}
            aria-label="Font name"
            placeholder="Font name"
            onKeyDown={(e) => e.stopPropagation()}
            className="h-11 min-w-0 flex-1 rounded-xl bg-[var(--color-surface-lowest)] px-3 text-base shadow-[inset_0_0_0_1px_var(--color-outline)] outline-none focus:shadow-[inset_0_0_0_2px_var(--color-selected)]"
          />
          <button
            type="button"
            disabled={saving !== null}
            onClick={() => void save()}
            className="h-10 shrink-0 rounded-full bg-[var(--color-selected)] px-5 text-sm font-medium text-[var(--color-selected-contrast)] disabled:opacity-60"
          >
            {saving !== null ? `Making… ${Math.round(saving * 100)}%` : 'Save font'}
          </button>
        </div>
        {confirmClose && (
          <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl bg-[var(--color-surface-low)] px-3 py-2 text-sm">
            <span className="flex-1">Close without saving? Your drawings will be lost.</span>
            <button type="button" className="h-8 rounded-full px-3 font-medium text-[var(--color-warn)]" onClick={onClose}>
              Discard
            </button>
            <button type="button" className="h-8 rounded-full bg-[var(--color-selected-container)] px-3 font-medium text-[var(--color-on-selected-container)]" onClick={() => setConfirmClose(false)}>
              Keep drawing
            </button>
          </div>
        )}
        {error && <p className="rounded-xl bg-[var(--color-warn)]/12 px-3 py-2 text-sm text-[var(--color-warn)]">{error}</p>}

        {/* Progress */}
        <div className="flex items-center gap-3 text-sm">
          <span className="shrink-0 tabular-nums text-[var(--color-text-3)]">
            {drawn} of {GLYPH_CHARS.length} drawn
          </span>
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--color-selected-container)]" aria-hidden>
            <div className="h-full rounded-full bg-[var(--color-selected)] transition-[width] duration-300" style={{ width: `${(drawn / GLYPH_CHARS.length) * 100}%` }} />
          </div>
        </div>

        {/* The pad */}
        <div className="flex flex-col items-center gap-2">
          <div className="flex w-full items-baseline justify-between px-1">
            <span className="text-sm text-[var(--color-text-3)]">
              Write <span className="text-xl font-medium text-[var(--color-text-1)]">{char}</span> on the lines
            </span>
            <span className="text-xs text-[var(--color-text-3)]">optional: skip any you like</span>
          </div>
          <GlyphPad key={char} char={char} strokes={strokes} ink={ink} onStroke={addStroke} onUndo={undo} onRedo={redo} />
          <p className="text-center text-xs text-[var(--color-text-3)]">Draw with the stylus · two-finger tap: undo · double-tap with one finger: redo</p>
        </div>

        {/* Controls (phones: one row of five, the ink slider under it, pinned to the bottom) */}
        <div className="cf-sheet-bar flex flex-wrap items-center gap-2 max-sm:order-last max-sm:mt-auto max-sm:grid max-sm:grid-cols-5 max-sm:gap-1.5">
          <PillButton onClick={() => go(-1)} disabled={index === 0} label="Previous character">
            ‹ Prev
          </PillButton>
          <PillButton onClick={undo} disabled={!strokes.length} label="Undo the last stroke" tonal>
            Undo
          </PillButton>
          <PillButton onClick={redo} disabled={!canRedo} label="Redo" tonal>
            Redo
          </PillButton>
          <PillButton onClick={() => setStrokes([])} disabled={!strokes.length} label="Clear this character" tonal>
            Clear
          </PillButton>
          <label className="flex min-w-[10rem] flex-1 items-center gap-2 text-xs max-sm:order-last max-sm:col-span-5 max-sm:min-w-0" title="Ink thickness">
            <span className="text-[var(--color-text-3)]">Ink</span>
            <PillSlider className="flex-1" min={20} max={140} step={5} value={ink} display={String(ink)} widest="140" label="Ink thickness" onChange={setInk} />
          </label>
          <PillButton onClick={() => go(1)} disabled={index === GLYPH_CHARS.length - 1} label="Next character" primary>
            {strokes.length ? 'Next ›' : 'Skip ›'}
          </PillButton>
        </div>

        {/* Every character: jump to any */}
        <div className="flex flex-col gap-2">
          <div className="cf-scroll max-sm:-mx-4 max-sm:overflow-x-auto max-sm:px-4">
          <PillSegmented
            className="max-sm:w-max"
            label="Character set"
            value={group.id}
            onPick={(id) => setIndex(GLYPH_CHARS.indexOf(GLYPH_GROUPS.find((g) => g.id === id)!.chars[0]))}
            options={GLYPH_GROUPS.map((g) => ({
              value: g.id,
              label: g.label,
              title: `${g.label}: ${g.chars.filter((c) => glyphs[c]?.strokes.length).length} of ${g.chars.length} drawn`,
            }))}
          />
          </div>
          {/* (Phones: one strip that scrolls sideways.) */}
          <div role="listbox" aria-label="Characters" className="cf-scroll flex flex-wrap gap-1.5 max-sm:-mx-4 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:px-4 max-sm:pb-1">
            {group.chars.map((c) => {
              const done = !!glyphs[c]?.strokes.length
              const on = c === char
              return (
                <button
                  key={c}
                  type="button"
                  role="option"
                  aria-selected={on}
                  title={done ? `${c}: drawn` : c}
                  onClick={() => setIndex(GLYPH_CHARS.indexOf(c))}
                  className={`relative grid size-10 shrink-0 place-items-center rounded-xl text-lg
                    ${done ? 'bg-[var(--color-selected-container)] text-[var(--color-on-selected-container)]' : 'bg-[var(--color-surface-lowest)] text-[var(--color-text-3)]'}
                    ${on ? 'shadow-[inset_0_0_0_2px_var(--color-selected)]' : ''}`}
                >
                  {c}
                  {done && <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-[var(--color-selected)]" />}
                </button>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

function PillButton({
  children,
  onClick,
  disabled,
  label,
  tonal = false,
  primary = false,
}: {
  children: React.ReactNode
  onClick: () => void
  disabled?: boolean
  label: string
  tonal?: boolean
  primary?: boolean
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={`h-10 shrink-0 rounded-full px-4 text-sm font-medium whitespace-nowrap disabled:opacity-38 max-sm:min-w-0 max-sm:px-1
        ${primary ? 'bg-[var(--color-selected)] text-[var(--color-selected-contrast)]' : tonal ? 'bg-[var(--color-selected-container)] text-[var(--color-on-selected-container)]' : 'shadow-[inset_0_0_0_1px_var(--color-outline)]'}`}
    >
      {children}
    </button>
  )
}

const PAD_H = METRICS.padTop - METRICS.padBottom

/** The guide lines, bottom to top labels (font units); the baseline stands out. */
const GUIDES: [string, number, boolean][] = [
  ['Ascender', METRICS.ascender, false],
  ['Cap height', METRICS.capHeight, false],
  ['x-height', METRICS.xHeight, false],
  ['Baseline', METRICS.baseline, true],
  ['Descender', METRICS.descender, false],
]

/**
 * The glyph pad: font units (y up), the font's guide lines and a faint example of the character
 * under the ink. Input (stylus draws, finger taps undo / redo) and sizing: InkPad.
 */
function GlyphPad({
  char,
  strokes,
  ink,
  onStroke,
  onUndo,
  onRedo,
}: {
  char: string
  strokes: GlyphStroke[]
  ink: number
  onStroke: (s: GlyphStroke) => void
  onUndo: () => void
  onRedo: () => void
}) {
  return (
    <InkPad
      width={METRICS.padWidth}
      height={PAD_H}
      top={METRICS.padTop}
      yUp
      strokes={strokes}
      ink={ink}
      onStroke={onStroke}
      onUndo={onUndo}
      onRedo={onRedo}
      label={`Drawing pad for ${char}`}
      className="max-w-[min(100%,calc((100vh-24rem)*0.88))] min-w-[14rem]"
      paint={(g, toPx, k, size, c) => {
        // The example character, faint, sitting on the baseline at about cap height.
        g.save()
        g.globalAlpha = 0.1
        g.fillStyle = c.text
        g.textAlign = 'center'
        g.textBaseline = 'alphabetic'
        g.font = `${(METRICS.capHeight / 0.71) * k}px ui-sans-serif, system-ui, Roboto, sans-serif`
        g.fillText(char, size.w / 2, toPx(0, METRICS.baseline).y)
        g.restore()
        g.font = '10px ui-sans-serif, system-ui, Roboto, sans-serif'
        g.textAlign = 'left'
        g.textBaseline = 'bottom'
        for (const [label, y, strong] of GUIDES) {
          const py = Math.round(toPx(0, y).y) + 0.5
          g.strokeStyle = strong ? c.accent : c.sub
          g.globalAlpha = strong ? 0.7 : 0.3
          g.lineWidth = strong ? 1.5 : 1
          g.setLineDash(strong || label === 'x-height' ? [] : [4, 4])
          g.beginPath()
          g.moveTo(0, py)
          g.lineTo(size.w, py)
          g.stroke()
          g.globalAlpha = 0.75
          g.fillStyle = strong ? c.accent : c.sub
          g.fillText(label, 6, py - 2)
        }
      }}
    />
  )
}
