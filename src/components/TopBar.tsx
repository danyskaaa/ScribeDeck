import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { CANVAS_BACKGROUNDS, useEditor, useEditorValue, type CanvasBackground } from '../canvas'
import { useCanvasExport, type ImageFormat } from '../hooks/useCanvasExport'
import type { Delivery } from '../lib/files'
import { useDismiss } from '../hooks/useDismiss'
import { useThemeToggle } from '../hooks/useThemeToggle'
import { TouchShield } from './TouchShield'
import { Switch } from './Switch'
import { Presence } from './Presence'
import { FontsIcon, openFontManager } from './fonts/FontManager'
import { openCalibration } from './handwriting/CalibrationDialog'
import { StylusSettings } from './StylusSettings'

/**
 * Top bar (top right): theme, fonts, handwriting training, export / import, settings. On phones
 * (under 640 px) these fold into one "more" button (CompactTopBar), so nothing clips.
 */
export function TopBar() {
  return (
    <>
      <WideTopBar />
      <CompactTopBar />
    </>
  )
}

/** Tablets and wider (640 px and up): every control in one row. */
function WideTopBar() {
  const { isDark, toggle } = useThemeToggle()

  return (
    <div
      data-cf-ui
      className="pointer-events-auto hidden shrink-0 items-center gap-1 rounded-[22px] p-1.5 sm:flex
        bg-[var(--color-panel)] text-[var(--color-text-1)] shadow-[var(--shadow-2)]
        select-none"
    >
      {/* The name only fits beside the menu on wider screens. */}
      <span className="hidden pr-1 pl-2.5 text-sm font-semibold tracking-tight lg:inline">ScribeDeck</span>
      <span className="hidden lg:contents">
        <Divider />
      </span>
      <IconButton
        label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        // The new theme spreads out from this button.
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          toggle({ x: r.left + r.width / 2, y: r.top + r.height / 2 })
        }}
      >
        {isDark ? <SunIcon /> : <MoonIcon />}
      </IconButton>
      <IconButton label="Fonts: manage, import, draw your own" onClick={openFontManager}>
        <FontsIcon />
      </IconButton>
      <IconButton label="Train handwriting recognition" onClick={openCalibration}>
        <TrainIcon />
      </IconButton>
      <ExportMenu />
      <CanvasSettingsMenu />
    </div>
  )
}

type MorePage = 'main' | 'export' | 'paper' | 'stylus'

/**
 * Phones (under 640 px): the top right is one tonal "more" button; everything else opens from it
 * in a floating panel (M3 surface container high): the theme (the new one spreading from where
 * it was tapped), fonts, handwriting training, share & export, and settings (paper, snapping,
 * stylus shortcuts) as pages of the panel. A tap outside or on an action closes it.
 */
function CompactTopBar() {
  const { isDark, toggle } = useThemeToggle()
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState<MorePage>('main')
  const close = () => setOpen(false)
  const actions = useExportActions(close)
  const rootRef = useRef<HTMLDivElement>(null)
  useDismiss(rootRef, open, close)
  useEffect(() => {
    if (open) setPage('main')
  }, [open])

  return (
    <div ref={rootRef} data-cf-ui className="pointer-events-auto relative shrink-0 select-none sm:hidden">
      <button
        type="button"
        aria-label="More: theme, fonts, export, settings"
        title="More"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((o) => !o)}
        className={`grid size-12 place-items-center rounded-full shadow-[var(--shadow-2)] transition-colors
          ${open ? 'bg-[var(--color-selected)] text-[var(--color-selected-contrast)]' : 'bg-[var(--color-selected-container)] text-[var(--color-on-selected-container)]'}`}
      >
        {actions.busy ? <Spinner /> : <MoreIcon />}
      </button>
      <TouchShield active={open} onDismiss={close} />
      <Presence open={open}>
        <div
          role="dialog"
          aria-label="More"
          className="absolute right-0 top-full z-50 mt-2 max-h-[calc(100dvh-var(--cf-safe-top)-5.5rem)] w-[min(21rem,calc(100vw-1.5rem))] overflow-y-auto overscroll-contain
            rounded-[28px] bg-[var(--color-surface-high)] p-2 text-[var(--color-text-1)] shadow-[var(--shadow-3)] cf-enter origin-top-right"
        >
          {page === 'main' ? (
            <div className="grid grid-cols-3 gap-1">
              <Tile
                label={isDark ? 'Light theme' : 'Dark theme'}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect()
                  toggle({ x: r.left + r.width / 2, y: r.top + r.height / 2 })
                  close()
                }}
              >
                {isDark ? <SunIcon /> : <MoonIcon />}
              </Tile>
              <Tile
                label="Fonts"
                onClick={() => {
                  close()
                  openFontManager()
                }}
              >
                <FontsIcon />
              </Tile>
              <Tile
                label="Handwriting"
                onClick={() => {
                  close()
                  openCalibration()
                }}
              >
                <TrainIcon />
              </Tile>
              <Tile label="Share & export" onClick={() => setPage('export')} more>
                <ShareIcon />
              </Tile>
              <Tile label="Paper & snap" onClick={() => setPage('paper')} more>
                <PaperIcon />
              </Tile>
              <Tile label="Stylus" onClick={() => setPage('stylus')} more>
                <StylusIcon />
              </Tile>
            </div>
          ) : (
            <>
              <div className="mb-1 flex items-center gap-1">
                <button type="button" aria-label="Back" title="Back" onClick={() => setPage('main')} className="grid size-10 place-items-center rounded-full">
                  <svg {...iconProps} aria-hidden>
                    <path d="M15 5l-7 7 7 7" />
                  </svg>
                </button>
                <span className="text-sm font-medium">{page === 'export' ? 'Share & export' : page === 'paper' ? 'Paper & snap' : 'Stylus shortcuts'}</span>
              </div>
              {page === 'export' ? (
                <ExportItems actions={actions} />
              ) : (
                <div className="px-1.5 pb-1.5">
                  <SettingsContent only={page} />
                </div>
              )}
            </>
          )}
        </div>
      </Presence>
      <StatusToast status={actions.status} />
    </div>
  )
}

/** A tile of the "more" panel: an icon over its name (a ›-page opens with `more`). */
function Tile({ label, onClick, more = false, children }: { label: string; onClick: (e: React.MouseEvent<HTMLButtonElement>) => void; more?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup={more ? 'true' : undefined}
      className="flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-[20px] px-1 py-2.5 text-center text-xs font-medium leading-tight"
    >
      <span className="grid size-10 place-items-center rounded-full bg-[var(--color-surface-lowest)]">{children}</span>
      {label}
    </button>
  )
}

/**
 * Share, export and import (top right). Pictures of the canvas (the selection, else everything)
 * as PNG, SVG or PDF, and the whole canvas as a project file (.conceptflow) to open on another
 * device; each one shared (the share sheet) or saved (choose where). "Import project…" opens a
 * project file as a new canvas.
 */
function ExportMenu() {
  const [open, setOpen] = useState(false)
  const actions = useExportActions(() => setOpen(false))
  const rootRef = useRef<HTMLDivElement>(null)
  useDismiss(rootRef, open, () => setOpen(false))

  return (
    <div ref={rootRef} className="relative">
      <IconButton label="Share, export & import" onClick={() => setOpen((o) => !o)} active={open}>
        {actions.busy ? <Spinner /> : <ShareIcon />}
      </IconButton>

      <TouchShield active={open} onDismiss={() => setOpen(false)} />
      <Presence open={open}>
        <div
          role="menu"
          className="absolute right-0 top-full z-50 mt-2.5 w-[min(18.5rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl p-1.5
            bg-[var(--color-panel)] text-[var(--color-text-1)] shadow-[var(--shadow-3)] cf-enter origin-top-right"
        >
          <ExportItems actions={actions} />
        </div>
      </Presence>
      <StatusToast status={actions.status} />
    </div>
  )
}

type ExportActions = ReturnType<typeof useExportActions>

/** The export, share and import actions, with their outcome (shown briefly) and a busy flag. */
function useExportActions(onStart: () => void) {
  const { exportImage, exportProject, importProject } = useCanvasExport()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<string | null>(null)

  // Auto-clear transient status messages.
  useEffect(() => {
    if (!status) return
    const t = setTimeout(() => setStatus(null), 3500)
    return () => clearTimeout(t)
  }, [status])

  /** Run an action from the menu: the menu closes; the outcome shows briefly. */
  const run = async (fn: () => Promise<string | null>) => {
    onStart()
    setBusy(true)
    try {
      const message = await fn()
      if (message) setStatus(message)
    } catch (err) {
      console.error(err)
      setStatus(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  const image = (format: ImageFormat, how: Delivery) => () =>
    run(async () => {
      const r = await exportImage(format, how)
      return r === false ? 'Canvas is empty' : r && how === 'save' ? `Saved ${format.toUpperCase()}` : null
    })
  const project = (how: Delivery) => () =>
    run(async () => ((await exportProject(how)) && how === 'save' ? 'Project saved' : null))
  const importIt = () =>
    run(async () => {
      const r = await importProject()
      if (!r) return null
      return r.skipped ? `Opened “${r.name}” (${r.skipped} unreadable item${r.skipped > 1 ? 's' : ''} left out)` : `Opened “${r.name}”`
    })
  return { busy, status, image, project, importIt }
}

/** Pictures (PNG, SVG, PDF) and the project file, each shared or saved; and importing a project. */
function ExportItems({ actions: { image, project, importIt } }: { actions: ExportActions }) {
  return (
    <>
      <MenuHeading aside="selection, or everything">Picture</MenuHeading>
      <ExportRow label="PNG image" onShare={image('png', 'share')} onSave={image('png', 'save')} />
      <ExportRow label="SVG vector" onShare={image('svg', 'share')} onSave={image('svg', 'save')} />
      <ExportRow label="PDF document" onShare={image('pdf', 'share')} onSave={image('pdf', 'save')} />
      <div className="mx-1 my-1 h-px bg-[var(--color-divider)]" />
      <MenuHeading aside=".conceptflow">Project</MenuHeading>
      <ExportRow label="Export project" hint="whole canvas, any device" onShare={project('share')} onSave={project('save')} />
      <MenuItem onClick={importIt} hint="opens as a new canvas">Import project…</MenuItem>
    </>
  )
}

/** An action's outcome, briefly, under the button that started it. */
function StatusToast({ status }: { status: string | null }) {
  if (!status) return null
  return (
    <div
      role="status"
      className="absolute right-0 top-full z-50 mt-2 max-w-[min(20rem,calc(100vw-1.5rem))] rounded-md px-2.5 py-1 text-xs
        bg-[var(--color-text-1)] text-[var(--color-panel)] shadow-[var(--shadow-2)]"
    >
      {status}
    </div>
  )
}

function MenuHeading({ aside, children }: { aside?: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2 px-2.5 pt-1.5 pb-1">
      <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--color-text-3)]">{children}</span>
      {aside && <span className="text-[10px] text-[var(--color-text-3)]">{aside}</span>}
    </div>
  )
}

/** An export: its name, then Share (the share sheet) and Save (choose where). */
function ExportRow({ label, hint, onShare, onSave }: { label: string; hint?: string; onShare: () => void; onSave: () => void }) {
  return (
    <div className="flex items-center gap-1 rounded-lg pl-2.5">
      <span className="min-w-0 flex-1 py-1.5 text-sm">
        {label}
        {hint && <span className="block text-[11px] text-[var(--color-text-3)]">{hint}</span>}
      </span>
      <RowButton label={`Share ${label}`} onClick={onShare}>
        <ShareIcon />
      </RowButton>
      <RowButton label={`Save ${label}`} onClick={onSave}>
        <DownloadIcon />
      </RowButton>
    </div>
  )
}

function RowButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="menuitem"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="grid size-9 shrink-0 place-items-center rounded-full transition-colors"
    >
      {children}
    </button>
  )
}

function Spinner() {
  return (
    <svg {...iconProps} className="animate-spin" aria-hidden>
      <path d="M12 3a9 9 0 1 0 9 9" />
    </svg>
  )
}

/** How each paper looks in its tile, and its name. */
const PAPERS: Record<CanvasBackground, { label: string; style: CSSProperties }> = {
  plain: { label: 'Plain', style: {} },
  dots: { label: 'Dots', style: { backgroundImage: 'radial-gradient(circle, var(--cf-grid) 1px, transparent 1.3px)', backgroundSize: '10px 10px', backgroundPosition: '5px 5px' } },
  papyrus: {
    label: 'Papyrus',
    style: {
      backgroundColor: 'var(--cf-papyrus)',
      backgroundImage:
        'repeating-linear-gradient(0deg, rgb(120 85 30 / 0.12) 0 1px, transparent 1px 4px), repeating-linear-gradient(90deg, rgb(120 85 30 / 0.07) 0 1px, transparent 1px 7px)',
    },
  },
  grid: {
    label: 'Grid',
    style: {
      // 5 × 5 small squares in each big one, as on the canvas.
      backgroundImage:
        'linear-gradient(to right, var(--cf-grid-major) 1px, transparent 1px), linear-gradient(to bottom, var(--cf-grid-major) 1px, transparent 1px), linear-gradient(to right, var(--cf-grid-line) 1px, transparent 1px), linear-gradient(to bottom, var(--cf-grid-line) 1px, transparent 1px)',
      backgroundSize: '25px 25px, 25px 25px, 5px 5px, 5px 5px',
      backgroundPosition: '2px 2px',
    },
  },
  lined: { label: 'Lined', style: { backgroundImage: 'linear-gradient(to bottom, var(--cf-rule) 1px, transparent 1px)', backgroundSize: '100% 10px', backgroundPosition: '0 6px' } },
}

/** Settings (top right): the paper and snapping to it (saved with the canvas), and the stylus shortcuts (this device). */
function CanvasSettingsMenu() {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  useDismiss(rootRef, open, () => setOpen(false))

  return (
    <div ref={rootRef} className="relative">
      <IconButton label="Settings: paper, stylus shortcuts" onClick={() => setOpen((o) => !o)} active={open}>
        <PaperIcon />
      </IconButton>
      <TouchShield active={open} onDismiss={() => setOpen(false)} />
      <Presence open={open}>
        <div
          role="dialog"
          aria-label="Settings"
          className="absolute right-0 top-full z-50 mt-2.5 max-h-[calc(100dvh-5rem)] w-[min(20rem,calc(100vw-1.5rem))] overflow-y-auto rounded-2xl p-3
            bg-[var(--color-panel)] text-[var(--color-text-1)] shadow-[var(--shadow-3)] cf-enter origin-top-right"
        >
          <SettingsContent />
        </div>
      </Presence>
    </div>
  )
}

/** The paper and snapping to it (saved with the canvas), and the stylus shortcuts (this device). */
function SettingsContent({ only }: { only?: 'paper' | 'stylus' }) {
  const editor = useEditor()
  const background = useEditorValue((e) => e.background)
  const snap = useEditorValue((e) => e.gridSnap)
  const snaps = background === 'grid' || background === 'lined'
  if (only === 'stylus') return <StylusSettings />
  return (
    <>
      <div className="mb-2 text-[11px] font-medium uppercase tracking-wide text-[var(--color-text-3)]">Background</div>
      <div role="radiogroup" aria-label="Background" className="grid grid-cols-5 gap-1.5">
        {CANVAS_BACKGROUNDS.map((bg) => {
          const on = bg === background
          return (
            <button
              key={bg}
              type="button"
              role="radio"
              aria-checked={on}
              title={PAPERS[bg].label}
              onClick={() => editor.setBackground(bg)}
              className="flex flex-col items-center gap-1 rounded-lg p-0.5 text-[10px]"
            >
              <span
                aria-hidden
                style={PAPERS[bg].style}
                className={`block aspect-[3/4] w-full rounded-md bg-[var(--cf-canvas-bg)] transition-shadow
                  ${on ? 'shadow-[0_0_0_2px_var(--color-selected)]' : 'shadow-[inset_0_0_0_1px_var(--color-divider)] hover:shadow-[inset_0_0_0_1px_var(--color-text-3)]'}`}
              />
              <span className={on ? 'font-semibold' : 'text-[var(--color-text-3)]'}>{PAPERS[bg].label}</span>
            </button>
          )
        })}
      </div>
      {snaps && (
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--color-divider)] pt-3 text-xs">
          <span className="flex flex-col">
            <span className="font-medium">Snap to {background === 'grid' ? 'grid' : 'lines'}</span>
            <span className="text-[11px] text-[var(--color-text-3)]">
              {background === 'grid' ? 'Moved and resized objects line up with the squares' : 'Moved and resized objects sit on the rows'}
            </span>
          </span>
          <Switch checked={snap} label="Snap to grid" onChange={(v) => editor.setGridSnap(v)} />
        </div>
      )}
      {only !== 'paper' && (
        <>
{/* Kept on this device, not with the canvas. */}
      <div className="mt-3 border-t border-[var(--color-divider)] pt-3">
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--color-text-3)]">Stylus shortcuts</span>
          <span className="text-[10px] text-[var(--color-text-3)]">this device</span>
        </div>
        <StylusSettings />
      </div>
        </>
      )}
    </>
  )
}

/* ---------- small presentational pieces ---------- */

function Divider() {
  return <div className="mx-0.5 h-5 w-px bg-[var(--color-divider)]" />
}

function IconButton({
  label,
  onClick,
  active = false,
  children,
}: {
  label: string
  onClick: (e: React.MouseEvent<HTMLButtonElement>) => void
  active?: boolean
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={`grid size-9 shrink-0 place-items-center rounded-full transition-colors
        ${active ? 'bg-[var(--color-selected-container)] text-[var(--color-on-selected-container)]' : ''}`}
    >
      {children}
    </button>
  )
}

function MenuItem({
  onClick,
  hint,
  children,
}: {
  onClick: () => void
  hint?: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="flex w-full items-center justify-between gap-4 rounded-lg px-2.5 py-2 text-left text-sm transition-colors
       "
    >
      <span>{children}</span>
      {hint && <span className="text-xs text-[var(--color-text-3)]">{hint}</span>}
    </button>
  )
}

const iconProps = {
  width: 18,
  height: 18,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const

function SunIcon() {
  return (
    <svg {...iconProps} aria-hidden>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </svg>
  )
}

function MoonIcon() {
  return (
    <svg {...iconProps} aria-hidden>
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>
  )
}

/** A sheet of squared paper. */
function PaperIcon() {
  return (
    <svg {...iconProps} aria-hidden>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M4 9h16M4 15h16M10 3v18" strokeWidth={1.4} />
    </svg>
  )
}

function ShareIcon() {
  return (
    <svg {...iconProps} aria-hidden>
      <path d="M12 3v12" />
      <path d="M8 7l4-4 4 4" />
      <path d="M5 12v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6" />
    </svg>
  )
}

function DownloadIcon() {
  return (
    <svg {...iconProps} aria-hidden>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="M7 10l5 5 5-5" />
      <path d="M12 15V3" />
    </svg>
  )
}

/** Handwriting calibration: a pen over a written line, with a spark (learning). */
function TrainIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 17c1.5-2 2.5-2 3.2 0s1.7 2 3-0.5 2.3-2.5 3.3 0" />
      <path d="M3 21h11" />
      <path d="M13.5 13.5l6.2-6.2a1.6 1.6 0 012.3 2.3l-6.2 6.2-3 .7z" />
      <path d="M6 3v3M4.5 4.5h3" />
    </svg>
  )
}

function MoreIcon() {
  return (
    <svg {...iconProps} aria-hidden>
      <circle cx="5.5" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="18.5" cy="12" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  )
}

function StylusIcon() {
  return (
    <svg {...iconProps} aria-hidden>
      <path d="M4 20l1.2-4.4L16 4.8a2.1 2.1 0 013 3L8.4 18.6zM14 7l3 3M18 14h3M19.5 12.5v3" />
    </svg>
  )
}
