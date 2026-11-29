/** Public API of the native canvas engine. */
export { Editor, ERASER_SIZE_MAX, ERASER_SIZE_MIN, hasDash, hasOwnColor, hasStroke, MIN_ZOOM, MAX_ZOOM, NOTE_SIZE } from './editor'
export type { ContextMenuState, EraserMode, Guide, OverlapPicker } from './editor'
export type { BooleanOp } from './boolean'
export { applySensitivity, DEFAULT_SENSITIVITY, pressureFactor } from './pressure'
export { RADIAL, RADIAL_ITEMS, radialItem, radialLayout, type RadialItem, type RadialPick } from './radial'
export { CANVAS_BACKGROUNDS, DEFAULT_BACKGROUND, patternStepPx, type CanvasBackground } from './background'
export { Store } from './store'
export { NativeCanvas } from './react/NativeCanvas'
export { useEditor, useEditorValue } from './react/hooks'
export type { HtmlShapeProps, HtmlShapeRenderers } from './react/HtmlLayer'
export { exportPng, exportSvg, renderThumbnail, renderToCanvas } from './export'
export { applyShrink, fittedCap, noteAlign, noteFontCap, notePadding, paperMarks, TEXT_BOX_PADDING, getBounds, getStrokeWidth, notePin, TEXT_SCALE_MAX, TEXT_SCALE_MIN, snapTextScale } from './geometry'
export { inkCoreY, inkXHeight } from './ink'
export { insertFiles, insertUrl, normalizeUrl } from './media'
export * from './palette'
export { getGeoOutline, polylineD } from './paths'
export type { Tool, ToolId, PointerInfo } from './tools'
export * from './types'
export {
  activeProfile,
  autoGesture,
  bindSignals,
  clearStylusLog,
  DEFAULT_BINDINGS,
  detectProfile,
  getStylusDetection,
  getStylusDevice,
  getStylusLog,
  getStylusSettings,
  gestureOf,
  isStylusDetecting,
  SAME_PRESS_MS,
  setStylusDetecting,
  setStylusSettings,
  STYLUS_ACTIONS,
  subscribeStylus,
  type DetectedProfile,
  type StylusAction,
  type StylusDetection,
  type StylusDeviceInfo,
  type StylusGesture,
  type StylusLogEntry,
  type StylusProfile,
  type StylusSettings as StylusShortcutSettings,
  type StylusSignal,
} from './stylus'
