import type { Editor } from '../editor'
import { DrawTool, EraserTool, EyedropperTool, FillTool, GeoTool, HandTool, LaserTool, LinearTool, NoteTool, TextTool } from './creationTools'
import { SelectTool } from './SelectTool'
import type { Tool, ToolId } from './types'

export type { PointerInfo, PointerKind, Tool, ToolId } from './types'

export function createTools(editor: Editor): Record<ToolId, Tool> {
  return {
    select: new SelectTool(editor),
    hand: new HandTool(editor),
    draw: new DrawTool(editor, 'draw'),
    highlight: new DrawTool(editor, 'highlight'),
    fill: new FillTool(editor),
    eyedropper: new EyedropperTool(editor),
    laser: new LaserTool(editor),
    eraser: new EraserTool(editor),
    geo: new GeoTool(editor),
    line: new LinearTool(editor, 'line'),
    arrow: new LinearTool(editor, 'arrow'),
    text: new TextTool(editor),
    note: new NoteTool(editor),
  }
}
