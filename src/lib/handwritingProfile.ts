import { inkXHeight, type DrawShape } from '../canvas'
import { idb, STORES } from './idb'

/*
 * The personal handwriting profile ("Train handwriting recognition", the top bar). You write a
 * set of known phrases; from them:
 *  - your writing's geometry: slant, x-height, capital-to-x-height ratio, spacing between
 *    strokes, how joined-up it is (strokes per letter);
 *  - whether straightening your slant before recognition helps YOUR writing: tried both ways on
 *    your own phrases, kept only if it reads them better;
 *  - your confusions: what the recogniser misread in your phrases, as pairs (read → meant, e.g.
 *    «м» → «ли», «n» → «u»), with how often;
 *  - your words (from the phrases), a small lexicon.
 * When handwriting on the canvas is converted to text (lib/handwriting.ts), the slant is
 * straightened if that helped, and among the recogniser's own candidates for a line the one
 * your confusions and words point to is preferred over its first choice. The recogniser's model
 * itself can't be retrained on the device: the adaptation is before (the strokes) and after
 * (choosing among its readings). Kept in IndexedDB.
 */

export interface CalibrationPhrase {
  id: string
  text: string
  /** The recogniser language it's in. */
  lang: 'ru' | 'en-US' | 'auto:en+ru'
  custom?: boolean
}

export const PHRASES: CalibrationPhrase[] = [
  { id: 'ru-1', text: 'Съешь же ещё этих мягких французских булок, да выпей чаю', lang: 'ru' },
  { id: 'ru-2', text: 'Любя, съешь щипцы, — вздохнёт мэр, — кайф жгуч', lang: 'ru' },
  { id: 'ru-3', text: 'Шеф взъярён тчк щипцы с эхом гудбай Жюль', lang: 'ru' },
  { id: 'ru-4', text: 'В чащах юга жил бы цитрус? Да, но фальшивый экземпляр!', lang: 'ru' },
  { id: 'ru-5', text: 'Милый лимон и малина лежали в машине', lang: 'ru' },
  { id: 'ru-6', text: 'Тише, мыши, кот на крыше, а котята ещё выше', lang: 'ru' },
  { id: 'ru-7', text: 'Дед Данила делил дыню: дольку Диме, дольку Дине', lang: 'ru' },
  { id: 'ru-8', text: 'Встреча в 18:30, кабинет 205, телефон 8 912 347-56-90', lang: 'ru' },
  { id: 'en-1', text: 'The quick brown fox jumps over the lazy dog 0123456789', lang: 'en-US' },
  { id: 'en-2', text: 'Pack my box with five dozen liquor jugs', lang: 'en-US' },
  { id: 'en-3', text: 'Sphinx of black quartz, judge my vow', lang: 'en-US' },
  { id: 'en-4', text: 'minimum unanimous running summer', lang: 'en-US' },
  { id: 'en-5', text: 'Jived fox nymph grabs quick waltz', lang: 'en-US' },
  { id: 'mix-1', text: 'Meeting at 10:45 — встреча в офисе, room 3B', lang: 'auto:en+ru' },
]

/** The strokes of one written phrase, in the pad's units (y down), in writing order. */
export interface Sample {
  phraseId: string
  text: string
  lang: CalibrationPhrase['lang']
  strokes: { points: number[]; widths: number[] }[]
  written: number
}

export interface InkMetrics {
  /** Slant (radians): how far the writing's uprights lean right (positive) or left. */
  slant: number
  /** x-height (pad units), and capital height ÷ x-height. */
  xHeight: number
  capRatio: number
  /** Median gap between neighbouring strokes, in x-heights. */
  strokeGap: number
  /** Strokes per letter: below ~1, joined-up (cursive) writing. */
  strokesPerLetter: number
}

export interface Confusion {
  /** What the recogniser read, and what was written. */
  read: string
  meant: string
  count: number
}

export interface HandwritingProfile {
  samples: Record<string, Sample>
  customPhrases: CalibrationPhrase[]
  metrics: InkMetrics | null
  /** Straighten the slant before recognition (it read your phrases better that way). */
  deslant: boolean
  confusions: Confusion[]
  lexicon: string[]
  /** Accuracy on your phrases (1 − character error rate): as the recogniser reads them, and adapted. */
  accuracy: { before: number; after: number } | null
  updated: number
}

export const emptyProfile = (): HandwritingProfile => ({
  samples: {},
  customPhrases: [],
  metrics: null,
  deslant: false,
  confusions: [],
  lexicon: [],
  accuracy: null,
  updated: 0,
})

// ---------- geometry ----------

/** Ink points of draw shapes (absolute). */
function inkPoints(strokes: readonly DrawShape[]) {
  return strokes.map((s) => {
    const pts: { x: number; y: number }[] = []
    for (let i = 0; i + 1 < s.points.length; i += 2) pts.push({ x: s.x + s.points[i], y: s.y + s.points[i + 1] })
    return pts
  })
}

/**
 * The writing's slant: the length-weighted mean lean of its near-vertical pieces (within 40°
 * of upright), as an angle (positive: tops to the right; y is down).
 */
export function measureSlant(strokes: readonly DrawShape[]): number {
  let sum = 0
  let weight = 0
  for (const pts of inkPoints(strokes)) {
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i].x - pts[i - 1].x
      const dy = pts[i].y - pts[i - 1].y
      const len = Math.hypot(dx, dy)
      if (len < 1e-6 || Math.abs(dy) < len * Math.cos((40 * Math.PI) / 180)) continue
      // Lean of an upright, going up: tops right = positive.
      const lean = Math.atan2(dy < 0 ? dx : -dx, Math.abs(dy))
      sum += lean * len
      weight += len
    }
  }
  return weight ? sum / weight : 0
}

/** The writing's geometry (see InkMetrics). `letters`: how many letters it is (to judge joining). */
export function measureInk(strokes: readonly DrawShape[], letters: number): InkMetrics {
  const all = inkPoints(strokes).flat()
  const xHeight = inkXHeight(strokes, 20)
  const ys = all.map((p) => p.y).sort((a, b) => a - b)
  // Capitals and ascenders: the tallest ink above the x-height band's middle (95th percentile).
  const top = ys[Math.floor(ys.length * 0.03)] ?? 0
  const mid = ys[Math.floor(ys.length * 0.5)] ?? 0
  const capRatio = xHeight > 0 ? Math.max(1, (mid - top + xHeight / 2) / xHeight) : 1.4
  const boxes = inkPoints(strokes)
    .filter((p) => p.length)
    .map((p) => ({ x0: Math.min(...p.map((q) => q.x)), x1: Math.max(...p.map((q) => q.x)) }))
  const gaps: number[] = []
  for (let i = 1; i < boxes.length; i++) gaps.push(Math.max(0, boxes[i].x0 - boxes[i - 1].x1))
  gaps.sort((a, b) => a - b)
  return {
    slant: measureSlant(strokes),
    xHeight,
    capRatio: Math.min(3, capRatio),
    strokeGap: xHeight > 0 && gaps.length ? gaps[Math.floor(gaps.length / 2)] / xHeight : 0,
    strokesPerLetter: letters > 0 ? strokes.length / letters : 1,
  }
}

/** Copies of the strokes sheared upright (undoing `slant`) about their middle height. */
export function deslanted(strokes: readonly DrawShape[], slant: number): DrawShape[] {
  if (!slant) return [...strokes]
  const ys = inkPoints(strokes).flat().map((p) => p.y)
  const cy = ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : 0
  const k = Math.tan(slant)
  return strokes.map((s) => {
    const points: number[] = []
    for (let i = 0; i + 1 < s.points.length; i += 2) {
      const x = s.x + s.points[i]
      const y = s.y + s.points[i + 1]
      // Above the middle (y < cy) moves left by the lean; below, right.
      points.push(x + (y - cy) * k, y)
    }
    return { ...s, x: 0, y: 0, points }
  })
}

// ---------- text: errors and confusions ----------

const norm = (t: string) => t.replace(/\s+/g, ' ').trim()

/** Edit operations turning `a` into `b`: equal runs and changed chunks (`from` in a → `to` in b). */
export function alignChunks(a: string, b: string): { from: string; to: string }[] {
  const A = [...a]
  const B = [...b]
  const n = A.length
  const m = B.length
  const d = Array.from({ length: n + 1 }, (_, i) => {
    const row = new Uint16Array(m + 1)
    row[0] = i
    return row
  })
  for (let j = 0; j <= m; j++) d[0][j] = j
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (A[i - 1] === B[j - 1] ? 0 : 1))
  // Walk back, gathering the changed stretches between equal letters.
  const chunks: { from: string; to: string }[] = []
  let from = ''
  let to = ''
  let i = n
  let j = m
  const flush = () => {
    if (from || to) chunks.push({ from, to })
    from = ''
    to = ''
  }
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && A[i - 1] === B[j - 1] && d[i][j] === d[i - 1][j - 1]) {
      flush()
      i--
      j--
    } else if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + 1) {
      from = A[i - 1] + from
      to = B[j - 1] + to
      i--
      j--
    } else if (i > 0 && d[i][j] === d[i - 1][j] + 1) {
      from = A[i - 1] + from
      i--
    } else {
      to = B[j - 1] + to
      j--
    }
  }
  flush()
  return chunks.reverse()
}

/** Characters wrong in `read` against `truth`, as a share of the truth's length (0 = perfect). */
export function errorRate(truth: string, read: string): number {
  const t = norm(truth)
  const r = norm(read)
  if (!t.length) return r.length ? 1 : 0
  const changed = alignChunks(r, t).reduce((a, c) => a + Math.max([...c.from].length, [...c.to].length), 0)
  return Math.min(1, changed / [...t].length)
}

/**
 * The misreadings in `read` against what was written (`truth`), as small pairs (up to 3
 * letters each side; spaces and longer mix-ups aren't letter shapes, they're left out).
 */
export function confusionsIn(truth: string, read: string): { read: string; meant: string }[] {
  return alignChunks(norm(read), norm(truth))
    .filter((c) => c.from && c.to && [...c.from].length <= 3 && [...c.to].length <= 3 && !/\s/.test(c.from + c.to))
    .map((c) => ({ read: c.from, meant: c.to }))
}

/** Add pairs to a confusion table (counted; most frequent first). */
export function addConfusions(table: readonly Confusion[], pairs: readonly { read: string; meant: string }[]): Confusion[] {
  const map = new Map(table.map((c) => [`${c.read}\u0000${c.meant}`, { ...c }]))
  for (const p of pairs) {
    const key = `${p.read}\u0000${p.meant}`
    const c = map.get(key)
    if (c) c.count++
    else map.set(key, { ...p, count: 1 })
  }
  return [...map.values()].sort((a, b) => b.count - a.count)
}

export const lexiconOf = (texts: readonly string[]) =>
  [...new Set(texts.flatMap((t) => t.toLowerCase().match(/[\p{L}]{2,}/gu) ?? []))].sort()

/**
 * Pick among the recogniser's candidates for a line (best first): its first choice, unless
 * another one differs from it exactly by your known misreadings (it has what you meant where
 * the first has what's misread) or has more of your words, by enough to outweigh being ranked
 * lower. Only ever one of the recogniser's own readings: never made-up text.
 */
export function rerank(candidates: readonly string[], profile: Pick<HandwritingProfile, 'confusions' | 'lexicon'> | null): string {
  const top = candidates[0] ?? ''
  if (!profile || candidates.length < 2 || (!profile.confusions.length && !profile.lexicon.length)) return top
  const pairs = new Map(profile.confusions.map((c) => [`${c.read}\u0000${c.meant}`, c.count]))
  const words = new Set(profile.lexicon)
  const known = (t: string) => (t.toLowerCase().match(/[\p{L}]{2,}/gu) ?? []).filter((w) => words.has(w)).length
  const topKnown = known(top)
  let best = top
  let bestScore = 0
  candidates.slice(1, 6).forEach((c, k) => {
    const changes = alignChunks(top, c)
    if (!changes.length) return
    let score = -(k + 1) // lower in the recogniser's list
    for (const ch of changes) {
      const n = pairs.get(`${ch.from}\u0000${ch.to}`)
      // A known misreading of yours: the more often, the stronger (up to 3).
      if (n) score += 0.8 * Math.min(3, n) + 0.2
      else score -= 0.3 // a change you're not known for
    }
    // More of your own words: enough to beat the next candidate down, not one further down.
    score += 1.5 * (known(c) - topKnown)
    if (score > bestScore) {
      bestScore = score
      best = c
    }
  })
  return best
}

// ---------- the profile in use, and storage ----------

let active: HandwritingProfile = emptyProfile()
const listeners = new Set<() => void>()
const KEY = 'profile'

export const activeProfile = () => active
export function onProfileChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
function setActive(p: HandwritingProfile) {
  active = p
  for (const l of listeners) l()
}

export async function loadProfile() {
  try {
    const p = await idb.get<HandwritingProfile & { id: string }>(STORES.handwriting, KEY)
    if (p) setActive({ ...emptyProfile(), ...p })
  } catch {
    /* none yet, or no storage */
  }
}

export async function saveProfile(p: HandwritingProfile) {
  const next = { ...p, updated: Date.now() }
  await idb.put(STORES.handwriting, { id: KEY, ...next })
  setActive(next)
}

export async function resetProfile() {
  await idb.delete(STORES.handwriting, KEY)
  setActive(emptyProfile())
}

/** Is there anything learnt to use? */
export const profileTrained = (p: HandwritingProfile) => !!p.metrics
