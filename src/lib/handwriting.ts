import { Capacitor, registerPlugin } from '@capacitor/core'
import { inkCoreY, inkXHeight, type DrawShape, type Shape } from '../canvas'
import { activeProfile, deslanted, profileTrained, rerank, type HandwritingProfile } from './handwritingProfile'

/*
 * Handwriting recognition for pen strokes, on the device:
 *  - in the Android app, Google ML Kit Digital Ink Recognition (native plugin "Handwriting",
 *    android/.../HandwritingPlugin.java). Its model for a language is downloaded once (about
 *    20 MB, needs internet that one time), then recognition works offline;
 *  - in a browser that has it, the Handwriting Recognition API (Chromium, ChromeOS mostly).
 * Strokes are split into lines first and each line recognised separately.
 */

interface NativeHandwriting {
  recognize(options: { strokes: number[][]; language: string; width: number; height: number; preContext: string }): Promise<{ candidates: string[]; scores?: number[] }>
}
const Native = registerPlugin<NativeHandwriting>('Handwriting')

/** Both English and Russian: each line is read in both and the more confident reading wins. */
export const AUTO = 'auto:en+ru'

/** Languages offered (ML Kit tags). Every handwritten font in the app covers these scripts. */
export const HANDWRITING_LANGUAGES = [
  { id: AUTO, label: 'English + Русский' },
  { id: 'en-US', label: 'English' },
  { id: 'ru', label: 'Русский' },
  { id: 'uk', label: 'Українська' },
  { id: 'de', label: 'Deutsch' },
  { id: 'fr', label: 'Français' },
  { id: 'es', label: 'Español' },
] as const

const LANGUAGE_KEY = 'conceptflow:handwriting-language'

/** The language last used, else the device's (when offered), else English. */
export function preferredHandwritingLanguage(): string {
  try {
    const saved = localStorage.getItem(LANGUAGE_KEY)
    if (saved && HANDWRITING_LANGUAGES.some((l) => l.id === saved)) return saved
  } catch {
    /* no storage */
  }
  // Russian/English speakers often write in both: read both by default.
  const device = (navigator.language || 'en').toLowerCase()
  if (device.startsWith('ru') || device.startsWith('en')) return AUTO
  return HANDWRITING_LANGUAGES.find((l) => l.id !== AUTO && device.startsWith(l.id.slice(0, 2)))?.id ?? AUTO
}

export function rememberHandwritingLanguage(id: string) {
  try {
    localStorage.setItem(LANGUAGE_KEY, id)
  } catch {
    /* no storage */
  }
}

const hasWebApi = () => typeof navigator !== 'undefined' && 'createHandwritingRecognizer' in navigator

/** Can handwriting be recognised here at all? */
export const handwritingAvailable = () => (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') || hasWebApi()

/**
 * Pen strokes as the recogniser expects them: [x0, y0, t0, x1, y1, t1, …] per stroke, in the
 * order they were written. Strokes don't record time, so it's reconstructed: the pen moves at
 * a steady handwriting pace (about a letter's height every 150 ms), lifts for a moment between
 * strokes and a little longer between words. Recognisers read writing dynamics from time;
 * evenly spaced fake samples (the old way) made fast and slow parts of a letter look alike.
 */
export function inkArrays(strokes: readonly DrawShape[], bounds: (s: Shape) => { x: number; y: number; w: number; h: number }): number[][] {
  const heights = strokes.map((s) => bounds(s).h).sort((a, b) => a - b)
  const letter = Math.max(1, heights[Math.floor(heights.length / 2)] ?? 1)
  const speed = letter / 150 // page units per ms
  let t = 0
  let prevRight = -Infinity
  return strokes.map((s) => {
    const b = bounds(s)
    // Pen up: longer before a stroke that starts well right of what came before (a new word).
    t += b.x - prevRight > letter * 0.6 ? 320 : 120
    prevRight = Math.max(prevRight, b.x + b.w)
    const out: number[] = []
    let px = s.x + s.points[0]
    let py = s.y + s.points[1]
    for (let i = 0; i < s.points.length; i += 2) {
      const x = s.x + s.points[i]
      const y = s.y + s.points[i + 1]
      t += Math.hypot(x - px, y - py) / speed
      out.push(x, y, Math.round(t))
      px = x
      py = y
    }
    t += 1
    return out
  })
}

// ---------- writing at an angle ----------

type Bounds = (s: Shape) => { x: number; y: number; w: number; h: number }

/** Ink of the strokes, as points evenly spaced along each stroke (`step` apart). */
function inkSamples(strokes: readonly DrawShape[], step: number): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = []
  for (const s of strokes) {
    let px = s.x + s.points[0]
    let py = s.y + s.points[1]
    out.push({ x: px, y: py })
    let carry = 0
    for (let i = 2; i < s.points.length; i += 2) {
      const x = s.x + s.points[i]
      const y = s.y + s.points[i + 1]
      const len = Math.hypot(x - px, y - py)
      let t = step - carry
      while (t <= len) {
        out.push({ x: px + ((x - px) * t) / len, y: py + ((y - py) * t) / len })
        t += step
      }
      carry = len - (t - step)
      px = x
      py = y
    }
  }
  return out
}

/** Typical size of a written mark: median of the strokes' smaller side, robust to rotation. */
function markSize(strokes: readonly DrawShape[], bounds: Bounds) {
  const sizes = strokes.map((s) => {
    const b = bounds(s)
    return Math.max(Math.min(b.w, b.h), Math.max(b.w, b.h) * 0.35)
  })
  sizes.sort((a, b) => a - b)
  return Math.max(1, sizes[Math.floor(sizes.length / 2)] ?? 1)
}

/**
 * The angle (radians) of the writing's lines: 0 = level, positive = rising to the right… on
 * screen, y down: positive turns clockwise. Found by projection: for each candidate angle the
 * ink is projected across the lines; at the right angle it piles up in sharp bands (one per
 * line of writing), at wrong ones it smears out. Works for single words and for paragraphs,
 * from -70° to 70°.
 */
export function writingAngle(strokes: readonly DrawShape[], bounds: Bounds): number {
  if (!strokes.length) return 0
  const size = markSize(strokes, bounds)
  let pts = inkSamples(strokes, size / 4)
  if (pts.length > 3000) pts = pts.filter((_, i) => i % Math.ceil(pts.length / 3000) === 0)
  if (pts.length < 4) return 0
  const bin = size / 3
  const score = (a: number) => {
    const sn = Math.sin(a)
    const cs = Math.cos(a)
    const counts = new Map<number, number>()
    for (const q of pts) {
      const k = Math.floor((-q.x * sn + q.y * cs) / bin)
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    let sum = 0
    for (const c of counts.values()) sum += c * c
    // A whisker of preference for level writing, so near-ties stay level.
    return (sum / (pts.length * pts.length)) * (1 - 0.0006 * Math.abs((a * 180) / Math.PI))
  }
  let best = 0
  let bestScore = score(0)
  for (let deg = -70; deg <= 70; deg += 2) {
    const a = (deg * Math.PI) / 180
    const sc = score(a)
    if (sc > bestScore) {
      best = a
      bestScore = sc
    }
  }
  for (let d = -2; d <= 2; d += 0.25) {
    const a = best + (d * Math.PI) / 180
    const sc = score(a)
    if (sc > bestScore) {
      best = a
      bestScore = sc
    }
  }
  // Level unless clearly better and clearly tilted: letters with tall stems and tails ("Т",
  // "у", "р", "й") make level writing look slightly tilted to the measure, and turning it by
  // a few degrees only harms recognition and puts the text askew.
  if (bestScore < score(0) * 1.06 || Math.abs(best) < (MIN_TILT_DEG * Math.PI) / 180) return 0
  return best
}

/** Writing tilted less than this (degrees) counts as level: neither turned nor shown turned. */
export const MIN_TILT_DEG = 8

/** Copies of the strokes turned by `angle` about `c` (absolute points, so x = y = 0). */
function turned(strokes: readonly DrawShape[], angle: number, c: { x: number; y: number }): DrawShape[] {
  if (!angle) return [...strokes]
  const cs = Math.cos(angle)
  const sn = Math.sin(angle)
  return strokes.map((s) => {
    const points: number[] = []
    for (let i = 0; i < s.points.length; i += 2) {
      const x = s.x + s.points[i] - c.x
      const y = s.y + s.points[i + 1] - c.y
      points.push(c.x + x * cs - y * sn, c.y + x * sn + y * cs)
    }
    return { ...s, x: 0, y: 0, points }
  })
}

/** Centre of the strokes' ink. */
function inkCentre(strokes: readonly DrawShape[], bounds: Bounds) {
  const bs = strokes.map(bounds)
  const x0 = Math.min(...bs.map((b) => b.x))
  const y0 = Math.min(...bs.map((b) => b.y))
  const x1 = Math.max(...bs.map((b) => b.x + b.w))
  const y1 = Math.max(...bs.map((b) => b.y + b.h))
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }
}

/** The strokes turned level (writing at `angle` → horizontal). */
export function levelled(strokes: readonly DrawShape[], bounds: Bounds, angle = writingAngle(strokes, bounds)): DrawShape[] {
  return angle ? turned(strokes, -angle, inkCentre(strokes, bounds)) : [...strokes]
}

/**
 * One line, fine-tuned: what's left of a clear tilt (lines in a page are rarely parallel),
 * from the main direction of its ink.
 */
export function straightenLine(line: readonly DrawShape[], bounds: Bounds): DrawShape[] {
  const size = markSize(line, bounds)
  const pts = inkSamples(line, size / 4)
  if (pts.length < 6) return [...line]
  let out = [...line]
  // Remaining tilt: principal axis of the ink, for lines clearly wider than tall.
  const n = pts.length
  const mx = pts.reduce((a, q) => a + q.x, 0) / n
  const my = pts.reduce((a, q) => a + q.y, 0) / n
  let sxx = 0
  let syy = 0
  let sxy = 0
  for (const q of pts) {
    sxx += (q.x - mx) ** 2
    syy += (q.y - my) ** 2
    sxy += (q.x - mx) * (q.y - my)
  }
  const tilt = 0.5 * Math.atan2(2 * sxy, sxx - syy)
  if (sxx > syy * 6 && Math.abs(tilt) > (5 * Math.PI) / 180 && Math.abs(tilt) < (20 * Math.PI) / 180) {
    out = turned(out, -tilt, { x: mx, y: my })
  }
  // Slant is left alone here: the recogniser is trained on natural, slanted handwriting, and
  // shearing letters (a "у" tail, a "й" breve) changes their shapes. Only a personal profile
  // that showed it helps that person's writing straightens it (recognizeHandwriting).
  return out
}

/**
 * Strokes that aren't writing: long straight rules (underlines, strike-throughs, dividers),
 * judged against the writing's letter height. Left out of recognition; they'd come out as
 * stray "_" or "-".
 */
export function isRuleStroke(s: DrawShape, letter: number, bounds: (s: Shape) => { x: number; y: number; w: number; h: number }): boolean {
  const b = bounds(s)
  const n = s.points.length
  if (n < 4) return false
  const chord = Math.hypot(s.points[n - 2] - s.points[0], s.points[n - 1] - s.points[1])
  let len = 0
  for (let i = 2; i < n; i += 2) len += Math.hypot(s.points[i] - s.points[i - 2], s.points[i + 1] - s.points[i - 1])
  return chord > letter * 3 && len < chord * 1.08 && Math.min(b.w, b.h) < chord * 0.2
}

/**
 * Split strokes into lines of writing: strokes whose vertical extents overlap enough belong to
 * the same line. Lines come top to bottom; strokes in each line in writing order when `order`
 * is given, else left to right.
 */
export function splitLines(
  strokes: readonly DrawShape[],
  bounds: (s: Shape) => { x: number; y: number; w: number; h: number },
  order?: (s: DrawShape) => number,
): DrawShape[][] {
  type Item = { s: DrawShape; b: { x: number; y: number; w: number; h: number }; cy: number }
  const boxes = strokes.map((s) => bounds(s))
  const heights = boxes.map((b) => b.h).sort((a, b) => a - b)
  const letter = Math.max(1, heights[Math.floor(heights.length / 2)] ?? 1)
  // Each stroke's place is its body (where its ink is densest), not its box's middle: a «у»'s
  // or «д»'s tail, a «б»'s top or a capital's height don't move it toward another line.
  const items: Item[] = strokes.map((s, i) => {
    const b = boxes[i]
    return { s, b, cy: Math.max(b.h, b.w) < letter * 0.45 ? b.y + b.h / 2 : inkCoreY(s, letter) }
  })
  // Dots, accents, a breve, commas (small) and flat strokes (a «Т»'s or «t»'s crossbar, a
  // dash) join the line nearest them afterwards, so they never start a "line" of their own:
  // a crossbar sits at its letter's top, not on the line's body.
  const small = (i: Item) => Math.max(i.b.w, i.b.h) < letter * 0.45 || i.b.h < letter * 0.3
  // A line is a group of strokes whose bodies lie close together: within about half a letter
  // of the line's middle (the median of its strokes' body middles). Tall capitals ("Т"), tails
  // below ("у", "д", "р") and ascenders keep their body on the line, while the next line down
  // is a whole line height away.
  const lines: { centres: number[]; mid: number; items: Item[] }[] = []
  const reach = letter * 0.6
  const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]
  const join = (l: (typeof lines)[number], it: Item) => {
    l.items.push(it)
    l.centres.push(it.cy)
    l.mid = median(l.centres)
  }
  const big = items.filter((i) => !small(i)).sort((a, b) => a.cy - b.cy)
  for (const it of big) {
    let best: (typeof lines)[number] | null = null
    for (const l of lines) if (Math.abs(it.cy - l.mid) <= reach && (!best || Math.abs(it.cy - l.mid) < Math.abs(it.cy - best.mid))) best = l
    if (best) join(best, it)
    else lines.push({ centres: [it.cy], mid: it.cy, items: [it] })
  }
  for (const it of items.filter(small)) {
    let best: (typeof lines)[number] | null = null
    for (const l of lines) {
      const top = Math.min(...l.items.map((q) => q.b.y))
      const bottom = Math.max(...l.items.map((q) => q.b.y + q.b.h))
      const gap = it.cy < top ? top - it.cy : it.cy > bottom ? it.cy - bottom : 0
      if (gap <= letter && (!best || Math.abs(it.cy - l.mid) < Math.abs(it.cy - best.mid))) best = l
    }
    if (best) best.items.push(it)
    else lines.push({ centres: [it.cy], mid: it.cy, items: [it] })
  }
  // Within a line: the order they were written when known (dots and crossbars come after
  // their letters, as the recogniser expects), else left to right.
  const within = order ? (a: Item, b: Item) => order(a.s) - order(b.s) : (a: Item, b: Item) => a.b.x - b.b.x
  return lines.sort((a, b) => a.mid - b.mid).map((l) => l.items.sort(within).map((i) => i.s))
}

interface Reading {
  text: string
  /** All the recogniser's readings, best first (`text` is the one chosen). */
  candidates?: string[]
  /** The recogniser's own score (lower = better), when it gives one. */
  score: number | null
}

async function readLine(
  ink: number[][],
  language: string,
  area: { w: number; h: number },
  preContext: string,
): Promise<Reading> {
  if (Capacitor.isNativePlatform()) {
    const { candidates, scores } = await Native.recognize({ strokes: ink, language, width: area.w, height: area.h, preContext })
    const sc = scores?.[0]
    return { text: candidates[0] ?? '', candidates, score: sc !== undefined && sc >= 0 ? sc : null }
  }
  // Web Handwriting Recognition API.
  const nav = navigator as unknown as {
    createHandwritingRecognizer(c: { languages: string[] }): Promise<{
      startDrawing(h?: object): { addStroke(s: unknown): void; getPrediction(): Promise<{ text: string }[]> }
      finish(): void
    }>
  }
  const HStroke = (globalThis as unknown as { HandwritingStroke: new () => { addPoint(p: { x: number; y: number; t: number }): void } }).HandwritingStroke
  const recognizer = await nav.createHandwritingRecognizer({ languages: [language.slice(0, 2)] })
  try {
    const drawing = recognizer.startDrawing({ recognitionType: 'text', textContext: preContext })
    for (const a of ink) {
      const st = new HStroke()
      for (let i = 0; i < a.length; i += 3) st.addPoint({ x: a[i], y: a[i + 1], t: a[i + 2] })
      drawing.addStroke(st)
    }
    const predictions = await drawing.getPrediction()
    return { text: predictions[0]?.text ?? '', candidates: predictions.map((p) => p.text), score: null }
  } finally {
    recognizer.finish()
  }
}

const CYRILLIC = /[\u0400-\u04ff]/g
const LATIN = /[a-z]/gi

/**
 * How plausible a reading is as text, when the recogniser gives no score: mostly letters of one
 * script, few stray symbols. Higher is better.
 */
export function plausibility(text: string): number {
  const t = text.replace(/\s+/g, '')
  if (!t) return -1
  const cyr = (t.match(CYRILLIC) ?? []).length
  const lat = (t.match(LATIN) ?? []).length
  const letters = cyr + lat
  const mixed = Math.min(cyr, lat) // both scripts in one line: usually a misreading
  const other = t.length - letters - (t.match(/[0-9.,!?;:'"()-]/g) ?? []).length
  // Capitals in the middle of a word ("ycnewHbIu"): the signature of reading one script's
  // letters as the other's.
  const flips = (text.match(/[a-z\u0430-\u044f][A-Z\u0410-\u042f]/g) ?? []).length
  return (letters - 2 * mixed - 2 * other - 2 * flips) / t.length
}

/**
 * The better of two readings of the same line (English and Russian): by the recogniser's
 * scores when both have one, else by plausibility; a tie goes to `prefer`.
 */
export function betterReading(a: Reading, b: Reading, prefer: 'a' | 'b' = 'a'): Reading {
  if (!a.text.trim()) return b
  if (!b.text.trim()) return a
  if (a.score !== null && b.score !== null && Math.abs(a.score - b.score) > 1e-6) return a.score < b.score ? a : b
  const pa = plausibility(a.text)
  const pb = plausibility(b.text)
  if (Math.abs(pa - pb) > 0.05) return pa > pb ? a : b
  return prefer === 'a' ? a : b
}

async function recognizeLine(
  strokes: DrawShape[],
  language: string,
  area: { w: number; h: number },
  preContext: string,
  bounds: (s: Shape) => { x: number; y: number; w: number; h: number },
  profile: HandwritingProfile | null,
): Promise<string> {
  const ink = inkArrays(strokes, bounds)
  // Your profile picks among the recogniser's own readings (your usual misreadings, your words).
  const choose = (r: Reading): Reading => ({ ...r, text: rerank(r.candidates?.length ? r.candidates : [r.text], profile) })
  if (language !== AUTO) return choose(await readLine(ink, language, area, preContext)).text
  // Both languages; the device's own goes first on a tie.
  const ruFirst = typeof navigator !== 'undefined' && /^(ru|uk|be)/i.test(navigator.language || '')
  const [en, ru] = await Promise.all([
    readLine(ink, 'en-US', area, preContext).catch(() => ({ text: '', score: null })),
    readLine(ink, 'ru', area, preContext).catch(() => ({ text: '', score: null })),
  ])
  return betterReading(choose(en), choose(ru), ruFirst ? 'b' : 'a').text
}

/**
 * The strokes that are writing: all but long straight rules (underlines, strike-throughs),
 * judged against the median stroke height. All of them if that would leave nothing.
 */
export function writingStrokes(strokes: readonly DrawShape[], bounds: (s: Shape) => { x: number; y: number; w: number; h: number }): DrawShape[] {
  const heights = strokes.map((s) => bounds(s).h).sort((a, b) => a - b)
  const letter = Math.max(1, heights[Math.floor(heights.length / 2)] ?? 1)
  const writing = strokes.filter((s) => !isRuleStroke(s, letter, bounds))
  return writing.length ? writing : [...strokes]
}

/** Tidy recognised text: single spaces, no space before punctuation. */
/**
 * The «Т»s (and «T»s) written in a line as a bar and a stem: a flat stroke lying across the top
 * of an upright one, centred on it. Their place along the line (0 left … 1 right) and whether
 * they're capitals (a stem well above the x-height). The recogniser sometimes reads such a
 * letter as two characters ("1" and "-"); see fixCrossbarLetters.
 */
export function crossbarTs(line: readonly DrawShape[], bounds: Bounds, xHeight: number): { at: number; capital: boolean }[] {
  const bs = line.map((s) => bounds(s))
  if (!bs.length) return []
  const left = Math.min(...bs.map((b) => b.x))
  const right = Math.max(...bs.map((b) => b.x + b.w))
  const span = Math.max(1, right - left)
  const out: { at: number; capital: boolean }[] = []
  bs.forEach((bar, i) => {
    // A bar: flat and wider than a dot.
    if (bar.h > bar.w * 0.35 || bar.w < xHeight * 0.4) return
    const barY = bar.y + bar.h / 2
    bs.forEach((stem, j) => {
      if (i === j || stem.h < Math.max(stem.w * 1.5, xHeight * 0.8)) return
      const cx = stem.x + stem.w / 2
      // Across its top (give or take), with the stem under the bar's middle part.
      const atTop = Math.abs(barY - stem.y) <= stem.h * 0.25
      const centred = cx >= bar.x + bar.w * 0.2 && cx <= bar.x + bar.w * 0.8
      if (atTop && centred) out.push({ at: (cx - left) / span, capital: stem.h >= xHeight * 1.3 })
    })
  })
  return out.sort((a, b) => a.at - b.at)
}

/**
 * A line's strokes with each crossbar (a «Т»'s or «t»'s bar, see crossbarTs) moved to just after
 * its stem: the recogniser takes the strokes in this order, and a bar added at the end of the
 * word would read as a separate dash there.
 */
export function crossbarsWithStems(line: readonly DrawShape[], bounds: Bounds, xHeight: number): DrawShape[] {
  const bs = line.map((s) => bounds(s))
  const barOf = new Map<number, number>() // stem index → bar index
  bs.forEach((bar, i) => {
    if (bar.h > bar.w * 0.35 || bar.w < xHeight * 0.4) return
    const barY = bar.y + bar.h / 2
    bs.forEach((stem, j) => {
      if (i === j || barOf.has(j) || [...barOf.values()].includes(i) || stem.h < Math.max(stem.w * 1.5, xHeight * 0.8)) return
      const cx = stem.x + stem.w / 2
      if (Math.abs(barY - stem.y) <= stem.h * 0.25 && cx >= bar.x + bar.w * 0.2 && cx <= bar.x + bar.w * 0.8) barOf.set(j, i)
    })
  })
  if (!barOf.size) return [...line]
  const bars = new Set(barOf.values())
  const out: DrawShape[] = []
  line.forEach((s, j) => {
    if (bars.has(j)) return
    out.push(s)
    const b = barOf.get(j)
    if (b !== undefined) out.push(line[b])
  })
  return out
}

/**
 * The recogniser's reading of a line, with each crossbar letter (`ts`, from crossbarTs) that it
 * split into a digit and a dash ("1-", "-1") or read as a stray "1", "I", "l", "|", "+" or "†"
 * set right: «Т»/«т» among Cyrillic, "T"/"t" among Latin. Matched by place along the line, so
 * a real "1" elsewhere (and every "1" when no crossbar letter was written) stays as it is.
 */
export function fixCrossbarLetters(text: string, ts: readonly { at: number; capital: boolean }[]): string {
  if (!ts.length || !text) return text
  const cyrillic = (text.match(CYRILLIC_ANY) ?? []).length >= (text.match(LATIN_ANY) ?? []).length
  // What a split or misread crossbar letter comes out as.
  const pairs = /1\s?[-–—_]|[-–—_]\s?1/g
  const singles = /[1Il|+†]/g
  const letter = cyrillic ? /[\u0400-\u04ff]/ : /[a-z]/i
  const found: { i: number; len: number }[] = []
  for (const m of text.matchAll(pairs)) found.push({ i: m.index!, len: m[0].length })
  for (const m of text.matchAll(singles)) {
    const i = m.index!
    if (found.some((f) => i >= f.i && i < f.i + f.len)) continue
    // A single stray character only between or beside letters (not in a number): "1уда", "Мо1".
    const prev = text[i - 1] ?? ''
    const next = text[i + 1] ?? ''
    if (/[0-9]/.test(prev) || /[0-9]/.test(next)) continue
    if (!letter.test(prev) && !letter.test(next)) continue
    // Latin "I" and "l" are real letters in Latin text.
    if (!cyrillic && /[Il]/.test(m[0])) continue
    found.push({ i, len: 1 })
  }
  if (!found.length) return text
  found.sort((a, b) => a.i - b.i)
  const used = new Set<number>()
  const swaps: { i: number; len: number; to: string }[] = []
  for (const t of ts) {
    // The candidate at about the same place along the line.
    let best = -1
    let bestD = Infinity
    found.forEach((f, k) => {
      if (used.has(k)) return
      const d = Math.abs((f.i + f.len / 2) / text.length - t.at)
      if (d < bestD) {
        bestD = d
        best = k
      }
    })
    if (best < 0 || bestD > 0.35) continue
    used.add(best)
    const f = found[best]
    swaps.push({ ...f, to: cyrillic ? (t.capital ? 'Т' : 'т') : t.capital ? 'T' : 't' })
  }
  let out = text
  for (const sw of swaps.sort((a, b) => b.i - a.i)) out = out.slice(0, sw.i) + sw.to + out.slice(sw.i + sw.len)
  return out
}
const CYRILLIC_ANY = /[\u0400-\u04ff]/g
const LATIN_ANY = /[a-z]/gi

/**
 * The writing area the recogniser is told about for a line (its ink `w` × `h`): never shorter
 * than AREA_PER_X_HEIGHT x-heights. The recogniser judges case by how much of the area a letter
 * fills; with the area just the ink's own box, a line of small letters (с, о, к, у, х…) fills it
 * like capitals and comes out in capitals, and a capital makes the small letters look smaller.
 */
export function writingArea(w: number, h: number, xHeight: number): { w: number; h: number } {
  return { w, h: Math.max(h, xHeight * AREA_PER_X_HEIGHT) }
}
/** A line's writing area is at least this many x-heights tall (room for capitals, tops and tails). */
export const AREA_PER_X_HEIGHT = 2.2

/** The x-height of the writing (all its lines, each measured on its own; the median). */
export function writingXHeight(strokes: readonly DrawShape[], bounds: Bounds): number {
  const heights = strokes.map((s) => bounds(s).h).sort((a, b) => a - b)
  const letter = Math.max(1, heights[Math.floor(heights.length / 2)] ?? 1)
  const perLine = splitLines(strokes, bounds).map((l) => inkXHeight(l, letter)).sort((a, b) => a - b)
  return perLine.length ? perLine[Math.floor(perLine.length / 2)] : letter
}

export const tidyText = (t: string) => t.replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim()

/**
 * Recognise handwritten pen strokes: one string per line of writing (top to bottom), at any
 * angle (see writingAngle) and slant. `order` gives each stroke's place in writing order (e.g. its index in the document) for
 * better accuracy. Underlines and other long straight rules are left out. Each line is read
 * with the text before it as context, which helps the language model with word choices.
 * Throws with a readable message when it can't (no recogniser, model download failed…).
 */
export async function recognizeHandwriting(
  strokes: readonly DrawShape[],
  language: string,
  bounds: (s: Shape) => { x: number; y: number; w: number; h: number },
  order?: (s: DrawShape) => number,
  /** The personal profile to adapt to (default: the one saved; null: none). */
  profile: HandwritingProfile | null = activeProfile(),
): Promise<string[]> {
  const personal = profile && profileTrained(profile) ? profile : null
  if (!handwritingAvailable()) throw new Error('Handwriting recognition isn’t available here (it works in the Android app).')
  const out: string[] = []
  // Writing at an angle is turned level first (and each line straightened and made upright):
  // the recogniser then always sees level writing. Turned copies keep their writing order.
  const writing = writingStrokes(strokes, bounds)
  const rank = new Map(writing.map((s, i) => [s, order ? order(s) : i]))
  const level = levelled(writing, bounds)
  level.forEach((c, i) => rank.set(c, rank.get(writing[i])!))
  const byRank = order ? (s: DrawShape) => rank.get(s) ?? 0 : undefined
  // The writing's x-height, over all of it: an all-capitals line among small writing is then
  // seen as capitals.
  const xh = writingXHeight(level, bounds)
  for (const raw of splitLines(level, bounds, byRank)) {
    // Your slant straightened first, if that read your calibration phrases better.
    const upright = personal?.deslant && personal.metrics ? deslanted(straightenLine(raw, bounds), personal.metrics.slant) : straightenLine(raw, bounds)
    const line = crossbarsWithStems(upright, bounds, xh)
    const bs = line.map(bounds)
    const w = Math.max(...bs.map((b) => b.x + b.w)) - Math.min(...bs.map((b) => b.x))
    const h = Math.max(...bs.map((b) => b.y + b.h)) - Math.min(...bs.map((b) => b.y))
    const before = out.join(' ').slice(-20)
    const read = tidyText(await recognizeLine(line, language, writingArea(w, h, xh), before, bounds, personal))
    out.push(fixCrossbarLetters(read, crossbarTs(line, bounds, xh)))
  }
  return out
}
