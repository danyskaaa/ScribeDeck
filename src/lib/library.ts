import { useSyncExternalStore } from 'react'
import { renderThumbnail, type DocSnapshot, type Editor } from '../canvas'
import { idb, STORES } from './idb'
import { importLegacyCanvases } from './legacyImport'

/**
 * The user's canvases. Each canvas is a separate document in IndexedDB (`docs`), with a small
 * metadata record (`canvases`: name, item count, thumbnail) that the drawer lists without
 * loading every document. Exactly one canvas is open in the editor at a time; changes are
 * saved automatically (debounced) and when the app goes to the background.
 */

export interface CanvasMeta {
  id: string
  name: string
  createdAt: number
  updatedAt: number
  count: number
  /** PNG data URL; null for an empty canvas. */
  thumbnail: string | null
  /** Place in the drawer (the user drags canvases into order); absent on older records: by creation. */
  order?: number
}

/** The drawer's order: the user's, else oldest first. */
const byOrder = (a: CanvasMeta, b: CanvasMeta) => (a.order ?? a.createdAt) - (b.order ?? b.createdAt) || a.createdAt - b.createdAt

const CURRENT_KEY = 'conceptflow:current-canvas'
const SAVE_DELAY_MS = 600
const THUMB_DELAY_MS = 1500
export const MAX_CANVASES = 40

const emptySnapshot = (): DocSnapshot => ({ version: 2, shapes: [] })
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`)

class Library {
  private metas: CanvasMeta[] = []
  private currentId = ''
  private editor: Editor | null = null
  private listeners = new Set<() => void>()
  private saveTimer = 0
  private thumbTimer = 0
  private unsubscribe: (() => void) | null = null

  // ---------- reactive state ----------

  subscribe = (l: () => void) => {
    this.listeners.add(l)
    return () => void this.listeners.delete(l)
  }
  private emit() {
    this.metas = [...this.metas]
    for (const l of this.listeners) l()
  }
  getMetas = () => this.metas
  getCurrentId = () => this.currentId

  // ---------- lifecycle ----------

  /** Load the canvas list (importing old canvases on first run) and open the last-used canvas. */
  async init(editor: Editor) {
    this.editor = editor
    let metas = await idb.getAll<CanvasMeta>(STORES.canvases)
    if (metas.length === 0) {
      for (const legacy of await importLegacyCanvases()) {
        const meta = this.makeMeta(legacy.name, legacy.snapshot.shapes.length)
        await idb.put(STORES.docs, legacy.snapshot, meta.id)
        await idb.put(STORES.canvases, meta)
        metas.push(meta)
      }
    }
    if (metas.length === 0) {
      const meta = this.makeMeta('Canvas 1', 0)
      await idb.put(STORES.docs, emptySnapshot(), meta.id)
      await idb.put(STORES.canvases, meta)
      metas = [meta]
    }
    this.metas = metas.sort(byOrder)

    let current: string | null = null
    try {
      current = localStorage.getItem(CURRENT_KEY)
    } catch {
      // ignore
    }
    await this.load(this.metas.some((m) => m.id === current) ? current! : this.metas[0].id)

    this.unsubscribe = editor.store.subscribe(this.onChange)
    document.addEventListener('visibilitychange', this.onVisibility)
    window.addEventListener('pagehide', this.flush)
    this.emit()
    // Thumbnails may be missing (imported canvases): make one for the open canvas.
    this.scheduleThumbnail()
  }

  dispose() {
    this.unsubscribe?.()
    document.removeEventListener('visibilitychange', this.onVisibility)
    window.removeEventListener('pagehide', this.flush)
    void this.flush()
  }

  private makeMeta(name: string, count: number): CanvasMeta {
    const now = Date.now()
    // New canvases go to the end of the list.
    const last = this.metas.reduce((m, c) => Math.max(m, c.order ?? -1), -1)
    const order = this.metas.some((c) => c.order !== undefined) ? last + 1 : undefined
    return { id: newId(), name, createdAt: now + this.metas.length, updatedAt: now, count, thumbnail: null, ...(order !== undefined ? { order } : {}) }
  }

  private async load(id: string) {
    const snapshot = (await idb.get<DocSnapshot>(STORES.docs, id)) ?? emptySnapshot()
    this.currentId = id
    try {
      localStorage.setItem(CURRENT_KEY, id)
    } catch {
      // ignore
    }
    this.editor!.loadSnapshot(snapshot)
    clearTimeout(this.saveTimer) // loading isn't an edit
  }

  // ---------- saving ----------

  private onChange = () => {
    clearTimeout(this.saveTimer)
    this.saveTimer = window.setTimeout(() => void this.save(), SAVE_DELAY_MS)
    this.scheduleThumbnail()
  }

  private onVisibility = () => {
    if (document.visibilityState === 'hidden') void this.flush()
  }

  private scheduleThumbnail() {
    clearTimeout(this.thumbTimer)
    this.thumbTimer = window.setTimeout(() => void this.captureThumbnail(), THUMB_DELAY_MS)
  }

  /** Save the open canvas now (document, camera, item count). */
  flush = async () => {
    clearTimeout(this.saveTimer)
    await this.save()
  }

  private async save() {
    const editor = this.editor
    const id = this.currentId
    if (!editor || !id) return
    const snapshot = editor.getSnapshot()
    try {
      await idb.put(STORES.docs, snapshot, id)
      this.updateMeta(id, { updatedAt: Date.now(), count: snapshot.shapes.length })
    } catch (err) {
      console.warn('ScribeDeck: could not save the canvas', err)
    }
  }

  async captureThumbnail() {
    clearTimeout(this.thumbTimer)
    const editor = this.editor
    const id = this.currentId
    if (!editor || !id) return
    const shapes = editor.store.getAll()
    const thumbnail = await renderThumbnail(shapes, { dark: editor.isDark, customColors: editor.customColors })
    if (id !== this.currentId) return // switched canvas meanwhile
    this.updateMeta(id, { thumbnail, count: shapes.length })
  }

  private updateMeta(id: string, patch: Partial<CanvasMeta>) {
    const i = this.metas.findIndex((m) => m.id === id)
    if (i < 0) return
    const next = { ...this.metas[i], ...patch }
    this.metas[i] = next
    void idb.put(STORES.canvases, next).catch((err) => console.warn(err))
    this.emit()
  }

  // ---------- actions ----------

  async open(id: string) {
    if (id === this.currentId) return
    await this.flush()
    await this.captureThumbnail()
    await this.load(id)
    this.emit()
  }

  async create() {
    if (this.metas.length >= MAX_CANVASES) return
    await this.flush()
    await this.captureThumbnail()
    const names = new Set(this.metas.map((m) => m.name))
    let n = this.metas.length + 1
    while (names.has(`Canvas ${n}`)) n++
    const meta = this.makeMeta(`Canvas ${n}`, 0)
    await idb.put(STORES.docs, emptySnapshot(), meta.id)
    await idb.put(STORES.canvases, meta)
    this.metas.push(meta)
    await this.load(meta.id)
    this.emit()
  }

  rename(id: string, name: string) {
    const trimmed = name.trim()
    if (trimmed) this.updateMeta(id, { name: trimmed })
  }

  async remove(id: string) {
    if (this.metas.length <= 1) return
    const wasCurrent = id === this.currentId
    this.metas = this.metas.filter((m) => m.id !== id)
    await idb.delete(STORES.canvases, id)
    await idb.delete(STORES.docs, id)
    if (wasCurrent) await this.load(this.metas[0].id)
    this.emit()
  }

  /**
   * Put the canvases in this order (all ids, as dragged in the drawer). The list changes at
   * once; each record whose place changed is saved with its new place.
   */
  reorder(ids: readonly string[]) {
    const byId = new Map(this.metas.map((m) => [m.id, m]))
    if (ids.length !== this.metas.length || !ids.every((id) => byId.has(id))) return
    if (ids.every((id, i) => this.metas[i].id === id && this.metas[i].order === i)) return
    this.metas = ids.map((id, i) => {
      const m = byId.get(id)!
      if (m.order === i) return m
      const next = { ...m, order: i }
      void idb.put(STORES.canvases, next).catch((err) => console.warn('ScribeDeck: could not save the canvas order', err))
      return next
    })
    this.emit()
  }

  /** The open canvas's name (for exported files). */
  currentName(): string {
    return this.metas.find((m) => m.id === this.currentId)?.name ?? 'Canvas'
  }

  /**
   * A project file opened as a new canvas (the one open now is kept as it was), with its view
   * as it was saved, or fitted to its content when the file has none. Its name is kept,
   * numbered when a canvas has it already.
   */
  async importProject(name: string, doc: DocSnapshot) {
    if (this.metas.length >= MAX_CANVASES) {
      throw new Error(`You have ${MAX_CANVASES} canvases, the most there can be. Delete one to import this project.`)
    }
    await this.flush()
    await this.captureThumbnail()
    const names = new Set(this.metas.map((m) => m.name))
    let unique = name
    for (let n = 2; names.has(unique); n++) unique = `${name} (${n})`
    const meta = this.makeMeta(unique, doc.shapes.length)
    await idb.put(STORES.docs, doc, meta.id)
    await idb.put(STORES.canvases, meta)
    this.metas.push(meta)
    await this.load(meta.id)
    if (!doc.camera) this.editor?.zoomToFit()
    this.emit()
    this.scheduleThumbnail()
  }

  /** Replace the open canvas's content (JSON import). */
  replaceCurrent(snapshot: DocSnapshot) {
    this.editor?.loadSnapshot(snapshot)
    void this.flush()
    this.scheduleThumbnail()
  }
}

export const library = new Library()

export function useCanvasList() {
  return useSyncExternalStore(library.subscribe, library.getMetas)
}

export function useCurrentCanvasId() {
  return useSyncExternalStore(library.subscribe, library.getCurrentId)
}
