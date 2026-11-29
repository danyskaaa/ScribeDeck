import type { Shape } from './types'

/*
 * Short-lived canvas animations (checklist strike-throughs, shapes snapping into place). The document only stores the end
 * state; this remembers when a change started so the renderer can draw the in-between frames.
 * Exports and thumbnails never call `startTaskAnim`, so they always draw the end state.
 */

const STRIKE_MS = 320

const tasks = new Map<string, number>()

const key = (shapeId: string, para: number) => `${shapeId}:${para}`
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

/** A checklist item was ticked or unticked: animate its strike-through line. */
export function startTaskAnim(shapeId: string, para: number) {
  tasks.set(key(shapeId, para), now())
}

/** How much of the strike-through to draw (0–1) for an item that is now `checked`. */
export function taskStrikeProgress(shapeId: string, para: number, checked: boolean): number {
  const k = key(shapeId, para)
  const t0 = tasks.get(k)
  if (t0 === undefined) return checked ? 1 : 0
  const t = (now() - t0) / STRIKE_MS
  if (t >= 1) {
    tasks.delete(k)
    return checked ? 1 : 0
  }
  const eased = 1 - (1 - t) ** 3
  return checked ? eased : 1 - eased
}

const SNAP_MS = 260
const snaps = new Map<string, { t0: number; ghost: Shape }>()

/** A drawn stroke (`ghost`) just turned into shape `shapeId`: cross-fade from one to the other. */
export function startSnapAnim(shapeId: string, ghost: Shape) {
  snaps.set(shapeId, { t0: now(), ghost })
}

/** The snap animation of a shape: eased progress (0 → 1) and the stroke it came from; null when done. */
export function snapAnim(shapeId: string): { progress: number; ghost: Shape } | null {
  const a = snaps.get(shapeId)
  if (!a) return null
  const t = (now() - a.t0) / SNAP_MS
  if (t >= 1) {
    snaps.delete(shapeId)
    return null
  }
  return { progress: 1 - (1 - t) ** 3, ghost: a.ghost }
}

/** Is any animation still running (the renderer keeps drawing frames while it is)? */
export const hasRunningAnims = () => tasks.size > 0 || snaps.size > 0
