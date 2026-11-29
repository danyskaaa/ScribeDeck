import type { VoiceAnchor } from '../lib/voice'

/** Gap between the microphone button and the voice indicator (px). */
const GAP = 8
/** Distance kept from the screen edges (px). */
const EDGE = 8

/**
 * Where the voice indicator (w × h) goes: right of the button that started it, vertically
 * centred on it; else left of it; else under it (above, if there's no room below). Always fully
 * on screen. No button known: bottom centre.
 */
export function place(anchor: VoiceAnchor | null, w: number, h: number) {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const clampY = (y: number) => Math.min(Math.max(y, EDGE), vh - h - EDGE)
  const clampX = (x: number) => Math.min(Math.max(x, EDGE), vw - w - EDGE)
  if (!anchor) return { left: clampX((vw - w) / 2), top: clampY(vh - h - 24) }
  const midY = (anchor.top + anchor.bottom) / 2 - h / 2
  if (anchor.right + GAP + w <= vw - EDGE) return { left: anchor.right + GAP, top: clampY(midY) }
  if (anchor.left - GAP - w >= EDGE) return { left: anchor.left - GAP - w, top: clampY(midY) }
  const below = anchor.bottom + GAP
  const top = below + h <= vh - EDGE ? below : anchor.top - GAP - h
  return { left: clampX((anchor.left + anchor.right) / 2 - w / 2), top: clampY(top) }
}
