import type { Camera, DocMeta, DocSnapshot, Shape } from '../canvas'

/*
 * ScribeDeck project files (.conceptflow: the extension is kept so existing files still open): one canvas, complete and lossless, to carry it to
 * another device and keep working on it there. Plain JSON:
 *
 *   {
 *     "format": "conceptflow-project", "formatVersion": 1,
 *     "app": "ScribeDeck", "name": "Trip plan", "exportedAt": "2026-11-11T17:00:00.000Z",
 *     "document": {
 *       "version": 2,
 *       "shapes": [...],   every object with all its fields, bottom to top (layer order):
 *                          strokes (and pen pressure), shapes (corner radii, line and fill
 *                          colours and opacities), lines, text, stickers (paper and pin
 *                          colours), text boxes, checklists (states, item areas), groups,
 *                          erased areas, pictures and videos (embedded as data URLs)
 *       "meta": {...},     custom colours, frames (scenes), paper style
 *       "camera": {...}    the view: pan, zoom and rotation
 *     }
 *   }
 *
 * Nothing in it depends on the device it came from. Importing it makes a new canvas.
 * Older exports (the app's earlier JSON, or a bare document) open too.
 */

export const PROJECT_FORMAT = 'conceptflow-project'
export const PROJECT_VERSION = 1
export const PROJECT_EXT = 'conceptflow'
export const PROJECT_MIME = 'application/vnd.conceptflow+json'

export interface ProjectFile {
  format: typeof PROJECT_FORMAT
  formatVersion: number
  app: 'ScribeDeck'
  name: string
  exportedAt: string
  document: DocSnapshot
}

/** A canvas as a project file's text. */
export function serializeProject(name: string, doc: DocSnapshot, now = new Date()): string {
  const file: ProjectFile = {
    format: PROJECT_FORMAT,
    formatVersion: PROJECT_VERSION,
    app: 'ScribeDeck',
    name: name.trim() || 'Canvas',
    exportedAt: now.toISOString(),
    document: { version: 2, shapes: doc.shapes, meta: doc.meta ?? {}, ...(doc.camera ? { camera: doc.camera } : {}) },
  }
  return JSON.stringify(file)
}

const SHAPE_TYPES = new Set(['draw', 'highlight', 'fill', 'geo', 'line', 'arrow', 'text', 'note', 'image', 'video', 'embed', 'bookmark'])
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/**
 * A project file's canvas, checked: what can't be drawn is dropped (with a count), duplicate
 * ids get fresh ones, a broken view falls back to fitting the content. `fallbackName` names it
 * when the file doesn't (older exports: the file name).
 * Throws a readable error when it isn't a ScribeDeck file at all.
 */
export function parseProject(text: string, fallbackName = 'Imported canvas'): { name: string; doc: DocSnapshot; skipped: number } {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('This file isn’t a ScribeDeck project (it couldn’t be read).')
  }
  if (!isObj(data)) throw new Error('This file isn’t a ScribeDeck project.')
  let name = fallbackName
  let doc: Record<string, unknown>
  if (data.format === PROJECT_FORMAT) {
    if (finite(data.formatVersion) && data.formatVersion > PROJECT_VERSION) {
      throw new Error('This project was made by a newer version of ScribeDeck. Update the app to open it.')
    }
    if (!isObj(data.document)) throw new Error('This project file is damaged (no canvas in it).')
    doc = data.document
    if (typeof data.name === 'string' && data.name.trim()) name = data.name.trim().slice(0, 80)
  } else if (data.version === 2 && Array.isArray(data.shapes)) {
    // An earlier JSON export ({ app: 'conceptflow', ...document }) or a bare document.
    doc = data
  } else {
    throw new Error('This file isn’t a ScribeDeck project.')
  }
  if (!Array.isArray(doc.shapes)) throw new Error('This project file is damaged (no objects list).')

  const seen = new Set<string>()
  const shapes: Shape[] = []
  let skipped = 0
  for (const raw of doc.shapes) {
    if (!isObj(raw) || typeof raw.type !== 'string' || !SHAPE_TYPES.has(raw.type) || !finite(raw.x) || !finite(raw.y) || !isObj(raw.style)) {
      skipped++
      continue
    }
    let id = typeof raw.id === 'string' && raw.id ? raw.id : ''
    if (!id || seen.has(id)) id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    seen.add(id)
    shapes.push({ ...raw, id } as unknown as Shape)
  }
  const meta = (isObj(doc.meta) ? doc.meta : {}) as DocMeta
  const c = doc.camera
  const camera: Camera | undefined =
    isObj(c) && finite(c.x) && finite(c.y) && finite(c.z) && c.z > 0 ? { x: c.x, y: c.y, z: c.z, ...(finite(c.r) && c.r ? { r: c.r } : {}) } : undefined
  return { name, doc: { version: 2, shapes, meta, ...(camera ? { camera } : {}) }, skipped }
}

/** A file name for a canvas: its name, made safe for any file system. */
export function projectFileName(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Canvas'
  return `${safe}.${PROJECT_EXT}`
}
