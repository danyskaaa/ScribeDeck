/** A screen rectangle (CSS px). */
export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

/** Kept from the screen edges (px). */
const EDGE = 12 // the screen margin popups keep (px)
/** Between the selection (with its handles) and the menu (px). */
const GAP = 10
/** The top bar's row: the menu doesn't go up there. */
const TOP_BAR = 56
/**
 * Room around the selection box kept free for its handles (px): resize handles sit just
 * outside the box all round, and the rotation handle further out on the right.
 */
const HANDLE_ROOM = { top: 20, bottom: 20, left: 20, right: 64 }
/** Smallest height worth showing a menu in (its action row; the rest scrolls). */
const MIN_HEIGHT = 72

/**
 * Where a w × h menu goes so it never covers `target` (the selection on screen) or its handles:
 * above it, else below, else right of it, else left of it, the first where it fits whole
 * (centred on the selection along that side, kept on screen). When none fits, the side with
 * the most room, with `maxHeight` set to that room (the menu scrolls). Only when the selection
 * fills the whole screen does it go over it, at the bottom.
 */
export function placeBeside(target: Rect, menu: { w: number; h: number }, view: { w: number; h: number }): { left: number; top: number; maxHeight?: number } {
  const t = {
    left: target.left - HANDLE_ROOM.left,
    top: target.top - HANDLE_ROOM.top,
    right: target.right + HANDLE_ROOM.right,
    bottom: target.bottom + HANDLE_ROOM.bottom,
  }
  const { w, h } = menu
  const minTop = EDGE + TOP_BAR
  const clampX = (x: number) => Math.min(Math.max(x, EDGE), Math.max(EDGE, view.w - w - EDGE))
  const clampY = (y: number) => Math.min(Math.max(y, minTop), Math.max(minTop, view.h - h - EDGE))
  const cx = (target.left + target.right) / 2 - w / 2
  const cy = (target.top + target.bottom) / 2 - h / 2

  // Room on each side (for the menu, after the gap).
  const room = {
    above: t.top - GAP - minTop,
    below: view.h - EDGE - (t.bottom + GAP),
    right: view.w - EDGE - (t.right + GAP),
    left: t.left - GAP - EDGE,
  }
  const tallEnough = Math.min(h, view.h - minTop - EDGE)
  if (room.above >= h) return { left: clampX(cx), top: t.top - GAP - h }
  if (room.below >= h) return { left: clampX(cx), top: t.bottom + GAP }
  if (room.right >= w) return { left: t.right + GAP, top: clampY(cy), ...(h > tallEnough ? { maxHeight: tallEnough } : {}) }
  if (room.left >= w) return { left: t.left - GAP - w, top: clampY(cy), ...(h > tallEnough ? { maxHeight: tallEnough } : {}) }

  // Nothing fits whole: the roomiest side, the menu shortened to fit there.
  const vertical = Math.max(room.above, room.below)
  if (vertical >= MIN_HEIGHT) {
    return room.above >= room.below
      ? { left: clampX(cx), top: minTop + (room.above - vertical), maxHeight: vertical }
      : { left: clampX(cx), top: t.bottom + GAP, maxHeight: vertical }
  }
  const sideFits = Math.max(room.left, room.right) >= Math.min(w, 200)
  if (sideFits) {
    const right = room.right >= room.left
    return { left: right ? t.right + GAP : Math.max(EDGE, t.left - GAP - w), top: minTop, maxHeight: view.h - minTop - EDGE }
  }
  // The selection covers the screen: at the bottom, as small as is useful.
  const maxHeight = Math.max(MIN_HEIGHT, Math.round(view.h * 0.4))
  return { left: clampX(cx), top: view.h - EDGE - Math.min(h, maxHeight), maxHeight }
}
