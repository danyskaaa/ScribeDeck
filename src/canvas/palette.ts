import type { NoteColor, SizeId } from './types'

/*
 * Colors, sizes and fonts. Shapes store palette *tokens*, never hex values, so the whole
 * canvas re-themes for dark mode and a custom slot's new color reaches every shape using it.
 */

export interface ResolvedColor {
  /** Strokes, text, solid fills. */
  solid: string
  /** Tinted fills. */
  semi: string
  /** Highlighter ink. */
  highlight: string
}

type Entry = [solid: string, semi: string, highlight: string]

const LIGHT: Record<string, Entry> = {
  black: ['#1d1d1d', '#e8e8e8', '#fddd00'],
  grey: ['#9fa8b2', '#eceef0', '#cbe7f1'],
  'light-violet': ['#e085f4', '#f5eafa', '#ff88ff'],
  violet: ['#ae3ec9', '#ecdcf2', '#c77cff'],
  blue: ['#4465e9', '#dce1f8', '#10acff'],
  'light-blue': ['#4ba1f1', '#ddedfa', '#00f4ff'],
  yellow: ['#f1ac4b', '#f9f0e6', '#fddd00'],
  orange: ['#e16919', '#f8e2d4', '#ffa500'],
  green: ['#099268', '#d3e9e3', '#00ffc8'],
  'light-green': ['#4cb05e', '#dbf0e0', '#65f641'],
  'light-red': ['#f87777', '#f4dadb', '#ff7fa3'],
  red: ['#e03131', '#f4dadb', '#ff636e'],
  white: ['#ffffff', '#f5f5f5', '#ffffff'],
}

const DARK: Record<string, Entry> = {
  black: ['#f2f2f2', '#2c3036', '#d2b700'],
  grey: ['#9398b0', '#33373c', '#9cb4cb'],
  'light-violet': ['#e599f7', '#383442', '#c400c7'],
  violet: ['#ae3ec9', '#342938', '#9e00ee'],
  blue: ['#4f72fc', '#262d40', '#0079d2'],
  'light-blue': ['#4dabf7', '#2a3642', '#00bdc8'],
  yellow: ['#ffc034', '#3b352b', '#d2b700'],
  orange: ['#f76707', '#3b2e27', '#d07a00'],
  green: ['#099268', '#253231', '#009774'],
  'light-green': ['#40c057', '#2a3830', '#00a000'],
  'light-red': ['#ff8787', '#3c2b2b', '#db005b'],
  red: ['#e03131', '#382726', '#de002c'],
  white: ['#f3f3f3', '#f5f5f5', '#ffffff'],
}

/** All palette tokens, in display order. */
export const COLOR_IDS = Object.keys(LIGHT)

/**
 * Four rarely used palette entries double as user-defined custom slots: when a slot has a
 * custom hex in the document, every shape using that token draws with it.
 */
export const CUSTOM_SLOTS = ['light-violet', 'light-blue', 'light-green', 'light-red'] as const
export type CustomSlot = (typeof CUSTOM_SLOTS)[number]
export const isCustomSlot = (c: string): c is CustomSlot => (CUSTOM_SLOTS as readonly string[]).includes(c)
export const STANDARD_COLORS = COLOR_IDS.filter((c) => !isCustomSlot(c))

export const CANVAS_BACKGROUND = { light: '#f9fafb', dark: '#101011' }
export const HEX_RE = /^#[0-9a-f]{6}$/i

/**
 * Highlighter ink: the picked colour itself (so changing the colour visibly changes the
 * highlighter), lifted a little toward white so dark colours still read as a highlight.
 */
const highlightInk = (solid: string, dark: boolean) => mix(solid, dark ? '#000000' : '#ffffff', dark ? 0.1 : 0.2)

/** A text box's text colour: its own, else its ink colour (theme-aware). */
export const textBoxColor = (s: { textColor?: string; style: { color: string } }, dark: boolean, custom: Record<string, string> = {}) =>
  s.textColor ?? resolveColor(s.style.color, dark, custom).solid

export function resolveColor(id: string, dark: boolean, custom: Record<string, string> = {}): ResolvedColor {
  const bg = dark ? CANVAS_BACKGROUND.dark : CANVAS_BACKGROUND.light
  const hex = custom[id] ?? (HEX_RE.test(id) ? id : undefined)
  if (hex) return { solid: hex, semi: mix(hex, bg, 0.82), highlight: highlightInk(hex, dark) }
  const [solid, semi] = (dark ? DARK : LIGHT)[id] ?? (dark ? DARK : LIGHT).black
  return { solid, semi, highlight: highlightInk(solid, dark) }
}

// ---------- sizes & fonts ----------

export const STROKE_WIDTHS: Record<SizeId, number> = { s: 2, m: 3.5, l: 5, xl: 10 }
export const HIGHLIGHT_WIDTHS: Record<SizeId, number> = { s: 12, m: 18, l: 26, xl: 44 }
export const FONT_SIZES: Record<SizeId, number> = { s: 18, m: 24, l: 36, xl: 44 }
export const FONT_FAMILY = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
export const LINE_HEIGHT = 1.3

/** Range of the continuous thickness slider (stroke width, page units). */
export const STROKE_MIN = 1
export const STROKE_MAX = 160

/**
 * The thickness slider is logarithmic: its position (0–1) maps to STROKE_MIN…STROKE_MAX so
 * fine sizes keep fine control while very thick brushes are still in reach.
 */
export const strokeFromSlider = (t: number) => {
  const w = STROKE_MIN * (STROKE_MAX / STROKE_MIN) ** Math.min(1, Math.max(0, t))
  return w < 10 ? Math.round(w * 2) / 2 : Math.round(w)
}
export const sliderFromStroke = (w: number) =>
  Math.log(Math.min(STROKE_MAX, Math.max(STROKE_MIN, w)) / STROKE_MIN) / Math.log(STROKE_MAX / STROKE_MIN)

/** Stroke width for a style size (preset step or exact width). */
export const strokeWidthFor = (size: SizeId | number) => (typeof size === 'number' ? size : STROKE_WIDTHS[size] ?? 3.5)
/** Highlighter width grows with the same control, but much wider (linear past 30, so it never jumps). */
export const highlightWidthFor = (size: SizeId | number) =>
  typeof size === 'number' ? (size <= 30 ? 6 + size * 3.5 : size * 3.7) : HIGHLIGHT_WIDTHS[size] ?? 18
/** The style size that gives highlighter width `w` (inverse of highlightWidthFor, for scaling). */
export const highlightSizeFor = (w: number) => (w > 111 ? w / 3.7 : Math.max(0.05, (w - 6) / 3.5))
/** Font size for new text, from the same control (capped: huge brushes don't mean huge text). */
export const fontSizeFor = (size: SizeId | number) =>
  typeof size === 'number' ? Math.min(96, Math.round(14 + size * 2.2)) : FONT_SIZES[size] ?? 24

// ---------- fonts ----------

/**
 * Text fonts. The handwritten ones are bundled (Fontsource, see main.tsx), so they work offline
 * in the Android app, and every one of them covers both Latin and Cyrillic.
 */
export const FONTS = [
  { id: 'caveat', label: 'Caveat', family: '"Caveat"' },
  { id: 'marck', label: 'Marck Script', family: '"Marck Script"' },
  { id: 'bad-script', label: 'Bad Script', family: '"Bad Script"' },
  { id: 'neucha', label: 'Neucha', family: '"Neucha"' },
  { id: 'amatic', label: 'Amatic SC', family: '"Amatic SC"' },
  { id: 'great-vibes', label: 'Great Vibes', family: '"Great Vibes"' },
  { id: 'pacifico', label: 'Pacifico', family: '"Pacifico"' },
  { id: 'comforter-brush', label: 'Comforter Brush', family: '"Comforter Brush"' },
].map((f) => ({ ...f, family: `${f.family}, ${FONT_FAMILY}` }))
/** Font for new text and sticky notes. */
export const DEFAULT_FONT = 'caveat'

/**
 * Fonts added on this device (imported files, handwriting fonts made in the app: lib/fonts.ts
 * registers them here). Characters a font lacks fall back to the system sans-serif.
 */
const extraFonts = new Map<string, { label: string; family: string }>()
export function registerExtraFont(id: string, label: string, cssName: string) {
  extraFonts.set(id, { label, family: `"${cssName}", ${FONT_FAMILY}` })
}
export function unregisterExtraFont(id: string) {
  extraFonts.delete(id)
}
export const fontFamilyFor = (id?: string) => (id && extraFonts.get(id)?.family) || (FONTS.find((f) => f.id === id)?.family ?? FONT_FAMILY)

// ---------- sticky notes ----------

interface NoteSwatch {
  fill: string
  text: string
}

const NOTE_PALETTE: Record<NoteColor, { label: string; light: NoteSwatch; dark: NoteSwatch }> = {
  yellow: { label: 'Yellow', light: { fill: '#fdf0a6', text: '#3b3305' }, dark: { fill: '#5a4d14', text: '#fbf1c7' } },
  green: { label: 'Pastel green', light: { fill: '#cdeec8', text: '#16351a' }, dark: { fill: '#244a2b', text: '#dcf5d8' } },
  pink: { label: 'Pink', light: { fill: '#f9cfe0', text: '#4a1a2f' }, dark: { fill: '#5b2a40', text: '#fbdde9' } },
  blue: { label: 'Blue', light: { fill: '#cae3fb', text: '#12304f' }, dark: { fill: '#1f3d5e', text: '#d9eafc' } },
  purple: { label: 'Lavender', light: { fill: '#e2d7fb', text: '#2c1d55' }, dark: { fill: '#3d3062', text: '#e9e1fc' } },
  orange: { label: 'Peach', light: { fill: '#fddab6', text: '#4a2a0c' }, dark: { fill: '#5e3c1c', text: '#fde5cc' } },
  graphite: { label: 'Graphite', light: { fill: '#3e4450', text: '#f2f4f7' }, dark: { fill: '#2a2f37', text: '#e9ecf1' } },
  ink: { label: 'Ink', light: { fill: '#1d2a40', text: '#e6eefb' }, dark: { fill: '#16202f', text: '#d8e3f5' } },
}

/**
 * Sticky notes look like real paper in both themes: always the solid light swatch. (The
 * darker tints read as "semi-transparent" on a dark canvas.) `dark` is kept for callers.
 */
export const getNoteSwatch = (color: NoteColor, _dark?: boolean): NoteSwatch => (NOTE_PALETTE[color] ?? NOTE_PALETTE.yellow).light
/** Default push-pin colour. */
export const DEFAULT_PIN_COLOR = '#e5484d'
/** Push-pin colours offered (the colour wheel gives any other). */
export const PIN_COLORS = ['#e5484d', '#3b82f6', '#22a559', '#f5b302', '#8b5cf6', '#2b2b2b']

/** Readable text on a background: dark on light colours, light on dark ones. */
export function textOn(hex: string): string {
  const [r, g, b] = hexToRgb(hex)
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
  return lum > 0.55 ? mix(hex, '#000000', 0.78) : mix(hex, '#ffffff', 0.85)
}

/** A sticker's paper and text colours: its custom paper colour, else its palette colour. */
export function noteSwatchOf(s: { noteColor: NoteColor; paperColor?: string }): NoteSwatch {
  if (s.paperColor && HEX_RE.test(s.paperColor)) return { fill: s.paperColor, text: textOn(s.paperColor) }
  return getNoteSwatch(s.noteColor)
}

export const getNoteColorLabel = (color: NoteColor) => NOTE_PALETTE[color]?.label ?? color

// ---------- color math ----------

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1, 7), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function rgbToHex(r: number, g: number, b: number): string {
  return '#' + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')
}

/** Mix `a` toward `b` by `t` (0 = a, 1 = b). */
export function mix(a: string, b: string, t: number): string {
  const [ar, ag, ab] = hexToRgb(a)
  const [br, bg, bb] = hexToRgb(b)
  return rgbToHex(ar + (br - ar) * t, ag + (bg - ag) * t, ab + (bb - ab) * t)
}
