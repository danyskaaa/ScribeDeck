import { GEO_KINDS, type DashStyle, type FillStyle, type GeoKind, type ToolId } from '../../canvas'

/**
 * The brushes menu, in order. `id` is the entry; `tool` the tool it picks ('draw' for both Pen
 * and Chalk: Chalk is the pen tool with the chalk pen, see Editor.chooseBrush).
 */
export const BRUSH_TOOLS = [
  { id: 'draw', tool: 'draw', icon: 'tool-pencil', label: 'Pen', kbd: 'D' },
  { id: 'chalk', tool: 'draw', icon: 'tool-chalk', label: 'Chalk', kbd: 'D' },
  { id: 'highlight', tool: 'highlight', icon: 'tool-highlight', label: 'Highlighter', kbd: '⇧D' },
  { id: 'fill', tool: 'fill', icon: 'tool-fill', label: 'Fill bucket', kbd: 'F' },
  { id: 'laser', tool: 'laser', icon: 'tool-laser', label: 'Laser pointer', kbd: 'K' },
] as const satisfies readonly { id: string; tool: ToolId; icon: string; label: string; kbd: string }[]
export type BrushToolId = (typeof BRUSH_TOOLS)[number]['tool']
/** The menu entry for a tool in use (the pen tool: Pen or Chalk, by the pen in use). */
export const brushEntry = (tool: string, penKind: string) =>
  BRUSH_TOOLS.find((t) => t.tool === tool && (tool !== 'draw' || (penKind === 'chalk') === (t.id === 'chalk')))
export const BRUSH_TOOL_IDS: ReadonlySet<string> = new Set(BRUSH_TOOLS.map((t) => t.tool))

const GEO_LABELS: Record<GeoKind, string> = {
  rectangle: 'Rectangle', ellipse: 'Ellipse', triangle: 'Triangle', diamond: 'Diamond', oval: 'Oval',
  pentagon: 'Pentagon', hexagon: 'Hexagon', octagon: 'Octagon', star: 'Star', heart: 'Heart',
  rhombus: 'Rhombus', 'rhombus-2': 'Rhombus (flipped)', trapezoid: 'Trapezoid', cloud: 'Cloud', 'x-box': 'X box',
  'check-box': 'Check box', 'arrow-left': 'Arrow left', 'arrow-up': 'Arrow up', 'arrow-down': 'Arrow down', 'arrow-right': 'Arrow right',
}
/** Every geometric shape, in a sensible visual order. */
export const GEO_SHAPES = GEO_KINDS.map((geo) => ({ geo, label: GEO_LABELS[geo] }))

/** What the shapes slot remembers: a geo kind, or the line tool. */
export type ShapeChoice = GeoKind | 'line'
export const isShapeChoice = (v: unknown): v is ShapeChoice =>
  v === 'line' || (typeof v === 'string' && (GEO_KINDS as readonly string[]).includes(v))
export const SHAPE_TOOL_IDS: ReadonlySet<string> = new Set(['geo', 'line'])

export const DASHES: { value: DashStyle; icon: string; label: string }[] = [
  { value: 'draw', icon: 'dash-draw', label: 'Hand-drawn' },
  { value: 'solid', icon: 'dash-solid', label: 'Solid' },
  { value: 'dashed', icon: 'dash-dashed', label: 'Dashed' },
  { value: 'dotted', icon: 'dash-dotted', label: 'Dotted' },
]

export const FILLS: { value: FillStyle; icon: string; label: string }[] = [
  { value: 'none', icon: 'fill-none', label: 'No fill' },
  { value: 'semi', icon: 'fill-semi', label: 'Tinted' },
  { value: 'solid', icon: 'fill-solid', label: 'Solid' },
  { value: 'pattern', icon: 'fill-pattern', label: 'Hatched' },
]
