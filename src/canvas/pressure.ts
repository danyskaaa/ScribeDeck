/*
 * Pen pressure calibration. The thickness picked for the pen is what a stroke drawn with your
 * usual, average pressure looks like: lighter makes it thinner, harder makes it thicker than
 * that. Pens report pressure very differently (many Android styluses read only 0.2–0.35 while
 * writing normally), so the "average" is learned from your own strokes and every reading is
 * mapped so that it lands at 0.5, the middle of the width curve (see `pressureFactor`).
 */

/** Typical writing pressure before anything has been learned (Android styluses read low). */
export const DEFAULT_TYPICAL_PRESSURE = 0.35
const MIN_TYPICAL = 0.08
const MAX_TYPICAL = 0.85
/** How much one stroke moves the learned average. */
const LEARN_RATE = 0.25

export const clampTypical = (t: number) => Math.min(MAX_TYPICAL, Math.max(MIN_TYPICAL, Number.isFinite(t) ? t : DEFAULT_TYPICAL_PRESSURE))

/**
 * A raw reading (0–1) mapped so that `typical` becomes 0.5, 0 stays 0 and 1 stays 1: a power
 * curve, smooth and monotonic, so light and hard pressure still spread out on either side.
 */
export function normalizePressure(raw: number, typical: number): number {
  const p = Math.min(1, Math.max(0, raw))
  if (p <= 0) return 0
  const gamma = Math.log(0.5) / Math.log(clampTypical(typical))
  return Math.min(1, Math.pow(p, gamma))
}

/** The learned average after a stroke with these raw readings (its median: the steady part). */
export function learnTypical(prev: number, raw: readonly number[]): number {
  const ps = raw.filter((p) => p > 0 && p <= 1)
  // Short taps and pens that don't sense pressure (all equal) teach nothing.
  if (ps.length < 6 || Math.max(...ps) - Math.min(...ps) < 0.02) return prev
  const sorted = [...ps].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]
  return clampTypical(prev + (median - prev) * LEARN_RATE)
}

/** Pressure sensitivity (0–1) before it's changed: the standard response. */
export const DEFAULT_SENSITIVITY = 0.5

/**
 * How strongly pressure changes the line (`s`, 0–1; 0.5 standard) as a gain on a reading's
 * distance from your usual pressure: soft (towards 0) keeps lines nearly even, strong (towards
 * 1) swings from thin to thick with small changes in force. Your usual pressure stays at 0.5,
 * so it still draws exactly the chosen thickness at any setting.
 */
export function sensitivityGain(s: number): number {
  const t = Math.min(1, Math.max(0, Number.isFinite(s) ? s : DEFAULT_SENSITIVITY))
  return t <= 0.5 ? 0.15 + 1.7 * t : 1 + 2 * (t - 0.5)
}

/** A normalised reading (usual pressure = 0.5) with the sensitivity applied. */
export function applySensitivity(p: number, s: number): number {
  return Math.min(1, Math.max(0, 0.5 + (p - 0.5) * sensitivityGain(s)))
}

/**
 * Line width at (normalised) pressure `p`, relative to the chosen thickness: ×1 at the typical
 * 0.5, down to ×0.35 for the lightest touch and up to ×2 when pressed hard.
 */
export function pressureFactor(p: number): number {
  const q = Math.min(1, Math.max(0, p))
  return q <= 0.5 ? 0.35 + 1.3 * q : 1 + 2 * (q - 0.5)
}
