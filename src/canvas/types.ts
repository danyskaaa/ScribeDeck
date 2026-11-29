import type { Vec } from './math'

/**
 * The document model. Shapes are immutable plain objects: every change produces a new object.
 * That makes undo/redo a matter of keeping old references, lets caches key on object identity
 * (WeakMap), and serialises to JSON as-is.
 *
 * Every shape has an origin (x, y) in page coordinates; its geometry is relative to it, so
 * moving a shape only touches x and y.
 */
export type ShapeId = string

/** A palette token (see palette.ts), e.g. 'black', 'blue', or a custom slot. */
export type ColorId = string
export type SizeId = 's' | 'm' | 'l' | 'xl'
export type DashStyle = 'draw' | 'solid' | 'dashed' | 'dotted'
export type FillStyle = 'none' | 'semi' | 'solid' | 'pattern'

export interface ShapeStyle {
  color: ColorId
  /** A preset step, or an exact stroke width in page units (from the thickness slider). */
  size: SizeId | number
  dash: DashStyle
  fill: FillStyle
  /** 0–1 */
  opacity: number
}

export const GEO_KINDS = [
  'rectangle', 'ellipse', 'triangle', 'diamond', 'oval',
  'pentagon', 'hexagon', 'octagon', 'star', 'heart',
  'rhombus', 'rhombus-2', 'trapezoid', 'cloud', 'x-box',
  'check-box', 'arrow-left', 'arrow-up', 'arrow-down', 'arrow-right',
] as const
export type GeoKind = (typeof GEO_KINDS)[number]

export const NOTE_COLORS = ['yellow', 'green', 'pink', 'blue', 'purple', 'orange', 'graphite', 'ink'] as const
export type NoteColor = (typeof NOTE_COLORS)[number]

interface ShapeBase {
  id: ShapeId
  x: number
  y: number
  style: ShapeStyle
  /**
   * Shapes sharing a group id form a group: selecting any of them selects all of them, so they
   * move, resize, copy and delete as one. Absent = not grouped.
   */
  groupId?: string
}

/** Freehand stroke (pen) or highlighter. `points` is [x0, y0, x1, y1, …] relative to (x, y). */
export interface DrawShape extends ShapeBase {
  type: 'draw' | 'highlight'
  points: number[]
  /**
   * Pen pressure (0–1) at each point (one per x/y pair), for strokes drawn with a
   * pressure-sensitive stylus: the line is thinner where it was pressed lightly and thicker
   * where pressed hard. Absent = an even line.
   */
  pressures?: number[]
  /**
   * An exact vector path (straight segments, corners kept), not freehand ink: what's left of a
   * shape's outline or a line after the eraser cut it. Drawn without smoothing.
   */
  vector?: boolean
  /**
   * Drawn with the Chalk brush: the pen's stroke exactly (same smoothing, pressure, width,
   * opacity), drawn with a dry, grainy chalk texture (draw.ts: chalkInk).
   */
  chalk?: boolean
}

/**
 * Mirrored left↔right / top↔bottom, in the object's own frame (before its `rotation`): a
 * shape's outline, a text block's or note's content, an image.
 */
interface Mirrorable {
  flipX?: boolean
  flipY?: boolean
}

/** Box-shaped shapes: everything with a width and a height. */
/**
 * What the brush eraser took out of an object it can't cut into pieces (text, stickers, text
 * boxes, pictures, videos, cards): areas in its own frame, as fractions of its width and height
 * (polygons: [polygon][ring][point] = [x, y]; first ring outer, others holes). See mask.ts.
 */
export type EraseMask = [number, number][][][]

interface BoxBase extends ShapeBase, Mirrorable {
  w: number
  h: number
  /** Radians, clockwise, about the box centre. Absent = 0. */
  rotation?: number
  /** Brush-erased areas (HTML objects: stickers, pictures…). Absent = none. */
  erased?: EraseMask
}

/** Optional text formatting (text shapes and sticky notes). */
export interface TextFormat {
  /** Font id (see FONTS in palette.ts); absent or unknown = the system sans-serif. */
  font?: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
}

/**
 * Text inside a geometric shape or sticky note: always centred, auto-sized to fit the shape.
 * `textScale` makes it bigger or smaller relative to that automatic size.
 */
export interface FittedText extends TextFormat {
  text?: string
  /** Multiplier on the automatic size (0.4–2.5); absent = 1. */
  textScale?: number
  /** '#rrggbb'; absent = automatic (shape colour, or a contrasting colour on a solid fill). */
  textColor?: string
}

export interface GeoShape extends BoxBase, FittedText {
  type: 'geo'
  geo: GeoKind
  /** Fill colour (palette token or '#rrggbb'); absent = the outline colour. Used when `style.fill` isn't 'none'. */
  fillColor?: ColorId
  /** Drawn with the highlighter (snapped from a highlighter stroke): translucent, wide ink. */
  highlighter?: boolean
  /** No outline at all (only its fill and text show). */
  noStroke?: boolean
  /**
   * A handwritten checklist box (a small box drawn next to handwriting): 'done' shows a tick
   * and dims + strikes through the handwriting on its line. See checklist.ts.
   */
  checklist?: 'open' | 'done'
  /**
   * A checklist item's own area (dragged out right after its box snapped), relative to the
   * box's x, y: the writing inside it is the item's. Absent = worked out from the line beside
   * the box and the lines continuing it.
   */
  checklistZone?: { x: number; y: number; w: number; h: number }
  /** Stars: how many points (4–12). Absent = 5. */
  starPoints?: number
  /** Rounded corners (polygon kinds): fillet radius in page units. Absent/0 = sharp corners. */
  cornerRadius?: number
  /**
   * Corners rounded one by one: a radius per corner of the unrounded outline (in its vertex
   * order), overriding `cornerRadius`. Absent = every corner uses `cornerRadius`.
   */
  cornerRadii?: number[]
  /** The outline's own opacity (0–1), on top of `style.opacity`. Absent = 1. */
  lineOpacity?: number
  /** The fill's own opacity (0–1), on top of `style.opacity`. Absent = 1. */
  fillOpacity?: number
}

/**
 * Line or arrow from (x, y) to (x, y) + end. `bend` curves it: the curve's midpoint sits that
 * far from the straight line's midpoint, to the left of the start→end direction (negative =
 * right). The curve is a quadratic through both ends and that midpoint.
 */
export interface LinearShape extends ShapeBase {
  type: 'line' | 'arrow'
  end: Vec
  bend?: number
  /** Drawn with the highlighter (snapped from a highlighter stroke): translucent, wide ink. */
  highlighter?: boolean
}

/**
 * A filled area made by the paint bucket: one or more closed rings (`points` holds them all,
 * [x0, y0, …] relative to (x, y); `breaks` are the indices in `points` where a new ring starts).
 * Filled even-odd, so inner rings are holes. Colour and opacity come from the style.
 */
export interface FillShape extends ShapeBase {
  type: 'fill'
  points: number[]
  breaks?: number[]
  /**
   * The region's edge drawn as a line in this colour (the style's width and line style): a
   * filled shape that the eraser has cut into keeps its outline this way, following the cut.
   * Absent = no outline (a paint-bucket fill).
   */
  outlineColor?: string
  /** The outline's own opacity (0–1), on top of `style.opacity`. Absent = 1. */
  lineOpacity?: number
  /** The fill's own opacity (0–1), on top of `style.opacity`. Absent = 1. */
  fillOpacity?: number
  /**
   * Filled the way the shape it was cut from was: tinted (a light shade of `style.color`) or
   * hatched (tinted with diagonal lines). Absent = solid `style.color` (a paint-bucket fill).
   */
  fillStyle?: 'semi' | 'pattern'
}

/**
 * Text on the canvas. Free-form text (`autoWidth`, what the text tool creates) has no box: it
 * grows with what's typed and only breaks lines at Enter. Otherwise it wraps to width `w`.
 * Its height always follows from the text.
 */
export interface TextShape extends ShapeBase, TextFormat, Mirrorable {
  type: 'text'
  /** Wrap width; ignored while `autoWidth` is set. */
  w: number
  autoWidth?: boolean
  /**
   * Checklist: per paragraph (text line ending at Enter), null/absent = plain line, false =
   * an empty checkbox in front of it, true = ticked (the line is struck through).
   */
  tasks?: (boolean | null)[]
  /** Bulleted or numbered list: a marker before every paragraph (checklist items keep their box). */
  list?: 'bullet' | 'number'
  /** Line alignment within the text block. Absent = left. */
  align?: 'left' | 'center' | 'right'
  text: string
  fontSize: number
  /** Radians, clockwise, about the text block's centre. Absent = 0. */
  rotation?: number
  /** Brush-erased areas (see EraseMask). Absent = none. */
  erased?: EraseMask
}

/** Sticky note with Markdown text (rendered as HTML). */
export interface NoteShape extends BoxBase, FittedText {
  type: 'note'
  text: string
  noteColor: NoteColor
  /** Custom paper colour (hex), overriding `noteColor`'s. Absent = the palette colour. */
  paperColor?: string
  /** Colour of the push-pin holding it (hex). Absent = the default red pin. */
  pinColor?: string
  /**
   * A text box (what the text tool makes): a sticker without the sticker. No paper, pin or
   * shadow; the text (in `style.color`, or `textColor`) starts at the top left, wraps and is
   * sized automatically to fill the frame, following it as the frame is resized.
   */
  bare?: boolean
  /** How its text lines up: left, centred or right. Absent = centred (a text box: left). */
  align?: 'left' | 'center' | 'right'
  /** The paper's texture: ruled lines, squares or dots. Absent = plain. */
  paperPattern?: 'lined' | 'grid' | 'dots'
  /** No push-pin. */
  noPin?: boolean
  /** Where the pin sits along the top edge. Absent = in the middle. */
  pinAt?: 'left' | 'right'
  /**
   * The paper's own opacity (0–1: its colour, texture, sheen and shadow; the text stays as it
   * is), on top of `style.opacity`. 0 = no paper at all, just the text. Absent = 1.
   */
  paperOpacity?: number
  /** The push-pin's own opacity (0–1), on top of `style.opacity`. Absent = 1. */
  pinOpacity?: number
  /** Legacy (text size is automatic now); kept so old documents load unchanged. */
  fontSize?: number
}

/** Image or video; `src` is a data URL, so documents are self-contained. */
export interface MediaShape extends BoxBase {
  type: 'image' | 'video'
  src: string
}

/** Live embed (YouTube, Figma, …) or a link card. */
export interface LinkShape extends BoxBase {
  type: 'embed' | 'bookmark'
  url: string
  /** Iframe URL for embeds. */
  embedUrl?: string
}

export type Shape = DrawShape | FillShape | GeoShape | LinearShape | TextShape | NoteShape | MediaShape | LinkShape
export type ShapeType = Shape['type']
export type BoxShape = GeoShape | NoteShape | MediaShape | LinkShape

/** Shapes rendered as HTML (in a layer under the canvas) rather than drawn on the canvas. */
export const HTML_SHAPE_TYPES: ReadonlySet<ShapeType> = new Set(['note', 'image', 'video', 'embed', 'bookmark'])
export type HtmlShape = NoteShape | MediaShape | LinkShape
export const isHtmlShape = (s: Shape): s is HtmlShape => HTML_SHAPE_TYPES.has(s.type)

export const isBoxShape = (s: Shape): s is BoxShape =>
  s.type === 'geo' || isHtmlShape(s)

/** Shapes that carry a `rotation` (box shapes and text). Paths bake rotation into their points. */
export type RotatableShape = BoxShape | TextShape
export const isRotatable = (s: Shape): s is RotatableShape => isBoxShape(s) || s.type === 'text'

export const NOTE_FONT_SIZE = 16

/** Document-level settings that live in the document (saved, undoable). */
export interface DocMeta {
  /** Custom palette slot → '#rrggbb'. */
  customColors?: Record<string, string>
  /** The paper: plain, dots, papyrus, grid (squared) or lined (ruled). Absent = dots. */
  background?: 'plain' | 'dots' | 'papyrus' | 'grid' | 'lined'
  /** Saved views of the canvas, in order (see `Frame`). */
  frames?: Frame[]
}

/**
 * A frame (a "scene"): a saved view of the canvas, to come back to in one tap. It's the page
 * area that was on screen (x, y, w, h in page units) and the zoom then (`z`); going to it shows
 * exactly that area again (on a screen of another size, that area fitted and centred).
 */
export interface Frame {
  id: string
  name: string
  x: number
  y: number
  w: number
  h: number
  z: number
  /** The view's rotation then (radians); x, y, w, h are the view unturned, around its centre. Absent = 0. */
  r?: number
}

/** screen = rotate(page × z, r) + (x, y) */
export interface Camera {
  x: number
  y: number
  z: number
  /** The view turned by this angle (radians, clockwise on screen). Absent = 0. */
  r?: number
}

export interface DocSnapshot {
  version: 2
  shapes: Shape[]
  meta?: DocMeta
  camera?: Camera
}

export function createId(): ShapeId {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}
