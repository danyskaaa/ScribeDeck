/*
 * The canvas paper: plain, dotted, a papyrus texture, squared (grid) or ruled (lined). Squared
 * and ruled paper also give objects lines to snap to while they're moved and resized (see
 * Editor.gridLines): the lines on screen, so what snaps is always what you see.
 */

export const CANVAS_BACKGROUNDS = ['plain', 'dots', 'papyrus', 'grid', 'lined'] as const
export type CanvasBackground = (typeof CANVAS_BACKGROUNDS)[number]
/** What a canvas without a choice shows (the look canvases always had). */
export const DEFAULT_BACKGROUND: CanvasBackground = 'dots'

export const isCanvasBackground = (v: unknown): v is CanvasBackground => (CANVAS_BACKGROUNDS as readonly unknown[]).includes(v)

/** Spacing at 100 % (page units): dots and squares, and ruled rows. */
const BASE: Record<CanvasBackground, number> = { plain: 32, dots: 32, papyrus: 32, grid: 32, lined: 32 }
/** On screen the spacing is scaled with zoom to stay within this range (px; wide enough for a ×5 step). */
const MIN_PX = 16
const MAX_PX = 96

/**
 * Squared paper: each major square holds GRID_SUBDIVISIONS × GRID_SUBDIVISIONS small ones (a
 * stronger line every 5th).
 */
export const GRID_SUBDIVISIONS = 5

/**
 * Spacing of the paper's (fine) lines on screen (px) at zoom `z`: the page spacing, scaled to
 * stay readable. Squared paper scales by 5 so the 5 × 5 matrix stays put: zoomed out, the major
 * lines become the fine ones (and zoomed in, the fine squares split into 5 × 5); the other
 * papers double / halve.
 */
export function patternStepPx(bg: CanvasBackground, z: number): number {
  const k = bg === 'grid' ? GRID_SUBDIVISIONS : 2
  let step = BASE[bg] * z
  while (step < MIN_PX) step *= k
  while (step > MAX_PX) step /= k
  return step
}

/** The same spacing in page units: the grid that snapping uses at zoom `z`. */
export const patternStepPage = (bg: CanvasBackground, z: number) => patternStepPx(bg, z) / z

/** Which axes snap on this paper: squares both, ruled rows only up and down. */
export function snapAxes(bg: CanvasBackground): { x: boolean; y: boolean } | null {
  return bg === 'grid' ? { x: true, y: true } : bg === 'lined' ? { x: false, y: true } : null
}

/** The grid line nearest `v` (page units), for lines every `step` from 0. */
export const nearestLine = (v: number, step: number) => Math.round(v / step) * step
