/*
 * The handwriting font creator's character set and its metrics (font units, 1000 per em, y up).
 */

export interface GlyphGroup {
  id: string
  label: string
  chars: string[]
}

const range = (from: string, to: string) => {
  const out: string[] = []
  for (let c = from.codePointAt(0)!; c <= to.codePointAt(0)!; c++) out.push(String.fromCodePoint(c))
  return out
}
/** А–Я with Ё in its place (after Е), and the same for the small letters. */
const withYo = (letters: string[], e: string, yo: string) => letters.flatMap((c) => (c === e ? [c, yo] : [c]))

export const GLYPH_GROUPS: GlyphGroup[] = [
  { id: 'cyr-upper', label: 'А–Я', chars: withYo(range('А', 'Я'), 'Е', 'Ё') },
  { id: 'cyr-lower', label: 'а–я', chars: withYo(range('а', 'я'), 'е', 'ё') },
  { id: 'lat-upper', label: 'A–Z', chars: range('A', 'Z') },
  { id: 'lat-lower', label: 'a–z', chars: range('a', 'z') },
  { id: 'digits', label: '0–9', chars: range('0', '9') },
  { id: 'punct', label: '.,!?', chars: [...'.,!?-—:;()"\'«»+*/=%@#'] },
]

/** Every character, in the order the wizard goes through them. */
export const GLYPH_CHARS: string[] = GLYPH_GROUPS.flatMap((g) => g.chars)

/** Font metrics: the guide lines on the drawing pad are these. */
export const METRICS = {
  unitsPerEm: 1000,
  ascender: 800,
  capHeight: 700,
  xHeight: 480,
  baseline: 0,
  descender: -220,
  /** The drawing pad shows this range (top, bottom) and is this wide. */
  padTop: 950,
  padBottom: -300,
  padWidth: 1100,
  /** Space either side of a glyph's ink, and the width of a space. */
  sideBearing: 60,
  spaceWidth: 320,
}

/** A stroke drawn on the pad: points (x, y pairs) and the ink's width at each, in font units. */
export interface GlyphStroke {
  points: number[]
  widths: number[]
}
