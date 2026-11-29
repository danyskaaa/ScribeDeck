import type { DocMeta, Shape, ShapeId } from './types'

interface Change {
  before: Shape | undefined
  after: Shape | undefined
}

/** One undo step: what each touched shape looked like before and after, plus z-order and meta. */
interface Patch {
  changes: Map<ShapeId, Change>
  orderBefore: ShapeId[]
  orderAfter: ShapeId[]
  metaBefore: DocMeta
  metaAfter: DocMeta
  /** Consecutive commits with the same key (within MERGE_MS) become one undo step. */
  mergeKey?: string
  time: number
}

const HISTORY_LIMIT = 200
const MERGE_MS = 1000

/**
 * Holds the shapes, their z-order and document meta, and records history.
 *
 * Every mutation is recorded into the current *gesture*. A gesture opened with `begin()`
 * collects all changes until `commit()` (one undo step for a whole drag, stroke or text edit)
 * or `cancel()` (everything reverted, no history). Mutations outside a gesture are their own
 * undo step, unless they pass a `merge` key: then rapid repeats (dragging a slider) merge.
 */
export class Store {
  private shapes = new Map<ShapeId, Shape>()
  private order: ShapeId[] = []
  private meta: DocMeta = {}
  private ordered: Shape[] | null = null
  private listeners = new Set<() => void>()
  private undoStack: Patch[] = []
  private redoStack: Patch[] = []
  private recording: Patch | null = null
  private depth = 0
  /** Increments on every change. */
  version = 0

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  private emit() {
    this.version++
    this.ordered = null
    for (const l of this.listeners) l()
  }

  get(id: ShapeId) {
    return this.shapes.get(id)
  }

  /** All shapes, back to front. The array is cached until the next change. */
  getAll(): readonly Shape[] {
    if (!this.ordered) this.ordered = this.order.map((id) => this.shapes.get(id)!)
    return this.ordered
  }

  getMeta(): DocMeta {
    return this.meta
  }

  get isInGesture() {
    return this.depth > 0
  }
  get canUndo() {
    return this.undoStack.length > 0 && this.depth === 0
  }
  get canRedo() {
    return this.redoStack.length > 0 && this.depth === 0
  }

  // ---------- gestures ----------

  begin(mergeKey?: string) {
    if (this.depth++ === 0) {
      this.recording = {
        changes: new Map(),
        orderBefore: [...this.order],
        orderAfter: [],
        metaBefore: this.meta,
        metaAfter: this.meta,
        mergeKey,
        time: 0,
      }
    }
  }

  commit() {
    if (this.depth === 0 || --this.depth > 0) return
    const patch = this.recording!
    this.recording = null
    patch.orderAfter = [...this.order]
    patch.metaAfter = this.meta
    patch.time = Date.now()
    for (const [id, c] of patch.changes) if (c.before === c.after) patch.changes.delete(id)
    const orderChanged =
      patch.orderBefore.length !== patch.orderAfter.length ||
      patch.orderBefore.some((id, i) => id !== patch.orderAfter[i])
    if (patch.changes.size === 0 && !orderChanged && patch.metaBefore === patch.metaAfter) return

    const top = this.undoStack[this.undoStack.length - 1]
    if (patch.mergeKey && top?.mergeKey === patch.mergeKey && patch.time - top.time < MERGE_MS) {
      for (const [id, c] of patch.changes) {
        const prev = top.changes.get(id)
        if (prev) prev.after = c.after
        else top.changes.set(id, c)
      }
      top.orderAfter = patch.orderAfter
      top.metaAfter = patch.metaAfter
      top.time = patch.time
    } else {
      this.undoStack.push(patch)
      if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift()
    }
    this.redoStack = []
    this.emit() // canUndo changed
  }

  /** Revert everything since the outermost `begin()`. */
  cancel() {
    if (this.depth === 0) return
    this.depth = 0
    const patch = this.recording!
    this.recording = null
    this.apply(patch, 'before')
    this.emit()
  }

  transact(fn: () => void, mergeKey?: string) {
    this.begin(mergeKey)
    try {
      fn()
    } finally {
      this.commit()
    }
  }

  // ---------- mutations ----------

  /** Create or replace shapes (new shapes go on top). */
  put(shapes: readonly Shape[], mergeKey?: string) {
    this.transact(() => {
      for (const s of shapes) {
        const before = this.shapes.get(s.id)
        if (before === s) continue
        this.record(s.id, before, s)
        this.shapes.set(s.id, s)
        if (!before) this.order.push(s.id)
      }
    }, mergeKey)
    this.emit()
  }

  remove(ids: Iterable<ShapeId>) {
    const gone = new Set<ShapeId>()
    this.transact(() => {
      for (const id of ids) {
        const before = this.shapes.get(id)
        if (!before) continue
        this.record(id, before, undefined)
        this.shapes.delete(id)
        gone.add(id)
      }
      if (gone.size) this.order = this.order.filter((id) => !gone.has(id))
    })
    if (gone.size) this.emit()
  }

  /** Change the z-order (back to front). `ids` must be a permutation of the current order. */
  setOrder(ids: readonly ShapeId[]) {
    if (ids.length !== this.order.length || ids.every((id, i) => id === this.order[i])) return
    this.transact(() => {
      this.order = [...ids]
    })
    this.emit()
  }

  setMeta(meta: DocMeta, mergeKey?: string) {
    this.transact(() => {
      this.meta = meta
    }, mergeKey)
    this.emit()
  }

  /** Replace the whole document. Clears history. */
  load(shapes: readonly Shape[], meta: DocMeta = {}) {
    this.shapes = new Map(shapes.map((s) => [s.id, s]))
    this.order = shapes.map((s) => s.id)
    this.meta = meta
    this.undoStack = []
    this.redoStack = []
    this.recording = null
    this.depth = 0
    this.emit()
  }

  // ---------- history ----------

  undo() {
    if (!this.canUndo) return false
    const patch = this.undoStack.pop()!
    this.apply(patch, 'before')
    this.redoStack.push(patch)
    this.emit()
    return true
  }

  redo() {
    if (!this.canRedo) return false
    const patch = this.redoStack.pop()!
    this.apply(patch, 'after')
    this.undoStack.push(patch)
    this.emit()
    return true
  }

  private record(id: ShapeId, before: Shape | undefined, after: Shape | undefined) {
    const changes = this.recording!.changes
    const existing = changes.get(id)
    if (existing) existing.after = after
    else changes.set(id, { before, after })
  }

  private apply(patch: Patch, side: 'before' | 'after') {
    for (const [id, change] of patch.changes) {
      const s = change[side]
      if (s) this.shapes.set(id, s)
      else this.shapes.delete(id)
    }
    this.order = [...(side === 'before' ? patch.orderBefore : patch.orderAfter)]
    this.meta = side === 'before' ? patch.metaBefore : patch.metaAfter
  }
}
