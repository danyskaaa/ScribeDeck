/* Where the custom-colour panel goes, and how its sliders read (see components/CustomColor.tsx). */

/** The gap to the menu, and the screen margin kept (px). */
const GAP = 8
const EDGE = 8

export type PanelSide = 'right' | 'left' | 'below' | 'above'

/**
 * Where the panel goes (its top-left, screen px), centred on the menu `m`: beside it, vertically
 * centred on it (right first, then left); when neither side has room, beneath it (or above),
 * horizontally centred on it. Always kept on screen.
 */
export function placePanel(
  m: { left: number; top: number; right: number; bottom: number },
  w: number,
  h: number,
  vw: number,
  vh: number,
): { left: number; top: number; side: PanelSide } {
  const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(lo, v), Math.max(lo, hi))
  const midX = (m.left + m.right) / 2
  const midY = (m.top + m.bottom) / 2
  const besideTop = clamp(midY - h / 2, EDGE, vh - h - EDGE)
  if (m.right + GAP + w <= vw - EDGE) return { left: m.right + GAP, top: besideTop, side: 'right' }
  if (m.left - GAP - w >= EDGE) return { left: m.left - GAP - w, top: besideTop, side: 'left' }
  const left = clamp(midX - w / 2, EDGE, vw - w - EDGE)
  if (m.bottom + GAP + h <= vh - EDGE || m.bottom > vh - m.top) {
    // Below, or (no room either way) on whichever side has more space.
    if (m.bottom + GAP + h <= vh - EDGE) return { left, top: m.bottom + GAP, side: 'below' }
    return { left, top: clamp(m.top - GAP - h, EDGE, vh - h - EDGE), side: 'above' }
  }
  return { left, top: clamp(m.bottom + GAP, EDGE, vh - h - EDGE), side: 'below' }
}

/** A channel value (0–255) as a share (0–100 %). */
export const channelPercent = (v: number) => Math.round((v / 255) * 100)
