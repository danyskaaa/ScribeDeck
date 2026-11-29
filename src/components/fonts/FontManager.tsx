import { useEffect, useState, useSyncExternalStore } from 'react'
import { fontFamilyFor, useEditor, useEditorValue } from '../../canvas'
import { deleteFont, exportFont, importFontFile, setFontEnabled, useFontEntries, type FontEntry } from '../../lib/fonts'
import { Presence } from '../Presence'
import { Switch } from '../Switch'
import { HandwritingWizard } from './HandwritingWizard'

/*
 * The Font manager (the top bar's "Aa" button): every font on this device, with a preview;
 * show or hide each in the font pickers, make one the font for new text (and handwriting
 * conversion), export or delete added ones, import font files, and create (or redraw) a
 * handwriting font in the drawing wizard.
 */

type View = { kind: 'closed' } | { kind: 'manager' } | { kind: 'wizard'; editId: string | null }
let view: View = { kind: 'closed' }
const listeners = new Set<() => void>()
const setView = (v: View) => {
  view = v
  for (const l of listeners) l()
}
const useView = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => view,
  )

export const openFontManager = () => setView({ kind: 'manager' })

const PREVIEW = 'Аа Бб Яя · Aa Bb · 123'

export function FontManager() {
  const v = useView()
  const open = v.kind === 'manager'
  useEffect(() => {
    if (v.kind === 'closed') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && v.kind === 'manager') setView({ kind: 'closed' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [v.kind])
  return (
    <>
      <Presence open={open}>
        <div data-cf-ui className="fixed inset-0 z-[60] grid place-items-center overflow-hidden bg-[var(--color-scrim)] p-3 cf-enter max-sm:p-0" onPointerDown={(e) => e.target === e.currentTarget && setView({ kind: 'closed' })}>
          <ManagerDialog />
        </div>
      </Presence>
      {v.kind === 'wizard' && <HandwritingWizard editId={v.editId} onClose={() => setView({ kind: 'manager' })} />}
    </>
  )
}

function ManagerDialog() {
  const fonts = useFontEntries()
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const added = fonts.filter((f) => f.kind !== 'builtin')
  const builtin = fonts.filter((f) => f.kind === 'builtin')

  const importIt = async () => {
    setBusy(true)
    setStatus(null)
    try {
      const name = await importFontFile()
      if (name) setStatus({ text: `“${name}” installed: it’s in the font pickers now.` })
    } catch (e) {
      setStatus({ text: e instanceof Error ? e.message : String(e), error: true })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      role="dialog"
      aria-label="Fonts"
      className="cf-scroll cf-sheet flex max-h-[calc(100dvh-1.5rem)] w-[min(34rem,100%)] flex-col gap-4 overflow-x-hidden overflow-y-auto rounded-[28px] bg-[var(--color-surface-high)] p-5 text-[var(--color-text-1)] shadow-[var(--shadow-3)]"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[22px] font-normal leading-7">Fonts</h2>
        <CloseButton onClick={() => setView({ kind: 'closed' })} />
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setView({ kind: 'wizard', editId: null })}
          className="flex h-10 items-center gap-2 rounded-full bg-[var(--color-selected)] px-5 text-sm font-medium text-[var(--color-selected-contrast)]"
        >
          <PenIcon /> Create handwriting font
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void importIt()}
          className="flex h-10 items-center gap-2 rounded-full bg-[var(--color-selected-container)] px-5 text-sm font-medium text-[var(--color-on-selected-container)] disabled:opacity-40"
        >
          <ImportIcon /> Import font file
        </button>
      </div>
      <p className="-mt-2 text-xs text-[var(--color-text-3)]">.ttf, .otf, .woff or .woff2 from this device.</p>
      {status && (
        <p role="status" className={`rounded-xl px-3 py-2 text-sm ${status.error ? 'bg-[var(--color-warn)]/12 text-[var(--color-warn)]' : 'bg-[var(--color-surface-low)]'}`}>
          {status.text}
        </p>
      )}

      <FontList title="Your fonts" fonts={added} empty="Fonts you import or draw appear here." onStatus={setStatus} />
      <FontList title="Built-in" fonts={builtin} onStatus={setStatus} />
    </div>
  )
}

function FontList({ title, fonts, empty, onStatus }: { title: string; fonts: FontEntry[]; empty?: string; onStatus: (s: { text: string; error?: boolean }) => void }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="px-1 text-sm font-medium text-[var(--color-selected)]">{title}</h3>
      {fonts.length ? (
        <ul className="flex flex-col overflow-hidden rounded-2xl bg-[var(--color-surface-lowest)] shadow-[0_0_0_1px_var(--color-divider)]">
          {fonts.map((f, i) => (
            <FontRow key={f.id} font={f} divider={i > 0} onStatus={onStatus} />
          ))}
        </ul>
      ) : (
        <p className="px-1 py-2 text-sm text-[var(--color-text-3)]">{empty}</p>
      )}
    </section>
  )
}

function FontRow({ font, divider, onStatus }: { font: FontEntry; divider: boolean; onStatus: (s: { text: string; error?: boolean }) => void }) {
  const editor = useEditor()
  const current = useEditorValue((e) => e.font) === font.id
  const [confirm, setConfirm] = useState(false)
  const sub =
    font.kind === 'handwriting' ? `Handwriting · ${font.glyphCount ?? 0} characters` : font.kind === 'imported' ? 'Imported' : 'Built-in'
  return (
    <li className={`flex flex-col gap-2 px-4 py-3 ${divider ? 'border-t border-[var(--color-divider)]' : ''}`}>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="truncate text-2xl leading-9" style={{ fontFamily: fontFamilyFor(font.id) }}>
            {PREVIEW}
          </div>
          <div className="truncate text-sm">
            {font.label}
            <span className="text-[var(--color-text-3)]"> · {sub}</span>
            {current && <span className="ml-1 rounded-full bg-[var(--color-selected-container)] px-2 py-0.5 text-[11px] font-medium text-[var(--color-on-selected-container)]">Default</span>}
          </div>
        </div>
        <Switch checked={font.enabled} label={`Show ${font.label} in the font pickers`} onChange={(on) => setFontEnabled(font.id, on)} />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {!current && (
          <Chip onClick={() => editor.setFont(font.id)} title="The font for new text, stickers and handwriting conversion">
            Use for new text
          </Chip>
        )}
        {font.kind === 'handwriting' && <Chip onClick={() => setView({ kind: 'wizard', editId: font.id })}>Edit letters</Chip>}
        {font.kind !== 'builtin' && (
          <Chip
            onClick={() =>
              void exportFont(font.id).then(
                (ok) => ok && onStatus({ text: `“${font.label}” saved.` }),
                (e) => onStatus({ text: `Couldn’t save it: ${e instanceof Error ? e.message : e}`, error: true }),
              )
            }
          >
            Export {font.kind === 'handwriting' ? '.otf' : 'file'}
          </Chip>
        )}
        {font.kind !== 'builtin' &&
          (confirm ? (
            <>
              <Chip danger onClick={() => void deleteFont(font.id).then(() => onStatus({ text: `“${font.label}” deleted.` }))}>
                Delete for good
              </Chip>
              <Chip onClick={() => setConfirm(false)}>Keep</Chip>
            </>
          ) : (
            <Chip onClick={() => setConfirm(true)}>Delete</Chip>
          ))}
      </div>
    </li>
  )
}

function Chip({ children, onClick, danger = false, title }: { children: React.ReactNode; onClick: () => void; danger?: boolean; title?: string }) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={`h-8 rounded-lg px-3 text-[13px] font-medium shadow-[inset_0_0_0_1px_var(--color-outline)]
        ${danger ? 'bg-[var(--color-warn)] text-[var(--color-on-warn)] shadow-none' : 'text-[var(--color-text-1)]'}`}
    >
      {children}
    </button>
  )
}

export function CloseButton({ onClick, label = 'Close' }: { onClick: () => void; label?: string }) {
  return (
    <button type="button" title={label} aria-label={label} onClick={onClick} className="grid size-10 shrink-0 place-items-center rounded-full">
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
        <path d="M6 6l12 12M18 6L6 18" />
      </svg>
    </button>
  )
}

const PenIcon = () => (
  <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M4 20l1.2-4.4L16 4.8a2.1 2.1 0 013 3L8.4 18.6zM14 7l3 3" />
  </svg>
)
const ImportIcon = () => (
  <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19h14" />
  </svg>
)

/** The top bar's font button icon: "Aa". */
export const FontsIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M3 19L8.5 5l5.5 14M5.2 14h6.6" />
    <circle cx="18" cy="15.5" r="3" />
    <path d="M21 12.5V19" />
  </svg>
)
