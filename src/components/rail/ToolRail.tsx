import { useEffect, useRef, useState } from 'react'
import { insertFiles, useEditor, useEditorValue } from '../../canvas'
import { useDismiss } from '../../hooks/useDismiss'
import { useDrawerOpen } from '../../lib/drawerState'
import { usePaletteHex } from '../../hooks/usePalette'
import { usePersistentState } from '../../hooks/usePersistentState'
import { useRecentColors } from '../../hooks/useRecentColors'
import { TouchShield } from '../TouchShield'
import { BrushPopover } from './BrushPopover'
import { ColorPopover } from './ColorPopover'
import { ColorStack } from './ColorStack'
import { EraserPopover } from './EraserPopover'
import { LineStylePopover } from './LineStylePopover'
import { Icon, RailButton, RailDivider, RailItem } from './primitives'
import { ShapesPopover } from './ShapesPopover'
import { StrokeIcon, StrokePopover } from './StrokePopover'
import { BRUSH_TOOLS, BRUSH_TOOL_IDS, brushEntry, DASHES, SHAPE_TOOL_IDS, isShapeChoice, type BrushToolId, type ShapeChoice } from './tools'
import { LinkIcon, UrlPopover } from './UrlPopover'

type Panel = 'color' | 'eraser' | 'brush' | 'stroke' | 'line' | 'shapes' | 'url' | null

const isBrushTool = (v: unknown): v is BrushToolId => typeof v === 'string' && BRUSH_TOOL_IDS.has(v)
const MEDIA_ACCEPT = 'image/*,video/*'

/**
 * The single sidebar for this touch/stylus-first canvas. Selecting is built in for fingers: a
 * finger drag on the background draws a lasso, a finger on a shape selects and moves it, and
 * once something is selected the pen can move/resize it too (canvas/input.ts). The select button
 * (or the stylus's side button) puts the pen in selection mode too. The active tool only ever
 * changes when the user picks another one here (or by keyboard, or the stylus button).
 *
 * Interaction model:
 *  - Tool buttons work in two steps: the first tap activates the tool, using its remembered
 *    variant; tapping the active tool opens its popup.
 *  - Setting buttons (color, stroke, line style) and actions (import file, link) open
 *    straight away.
 *
 *   1  color + 4 recent colors   setting → colour wheel + RGB mixer (opens directly)
 *      select                    toggle  → pen selects like a finger (also: stylus side button)
 *   2  eraser                    tool    → whole-object or precise (stroke) erasing
 *   3  brush                     tool    → pen · highlighter · fill bucket · laser
 *      (the eyedropper lives in the colour picker: picking a colour from the canvas)
 *      └ stroke                  setting → thickness · opacity
 *   4  line style                setting → hand-drawn · solid · dashed · dotted
 *   5  arrow                     tool
 *   6  shapes                    tool    → all geo shapes · line · fill
 *   7  sticky note               tool    (colour/font: the selected note's format bar)
 *   8  text                      tool
 *   9  import file               action  → images / video
 *  10  link                      action  → embed or link card from a URL
 *
 * Style controls show the selection's style when something is selected (and change it),
 * otherwise the style for new shapes.
 */
export function ToolRail() {
  const editor = useEditor()
  const hex = usePaletteHex()
  const railRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [panel, setPanel] = useState<Panel>(null)
  const [lastBrush, setLastBrush] = usePersistentState<BrushToolId>('conceptflow:tool:brush', 'draw', isBrushTool)
  const [lastShape, setLastShape] = usePersistentState<ShapeChoice>('conceptflow:tool:shape', 'rectangle', isShapeChoice)

  const close = () => {
    setPanel(null)
  }
  const toggle = (p: Exclude<Panel, null>) => {
    setPanel((cur) => (cur === p ? null : p))
  }
  useDismiss(railRef, panel !== null, close)

  // Recent colours: the tray stays frozen while the mixer is open; the picked colour is
  // recorded once, when the mixer closes (however it closes), never during live adjustment.
  const { recent, record } = useRecentColors(4, panel === 'color')
  const prevPanel = useRef<Panel>(null)
  useEffect(() => {
    if (prevPanel.current === 'color' && panel !== 'color') record(editor.style.color)
    prevPanel.current = panel
  }, [panel, record, editor])

  // A colour taken with the eyedropper joins the recent colours straight away (it never went
  // through the mixer, so nothing else would record it before the next pick replaces it).
  const toolNow = useEditorValue((e) => e.toolId)
  const prevTool = useRef(toolNow)
  useEffect(() => {
    if (prevTool.current === 'eyedropper' && toolNow !== 'eyedropper') record(editor.style.color)
    prevTool.current = toolNow
  }, [toolNow, record, editor])

  // The Canvases drawer opens in this same column: step aside (and close any popup) meanwhile.
  const drawerOpen = useDrawerOpen()
  useEffect(() => {
    if (drawerOpen) setPanel(null)
  }, [drawerOpen])

  const toolId = useEditorValue((e) => e.toolId)
  const eraserMode = useEditorValue((e) => e.eraserMode)
  const geo = useEditorValue((e) => e.geo)
  const color = useEditorValue((e) => e.getSharedStyle('color'))
  const penKind = useEditorValue((e) => e.penKind)
  const size = useEditorValue((e) => e.getSharedStyle('size'))
  const dash = useEditorValue((e) => e.getSharedStyle('dash'))
  const fill = useEditorValue((e) => e.getSharedStyle('fill'))
  const opacity = useEditorValue((e) => e.getSharedStyle('opacity'))

  // Each slot remembers the variant last in use, including choices made by keyboard shortcut.
  useEffect(() => {
    if (isBrushTool(toolId)) setLastBrush(toolId)
    else if (toolId === 'line') setLastShape('line')
    else if (toolId === 'geo') setLastShape(geo)
  }, [toolId, geo, setLastBrush, setLastShape])

  const currentHex = color ? hex(color) : null
  const brushShown = brushEntry(lastBrush, penKind) ?? BRUSH_TOOLS[0]
  const dashShown = DASHES.find((d) => d.value === dash) ?? DASHES[0]

  /** Two-step tool button: activate first; if already active, toggle its popup (if it has one). */
  const tap = (isActive: boolean, activate: () => void, popup?: Exclude<Panel, null>) => {
    if (isActive) {
      if (popup) toggle(popup)
      else close()
    } else {
      activate()
      close()
    }
  }

  const activateShape = () => {
    if (lastShape === 'line') return editor.setTool('line')
    editor.setGeo(lastShape)
    editor.setTool('geo')
  }

  const isBrushActive = isBrushTool(toolId)
  const isShapeActive = SHAPE_TOOL_IDS.has(toolId)
  const isNoteActive = toolId === 'note'

  return (
    <div
      ref={railRef}
      data-cf-ui
      inert={drawerOpen}
      className={`pointer-events-none absolute top-16 bottom-0 left-3 flex items-center py-3 max-sm:left-2 max-sm:py-2
        transition-[translate,opacity] duration-300 ease-[var(--m3-emphasized)]
        ${drawerOpen ? '-translate-x-[calc(100%+1.5rem)] opacity-0' : ''}`}
      onWheel={(e) => e.stopPropagation()}
    >
      {/* While a popup is open, a tap on the canvas only closes it. */}
      <TouchShield active={panel !== null} onDismiss={close} />
      <nav
        aria-label="Tools"
        onScroll={close}
        className="cf-rail cf-scroll pointer-events-auto relative flex max-h-full flex-col items-center gap-1 overflow-y-auto rounded-[22px] p-1.5 max-sm:gap-0.5 max-sm:p-1
          bg-[var(--color-panel)] text-[var(--color-text-1)] shadow-[var(--shadow-2)]"
      >
        {/* 1 · Color + recent tray (above) */}
        <ColorStack
          current={color}
          recent={recent}
          onPickRecent={record}
          hex={hex}
          open={panel === 'color'}
          onToggle={() => toggle('color')}
          popover={<ColorPopover color={color} onPick={close} />}
        />

        <RailDivider />

        {/* Selection mode: the pen selects, moves and resizes like a finger. Also toggled by
            the stylus's side button. Tapping it again goes back to the tool in use before. */}
        <RailButton
          label={toolId === 'select' ? 'Selection mode on (tap to go back)' : 'Select — V or the stylus button'}
          active={toolId === 'select'}
          onClick={() => {
            close()
            editor.toggleSelectMode()
          }}
        >
          <Icon icon="tool-select" label="Select" />
        </RailButton>

        {/* 2 · Eraser */}
        <RailItem open={panel === 'eraser'} popover={<EraserPopover onDone={close} />}>
          <RailButton
            label={toolId === 'eraser' ? 'Eraser options' : `Eraser (${eraserMode}) — E`}
            active={toolId === 'eraser'}
            expanded={panel === 'eraser'}
            hasMenu
            onClick={() => tap(toolId === 'eraser', () => editor.setTool('eraser'), 'eraser')}
          >
            <Icon icon="tool-eraser" label="Eraser" />
          </RailButton>
        </RailItem>

        {/* 3 · Brush, with stroke settings directly underneath */}
        <RailItem open={panel === 'brush'} popover={<BrushPopover toolId={toolId} onPicked={close} />}>
          <RailButton
            label={isBrushActive ? 'Brush options' : `Brush: ${brushShown.label} — ${brushShown.kbd}`}
            active={isBrushActive}
            expanded={panel === 'brush'}
            hasMenu
            onClick={() => tap(isBrushActive, () => editor.setTool(lastBrush), 'brush')}
          >
            <Icon icon={brushShown.icon} label={brushShown.label} />
          </RailButton>
        </RailItem>
        <RailItem open={panel === 'stroke'} popover={<StrokePopover size={size} opacity={opacity} colorHex={currentHex ?? 'currentColor'} />}>
          <RailButton label="Stroke thickness & opacity" expanded={panel === 'stroke'} hasMenu onClick={() => toggle('stroke')}>
            <StrokeIcon />
          </RailButton>
        </RailItem>

        {/* 4 · Line style */}
        <RailItem open={panel === 'line'} popover={<LineStylePopover dash={dash} onPicked={close} />}>
          <RailButton label={`Line style: ${dashShown.label}`} expanded={panel === 'line'} hasMenu onClick={() => toggle('line')}>
            <Icon icon={dashShown.icon} label={dashShown.label} />
          </RailButton>
        </RailItem>

        <RailDivider />

        {/* 5 · Arrow */}
        <RailButton label="Arrow — A" active={toolId === 'arrow'} onClick={() => tap(toolId === 'arrow', () => editor.setTool('arrow'))}>
          <Icon icon="tool-arrow" label="Arrow" />
        </RailButton>

        {/* 6 · Shapes */}
        <RailItem open={panel === 'shapes'} popover={<ShapesPopover toolId={toolId} geo={geo} fill={fill} onPicked={close} />}>
          <RailButton
            label={isShapeActive ? 'Shape options' : 'Shapes'}
            active={isShapeActive}
            expanded={panel === 'shapes'}
            hasMenu
            onClick={() => tap(isShapeActive, activateShape, 'shapes')}
          >
            <Icon icon={lastShape === 'line' ? 'tool-line' : `geo-${lastShape}`} label="Shapes" />
          </RailButton>
        </RailItem>

        {/* 7 · Sticky note (its colour, font etc. live in the note's own format bar) */}
        <RailButton label="Sticky note — N" active={isNoteActive} onClick={() => tap(isNoteActive, () => editor.setTool('note'))}>
          <Icon icon="tool-note" label="Sticky note" />
        </RailButton>

        {/* 8 · Text */}
        <RailButton label="Text — T" active={toolId === 'text'} onClick={() => tap(toolId === 'text', () => editor.setTool('text'))}>
          <Icon icon="tool-text" label="Text" />
        </RailButton>

        <RailDivider />

        {/* 9 · Import file */}
        <RailButton
          label="Import image or video"
          onClick={() => {
            close()
            fileRef.current?.click()
          }}
        >
          <Icon icon="tool-media" label="Import" />
        </RailButton>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept={MEDIA_ACCEPT}
          className="hidden"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? [])
            e.target.value = '' // allow picking the same file again
            void insertFiles(editor, files).then((errors) => errors.forEach((m) => console.warn(m)))
          }}
        />

        {/* 10 · Link */}
        <RailItem open={panel === 'url'} popover={<UrlPopover onDone={close} />}>
          <RailButton label="Add from link" expanded={panel === 'url'} hasMenu onClick={() => toggle('url')}>
            <LinkIcon />
          </RailButton>
        </RailItem>
      </nav>
    </div>
  )
}
