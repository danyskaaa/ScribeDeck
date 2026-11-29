/*
 * Quick thickness presets: four slots under the thickness slider. An empty slot (+) saves the
 * thickness in use; a filled one applies its thickness. Hold a filled one to lift it out, drag
 * it onto the trash that appears and let go to empty the slot (anywhere else puts it back).
 * Kept on this device, like the pen's and highlighter's own colours.
 */

export const SLOT_COUNT = 4
export type ThicknessSlots = readonly (number | null)[]

const KEY = 'conceptflow:thickness-slots'

const valid = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1000

export function loadThicknessSlots(): ThicknessSlots {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (Array.isArray(raw)) return Array.from({ length: SLOT_COUNT }, (_, i) => (valid(raw[i]) ? raw[i] : null))
  } catch {
    /* nothing saved, or unreadable */
  }
  return Array.from({ length: SLOT_COUNT }, () => null)
}

export function saveThicknessSlots(slots: ThicknessSlots) {
  try {
    localStorage.setItem(KEY, JSON.stringify(slots))
  } catch {
    /* no storage */
  }
}

/** The slots with slot `i` holding `width` (rounded as the slider rounds). */
export const withSlot = (slots: ThicknessSlots, i: number, width: number): ThicknessSlots =>
  slots.map((v, k) => (k === i ? (width < 10 ? Math.round(width * 2) / 2 : Math.round(width)) : v))

/** The slots with slot `i` emptied. */
export const withoutSlot = (slots: ThicknessSlots, i: number): ThicknessSlots => slots.map((v, k) => (k === i ? null : v))

/** The trash's size (radius, px), and how near the finger counts as on it (as the radial menu's buttons). */
export const TRASH_R = 26
export const TRASH_MAGNET = 18
const TRASH_STICKY = 10

/** Is the dragged slot over the trash (magnetic: it holds on a little further once it's there)? */
export function overTrash(trash: { x: number; y: number }, finger: { x: number; y: number }, already: boolean): boolean {
  return Math.hypot(finger.x - trash.x, finger.y - trash.y) <= TRASH_R + TRASH_MAGNET + (already ? TRASH_STICKY : 0)
}

/** Where the trash appears for a slot at `slot` (its box, screen px): above it, or below near the top. */
export function trashPlace(slot: { left: number; top: number; width: number; height: number }): { x: number; y: number } {
  const x = slot.left + slot.width / 2
  const above = slot.top - 58
  return { x, y: above >= TRASH_R + 8 ? above : slot.top + slot.height + 58 }
}
