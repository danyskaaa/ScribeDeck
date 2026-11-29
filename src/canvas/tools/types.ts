import { dist, type Vec } from '../math'

export type ToolId =
  | 'select'
  | 'hand'
  | 'draw'
  | 'highlight'
  | 'fill'
  | 'eyedropper'
  | 'laser'
  | 'eraser'
  | 'geo'
  | 'line'
  | 'arrow'
  | 'text'
  | 'note'
export type PointerKind = 'mouse' | 'pen' | 'touch'

/** A normalised pointer event, already converted to screen- and page-space coordinates. */
export interface PointerInfo {
  pointerId: number
  pointerType: PointerKind
  /** Relative to the canvas element, in CSS pixels. */
  screen: Vec
  page: Vec
  /**
   * Every page-space sample since the last move (coalesced events), ending with `page`.
   * Freehand drawing uses all of them; other tools only need `page`.
   */
  samples: Vec[]
  /** Pen pressure (0–1) at each sample (stylus only; absent for fingers and mice). */
  pressures?: number[]
  shift: boolean
  alt: boolean
  mod: boolean
}

/**
 * A tool receives the primary pointer's down → move… → up sequence. The input manager
 * guarantees `onCancel` instead of `onPointerUp` when the gesture is aborted (a second finger
 * starts a pinch, Escape, window blur, tool switch). Tools must leave no half-finished
 * gesture open after either.
 */
export interface Tool {
  readonly id: ToolId
  readonly cursor: string
  onPointerDown(e: PointerInfo): void
  onPointerMove(e: PointerInfo): void
  onPointerUp(e: PointerInfo): void
  onCancel(): void
  /** Pointer moving with no button pressed (mouse, hovering pen). */
  onHover?(e: PointerInfo): void
  /** Second tap of a double tap, delivered on release (so it can open the soft keyboard). */
  onDoubleTap?(e: PointerInfo): void
}

/** Fingers are imprecise: they need a bigger movement before a press becomes a drag. */
export const dragThreshold = (type: PointerKind) => (type === 'touch' ? 8 : 4)
export const exceedsDrag = (e: PointerInfo, originScreen: Vec) => dist(e.screen, originScreen) > dragThreshold(e.pointerType)

/** Handle grab radius in screen pixels. */
export const handleRadius = (type: PointerKind) => (type === 'touch' ? 22 : 10)
