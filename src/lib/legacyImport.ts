import {
  createId,
  fontSizeFor,
  GEO_KINDS,
  NOTE_COLORS,
  type DocSnapshot,
  type FillStyle,
  type GeoKind,
  type NoteColor,
  type Shape,
  type ShapeStyle,
  type SizeId,
} from '../canvas'
import { matchEmbed } from '../canvas/media'

/*
 * One-time import of canvases saved by the previous, tldraw-based version of the app (then called ConceptFlow).
 * It reads tldraw's IndexedDB database directly (no tldraw code needed) and converts what it
 * can: strokes, highlights, geo shapes (labels become text), arrows, lines, text, notes,
 * images, videos, embeds and bookmarks. Rotation and arrow bindings are not carried over.
 * The old database is left untouched.
 */

const LEGACY_DB = 'TLDRAW_DOCUMENT_v2conceptflow-canvas-v1'
const DONE_KEY = 'conceptflow:legacy-imported'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Rec = Record<string, any>

export interface LegacyCanvas {
  name: string
  snapshot: DocSnapshot
}

export async function importLegacyCanvases(): Promise<LegacyCanvas[]> {
  try {
    if (localStorage.getItem(DONE_KEY)) return []
    localStorage.setItem(DONE_KEY, '1')
  } catch {
    return []
  }
  try {
    if (!(await legacyDbExists())) return []
    const db = await openExisting(LEGACY_DB)
    if (!db || !db.objectStoreNames.contains('records')) return []
    const records = await getAll<Rec>(db, 'records')
    const assetBlobs = db.objectStoreNames.contains('assets') ? await getAllWithKeys(db, 'assets') : new Map()
    db.close()
    return await convert(records, assetBlobs)
  } catch (err) {
    console.warn('ScribeDeck: could not import canvases from the previous version', err)
    return []
  }
}

async function legacyDbExists() {
  if (!('databases' in indexedDB)) return true // can't tell; openExisting handles "missing"
  const dbs = await indexedDB.databases()
  return dbs.some((d) => d.name === LEGACY_DB)
}

/** Open a database without creating it if it doesn't exist. */
function openExisting(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let created = false
    const req = indexedDB.open(name)
    req.onupgradeneeded = () => {
      created = true
      req.transaction?.abort()
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => {
      if (created) indexedDB.deleteDatabase(name)
      resolve(null)
    }
  })
}

const getAll = <T>(db: IDBDatabase, store: string) =>
  new Promise<T[]>((resolve, reject) => {
    const req = db.transaction(store).objectStore(store).getAll()
    req.onsuccess = () => resolve(req.result as T[])
    req.onerror = () => reject(req.error)
  })

const getAllWithKeys = (db: IDBDatabase, store: string) =>
  new Promise<Map<string, unknown>>((resolve, reject) => {
    const out = new Map<string, unknown>()
    const req = db.transaction(store).objectStore(store).openCursor()
    req.onsuccess = () => {
      const c = req.result
      if (!c) return resolve(out)
      out.set(String(c.key), c.value)
      c.continue()
    }
    req.onerror = () => reject(req.error)
  })

const blobToDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result as string)
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })

/** Plain text from tldraw's rich text (TipTap JSON). */
function richToPlain(node: Rec | undefined): string {
  if (!node) return ''
  if (node.type === 'text') return node.text ?? ''
  const children: Rec[] = node.content ?? []
  const sep = node.type === 'doc' || node.type === 'bulletList' || node.type === 'orderedList' ? '\n' : ''
  const inner = children.map(richToPlain).join(sep)
  return node.type === 'listItem' ? `• ${inner}` : inner
}

const SIZES = new Set(['s', 'm', 'l', 'xl'])
const DASHES = new Set(['draw', 'solid', 'dashed', 'dotted'])

function styleOf(r: Rec): ShapeStyle {
  const p = r.props ?? {}
  const fill: FillStyle = p.fill === 'none' || p.fill === 'semi' || p.fill === 'pattern' ? p.fill : p.fill ? 'solid' : 'none'
  return {
    color: typeof p.color === 'string' ? p.color : 'black',
    size: (SIZES.has(p.size) ? p.size : 'm') as SizeId,
    dash: DASHES.has(p.dash) ? p.dash : 'draw',
    fill,
    opacity: typeof r.opacity === 'number' ? r.opacity : 1,
  }
}

async function convert(records: Rec[], assetBlobs: Map<string, unknown>): Promise<LegacyCanvas[]> {
  const byId = new Map(records.map((r) => [r.id as string, r]))
  const pages = records.filter((r) => r.typeName === 'page').sort((a, b) => (a.index < b.index ? -1 : 1))
  const shapes = records.filter((r) => r.typeName === 'shape').sort((a, b) => (a.index < b.index ? -1 : 1))

  const assetSrc = async (assetId: string | null): Promise<string | null> => {
    if (!assetId) return null
    const asset = byId.get(assetId)
    const src: string | undefined = asset?.props?.src
    if (src && /^(data:|https?:)/.test(src)) return src
    const blob = assetBlobs.get(assetId) ?? (src ? assetBlobs.get(src) : undefined)
    return blob instanceof Blob ? blobToDataUrl(blob) : null
  }

  const out: LegacyCanvas[] = []
  for (const page of pages) {
    const result: Shape[] = []
    const visit = async (parentId: string, ox: number, oy: number) => {
      for (const r of shapes.filter((s) => s.parentId === parentId)) {
        const x = ox + (r.x ?? 0)
        const y = oy + (r.y ?? 0)
        if (r.type === 'group' || r.type === 'frame') {
          await visit(r.id, x, y)
          continue
        }
        result.push(...(await convertShape(r, x, y, assetSrc)))
      }
    }
    await visit(page.id, 0, 0)
    if (result.length || pages.length === 1) out.push({ name: page.name || 'Canvas', snapshot: { version: 2, shapes: result } })
  }
  return out
}

async function convertShape(r: Rec, x: number, y: number, assetSrc: (id: string | null) => Promise<string | null>): Promise<Shape[]> {
  const p = r.props ?? {}
  const style = styleOf(r)
  const scale = typeof p.scale === 'number' ? p.scale : 1
  const text = (t: string, tx: number, ty: number, w: number): Shape => ({
    id: createId(), type: 'text', x: tx, y: ty, w: Math.max(40, w), text: t, fontSize: fontSizeFor(style.size) * scale, style,
  })

  switch (r.type) {
    case 'draw':
    case 'highlight': {
      const points: number[] = []
      for (const seg of p.segments ?? []) for (const pt of Array.isArray(seg.points) ? seg.points : []) points.push(pt.x * scale, pt.y * scale)
      if (points.length < 2) return []
      return [{ id: createId(), type: r.type, x, y, points, style }]
    }
    case 'geo': {
      const geo: GeoKind = (GEO_KINDS as readonly string[]).includes(p.geo) ? p.geo : 'rectangle'
      const w = p.w * scale
      const h = (p.h + (p.growY ?? 0)) * scale
      const out: Shape[] = [{ id: createId(), type: 'geo', geo, x, y, w, h, style }]
      const label = richToPlain(p.richText) || p.text || ''
      if (label.trim()) out.push(text(label, x + 12, y + h / 2 - fontSizeFor(style.size) * scale * 0.65, w - 24))
      return out
    }
    case 'arrow': {
      const s = p.start ?? { x: 0, y: 0 }
      const e = p.end ?? { x: 0, y: 0 }
      return [{ id: createId(), type: 'arrow', x: x + s.x, y: y + s.y, end: { x: e.x - s.x, y: e.y - s.y }, style }]
    }
    case 'line': {
      const pts = Object.values(p.points ?? {}).sort((a: any, b: any) => (a.index < b.index ? -1 : 1)) as { x: number; y: number }[]
      const out: Shape[] = []
      for (let i = 1; i < pts.length; i++) {
        out.push({ id: createId(), type: 'line', x: x + pts[i - 1].x, y: y + pts[i - 1].y, end: { x: pts[i].x - pts[i - 1].x, y: pts[i].y - pts[i - 1].y }, style })
      }
      return out
    }
    case 'text': {
      const t = richToPlain(p.richText) || p.text || ''
      return t.trim() ? [text(t, x, y, (p.w ?? 200) * scale)] : []
    }
    case 'cf-sticky-note':
    case 'note': {
      const color: NoteColor = (NOTE_COLORS as readonly string[]).includes(p.color) ? p.color : 'yellow'
      const size = 200 * scale
      return [{
        id: createId(), type: 'note', x, y,
        w: p.w ?? size, h: p.h ?? size,
        text: typeof p.text === 'string' ? p.text : richToPlain(p.richText),
        noteColor: color, style: { ...style, opacity: 1 },
      }]
    }
    case 'image':
    case 'video': {
      const src = await assetSrc(p.assetId)
      return src ? [{ id: createId(), type: r.type, x, y, w: p.w, h: p.h, src, style }] : []
    }
    case 'embed':
    case 'bookmark': {
      if (!p.url) return []
      const embed = matchEmbed(p.url)
      return [{
        id: createId(), type: embed ? 'embed' : 'bookmark', url: p.url, embedUrl: embed?.embedUrl,
        x, y, w: p.w ?? embed?.w ?? 320, h: p.h ?? embed?.h ?? 96, style,
      }]
    }
  }
  return []
}
