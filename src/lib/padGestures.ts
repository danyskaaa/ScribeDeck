import { FINGERTIP_MAX_PX, TAP_SLOP, TWO_FINGER_GAP, TWO_FINGER_TAP_MS, TWO_FINGER_TOGETHER_MS } from '../canvas/input'

/*
 * Finger taps on a drawing pad (the handwriting font creator); fingers never draw there:
 *  - a quick two-finger tap is Undo, by the main canvas's rules (canvas/input.ts, the same
 *    thresholds): both fingers land within TWO_FINGER_TOGETHER_MS, neither moves past TAP_SLOP
 *    or is bigger than a fingertip, lifted within TWO_FINGER_TAP_MS, TWO_FINGER_GAP apart;
 *  - a single-finger double tap is Redo: two one-finger taps (each under TAP_SLOP of movement
 *    and TWO_FINGER_TAP_MS long), the second landing within DOUBLE_TAP_MS of the first one's
 *    lift and within DOUBLE_TAP_DIST of it; one tap alone does nothing;
 *  - a three-finger tap is Redo too.
 * Nothing counts while the stylus is on the pad (the writing hand), but there's no cooldown:
 * the instant it lifts, taps work. The stylus never makes a tap of any kind.
 */

export const DOUBLE_TAP_MS = 300
export const DOUBLE_TAP_DIST = 15

interface Finger {
  start: { x: number; y: number }
  p: { x: number; y: number }
  downAt: number
  maxSize: number
}

export type PadTap = 'undo' | 'redo'

export class PadTapGestures {
  private fingers = new Map<number, Finger>()
  /** This touch sequence (from the first finger down until all are up) can't be a tap any more. */
  private spoiled = false
  private count = 0
  private penDown = false
  /** The last clean single-finger tap (where and when it lifted), waiting for a second. */
  private lastSingle: { p: { x: number; y: number }; at: number } | null = null

  constructor(private readonly onTap: (t: PadTap) => void) {}

  /** The pen touched the pad (`down`) or lifted: while it's down, finger touches aren't taps. */
  pen(down: boolean) {
    this.penDown = down
    if (!down) return
    this.lastSingle = null
    this.spoiled = this.fingers.size > 0 || this.spoiled
  }

  down(id: number, x: number, y: number, size: number, now: number) {
    if (!this.fingers.size) {
      this.spoiled = this.penDown
      this.count = 0
    }
    const first = Math.min(now, ...[...this.fingers.values()].map((f) => f.downAt))
    if (now - first > TWO_FINGER_TOGETHER_MS) this.spoiled = true
    this.fingers.set(id, { start: { x, y }, p: { x, y }, downAt: now, maxSize: size })
    this.count = Math.max(this.count, this.fingers.size)
    if (this.count > 3) this.spoiled = true
  }

  move(id: number, x: number, y: number, size: number) {
    const f = this.fingers.get(id)
    if (!f) return
    f.p = { x, y }
    f.maxSize = Math.max(f.maxSize, size)
    if (Math.hypot(x - f.start.x, y - f.start.y) > TAP_SLOP || f.maxSize > FINGERTIP_MAX_PX) this.spoiled = true
  }

  /** A finger lifted (or was cancelled: `cancel`). */
  up(id: number, now: number, cancel = false) {
    const f = this.fingers.get(id)
    if (!f) return
    if (cancel) this.spoiled = true
    // One finger: a tap, and with the one before it a double tap (Redo).
    if (!this.spoiled && this.count === 1) {
      const clean = now - f.downAt <= TWO_FINGER_TAP_MS && Math.hypot(f.p.x - f.start.x, f.p.y - f.start.y) <= TAP_SLOP && f.maxSize <= FINGERTIP_MAX_PX
      const prev = this.lastSingle
      if (clean && prev && f.downAt - prev.at <= DOUBLE_TAP_MS && Math.hypot(f.start.x - prev.p.x, f.start.y - prev.p.y) < DOUBLE_TAP_DIST) {
        this.lastSingle = null
        this.onTap('redo')
      } else this.lastSingle = clean ? { p: f.start, at: now } : null
      this.spoiled = true
    }
    // Judged when the first finger lifts, with all of them (later lifts end the sequence).
    if (!this.spoiled && this.count >= 2) {
      this.lastSingle = null
      const all = [...this.fingers.values()]
      const first = Math.min(...all.map((q) => q.downAt))
      const ok =
        all.length === this.count &&
        now - first <= TWO_FINGER_TAP_MS &&
        all.every((q) => Math.hypot(q.p.x - q.start.x, q.p.y - q.start.y) <= TAP_SLOP && q.maxSize <= FINGERTIP_MAX_PX) &&
        all.every((q) => all.every((r) => q === r || Math.hypot(q.start.x - r.start.x, q.start.y - r.start.y) >= TWO_FINGER_GAP.min)) &&
        (this.count === 3 || Math.hypot(all[0].start.x - all[1].start.x, all[0].start.y - all[1].start.y) < TWO_FINGER_GAP.max)
      if (ok) this.tap(this.count === 3 ? 3 : 2)
      this.spoiled = true
    } else if (this.count >= 2) this.lastSingle = null
    this.fingers.delete(id)
  }

  private tap(fingers: 2 | 3) {
    this.onTap(fingers === 3 ? 'redo' : 'undo')
  }
}
