import type { DrawShape } from './types'

/*
 * Where handwriting really sits. A stroke's bounding box misleads: the tail of a «у», «д» or
 * «р», a «б»'s or a capital's top, stretch it well beyond the line it's written on. The ink
 * itself is densest in the x-height band (the body of the letters), so that's what lines are
 * judged by: the core of each stroke, and the x-height of the writing.
 */

/** Points evenly spaced along the strokes (`step` apart), y only. */
function inkYs(strokes: readonly DrawShape[], step: number): number[] {
  const out: number[] = []
  for (const s of strokes) {
    let px = s.x + s.points[0]
    let py = s.y + s.points[1]
    out.push(py)
    let carry = 0
    for (let i = 2; i < s.points.length; i += 2) {
      const x = s.x + s.points[i]
      const y = s.y + s.points[i + 1]
      const len = Math.hypot(x - px, y - py)
      let t = step - carry
      while (t <= len) {
        out.push(py + ((y - py) * t) / len)
        t += step
      }
      carry = len - (t - step)
      px = x
      py = y
    }
  }
  return out
}

/**
 * The narrowest band [lo, hi] holding `share` of the values (sorted ascending). Where several
 * are about as narrow (evenly spread ink), their average: the middle, not the first one found.
 */
function densestBand(sorted: readonly number[], share: number): { lo: number; hi: number } {
  const n = sorted.length
  const k = Math.max(1, Math.ceil(n * share))
  let narrowest = Infinity
  for (let i = 0; i + k - 1 < n; i++) narrowest = Math.min(narrowest, sorted[i + k - 1] - sorted[i])
  let lo = 0
  let hi = 0
  let count = 0
  for (let i = 0; i + k - 1 < n; i++) {
    if (sorted[i + k - 1] - sorted[i] > narrowest * 1.1 + 1e-9) continue
    lo += sorted[i]
    hi += sorted[i + k - 1]
    count++
  }
  return count ? { lo: lo / count, hi: hi / count } : { lo: sorted[0], hi: sorted[n - 1] }
}

/**
 * The vertical middle of a stroke's body (page units): the middle of the narrowest band holding
 * most of its ink. A «у»'s tail or a «д»'s feet hardly move it; a box's middle would sink.
 * `letter` is about the letter height (for the sampling step).
 */
export function inkCoreY(s: DrawShape, letter: number): number {
  const ys = inkYs([s], Math.max(0.25, letter / 16)).sort((a, b) => a - b)
  if (ys.length < 4) return (ys[0] + ys[ys.length - 1]) / 2
  const band = densestBand(ys, 0.6)
  return (band.lo + band.hi) / 2
}

/**
 * The x-height of handwriting (page units), from the narrowest band holding half its ink (in
 * the letters' bodies; tails, tops and capitals stick out of it). Rough: for the writing area. Strokes on several lines
 * are measured line by line by the caller; here they're taken as one line.
 */
export function inkXHeight(strokes: readonly DrawShape[], letter: number): number {
  const ys = inkYs(strokes, Math.max(0.25, letter / 16)).sort((a, b) => a - b)
  if (ys.length < 4) return letter
  // Half the ink lies in about 60 % of the x-height (the letters' bodies spread over all of it).
  const band = densestBand(ys, 0.5)
  return Math.max(letter * 0.2, (band.hi - band.lo) / 0.6)
}
