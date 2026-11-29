import { useSyncExternalStore } from 'react'
import { FONTS, registerExtraFont, unregisterExtraFont } from '../canvas'
import { buildFont, strokesToContours, type CompiledGlyph } from './fontBuild'
import { deliverFile } from './files'
import type { GlyphStroke } from './glyphSet'
import { idb, STORES } from './idb'

/*
 * The fonts on this device, for the Font manager and every font picker:
 *  - built-in: the bundled handwritten fonts (always installed; they can be hidden from the
 *    pickers);
 *  - imported: font files (.ttf, .otf, .woff, .woff2) added from the device;
 *  - handwriting: fonts drawn in the app (their strokes are kept, so letters can be redrawn).
 * Added fonts are kept in IndexedDB and registered with the page (FontFace), so they work
 * offline and right away in text, stickers and handwriting conversion. Text in a font that's
 * hidden still shows in it; text in a deleted one falls back to the system sans-serif.
 */

export type FontKind = 'builtin' | 'imported' | 'handwriting'

/** A drawn character: its strokes (to redraw it), and its outlines once compiled. */
export interface HandGlyph {
  strokes: GlyphStroke[]
  contours?: [number, number][][]
}

interface FontRecord {
  id: string
  name: string
  kind: 'imported' | 'handwriting'
  data: ArrayBuffer
  /** The original file's name (imported). */
  file?: string
  /** Handwriting: every drawn character's strokes and outlines. */
  glyphs?: Record<string, HandGlyph>
  created: number
  updated: number
}

export interface FontEntry {
  id: string
  label: string
  kind: FontKind
  enabled: boolean
  /** How many characters a handwriting font has. */
  glyphCount?: number
}

const HIDDEN_KEY = 'conceptflow:fonts-hidden'
const cssName = (id: string) => `CF ${id}`

let records: FontRecord[] = []
let hidden = new Set<string>(loadHidden())
const faces = new Map<string, FontFace>()
let entries: FontEntry[] = []
const listeners = new Set<() => void>()
const changeHooks = new Set<() => void>()

function loadHidden(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function rebuild() {
  entries = [
    ...records
      .slice()
      .sort((a, b) => b.updated - a.updated)
      .map((r) => ({
        id: r.id,
        label: r.name,
        kind: r.kind,
        enabled: !hidden.has(r.id),
        ...(r.glyphs ? { glyphCount: Object.values(r.glyphs).filter((g) => g.strokes.length).length } : {}),
      })),
    ...FONTS.map((f) => ({ id: f.id, label: f.label, kind: 'builtin' as const, enabled: !hidden.has(f.id) })),
  ]
  for (const l of listeners) l()
}

/** Told when fonts are added, replaced or removed (the canvas re-measures its text). */
export function onFontsChanged(fn: () => void): () => void {
  changeHooks.add(fn)
  return () => changeHooks.delete(fn)
}
const fontsChanged = () => {
  for (const fn of changeHooks) fn()
}

/** Register a font's bytes with the page (replacing the face it had). Throws if they aren't a font. */
async function register(r: FontRecord) {
  const face = new FontFace(cssName(r.id), r.data)
  await face.load()
  const old = faces.get(r.id)
  if (old) document.fonts.delete(old)
  document.fonts.add(face)
  faces.set(r.id, face)
  registerExtraFont(r.id, r.name, cssName(r.id))
}

/** Load the fonts kept on this device (at start-up). */
export async function initFonts() {
  try {
    records = await idb.getAll<FontRecord>(STORES.fonts)
  } catch {
    records = []
  }
  await Promise.all(records.map((r) => register(r).catch(() => {})))
  rebuild()
  fontsChanged()
}

/** Every font, added ones first (newest first), then the built-in ones. */
export function useFontEntries(): FontEntry[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => entries,
  )
}

/** Show a font in the pickers or not. */
export function setFontEnabled(id: string, on: boolean) {
  if (on) hidden.delete(id)
  else hidden.add(id)
  hidden = new Set(hidden)
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden]))
  } catch {
    /* no storage */
  }
  rebuild()
}

const newId = () => `font-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`

/** A clean name from a file name ("my_font-Regular.ttf" → "my font Regular"). */
export const fontNameFromFile = (file: string) =>
  file
    .replace(/\.(ttf|otf|woff2?|ttc)$/i, '')
    .replace(/[_]+/g, ' ')
    .trim() || 'Imported font'

/** Font files that can be imported. */
export const FONT_FILE_ACCEPT = '.ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2'

/** Ask for a font file and install it. Resolves to its name, or null when none was chosen. Throws if it isn't a font. */
export async function importFontFile(): Promise<string | null> {
  const file = await pickFile(FONT_FILE_ACCEPT)
  if (!file) return null
  if (!/\.(ttf|otf|woff2?)$/i.test(file.name)) throw new Error('That isn’t a font file (.ttf, .otf, .woff or .woff2).')
  const data = await file.arrayBuffer()
  const now = Date.now()
  const r: FontRecord = { id: newId(), name: fontNameFromFile(file.name), kind: 'imported', data, file: file.name, created: now, updated: now }
  try {
    await register(r)
  } catch {
    throw new Error('That file couldn’t be read as a font.')
  }
  await idb.put(STORES.fonts, r)
  records = [...records, r]
  rebuild()
  fontsChanged()
  return r.name
}

/** Remove an added font from this device. */
export async function deleteFont(id: string) {
  const face = faces.get(id)
  if (face) document.fonts.delete(face)
  faces.delete(id)
  unregisterExtraFont(id)
  await idb.delete(STORES.fonts, id)
  records = records.filter((r) => r.id !== id)
  rebuild()
  fontsChanged()
}

/** A handwriting font's name and drawn characters (to edit it), or null. */
export function handwritingFont(id: string): { name: string; glyphs: Record<string, HandGlyph> } | null {
  const r = records.find((x) => x.id === id && x.kind === 'handwriting')
  return r ? { name: r.name, glyphs: r.glyphs ?? {} } : null
}

/**
 * Compile and save a handwriting font (a new one when `id` is null). Characters without their
 * outlines yet (new or redrawn) are traced now; `progress` gets the share done (0–1). Resolves
 * to the font's id.
 */
export async function saveHandwritingFont(
  id: string | null,
  name: string,
  glyphs: Record<string, HandGlyph>,
  progress?: (done: number) => void,
): Promise<string> {
  const chars = Object.keys(glyphs).filter((c) => glyphs[c].strokes.length)
  const ready: Record<string, HandGlyph> = {}
  const compiled: CompiledGlyph[] = []
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]
    const g = glyphs[c]
    // Traced safely (strokesToContours never throws); one that somehow still fails is left
    // out of the font rather than stopping it.
    let contours = g.contours
    if (!contours) {
      try {
        contours = strokesToContours(g.strokes)
      } catch {
        contours = []
      }
    }
    ready[c] = { strokes: g.strokes, contours }
    compiled.push({ char: c, contours })
    if (i % 8 === 7) {
      progress?.((i + 1) / chars.length)
      // Let the page draw (the progress) between batches.
      await new Promise((r) => setTimeout(r, 0))
    }
  }
  progress?.(1)
  const label = name.trim() || 'My handwriting'
  const skipped: string[] = []
  const data = buildFont(label, compiled, skipped)
  lastSkipped = skipped
  const now = Date.now()
  const prev = id ? records.find((r) => r.id === id) : undefined
  const r: FontRecord = { id: prev?.id ?? newId(), name: label, kind: 'handwriting', data, glyphs: ready, created: prev?.created ?? now, updated: now }
  await register(r)
  await idb.put(STORES.fonts, r)
  records = [...records.filter((x) => x.id !== r.id), r]
  rebuild()
  fontsChanged()
  return r.id
}

/** Characters left out of the last handwriting font saved (they couldn't be traced). */
let lastSkipped: string[] = []
export const skippedInLastSave = () => lastSkipped

/** Save an added font's file (a handwriting font as .otf). */
export async function exportFont(id: string): Promise<boolean> {
  const r = records.find((x) => x.id === id)
  if (!r) return false
  const ext = r.kind === 'imported' && r.file ? (/\.([a-z0-9]+)$/i.exec(r.file)?.[1] ?? 'otf') : 'otf'
  const mime = ext === 'woff2' ? 'font/woff2' : ext === 'woff' ? 'font/woff' : ext === 'ttf' ? 'font/ttf' : 'font/otf'
  const safe = r.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'font'
  return deliverFile(new Blob([r.data], { type: mime }), `${safe}.${ext}`, 'save')
}

/** The system file picker (in the app too: the WebView hands file inputs to Android's picker). */
function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.onchange = () => resolve(input.files?.[0] ?? null)
    input.oncancel = () => resolve(null)
    input.click()
  })
}

rebuild()
