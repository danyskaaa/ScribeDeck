import type { Editor } from './editor'
import { boxContainsPoint, clamp, dist, expandBox, mid, type Vec } from './math'
import { getSelectionUi, hitSelectionHandle } from './selection'
import { similarityFrom, transformShape } from './transform'
import type { Shape } from './types'
import type { PointerInfo, PointerKind, Tool, ToolId } from './tools'
import { dragThreshold, handleRadius } from './tools/types'
import type { GeoKind } from './types'
import { dispatchStylusSignal, getStylusSettings, penEventSignal, setStylusHandler, type StylusAction } from './stylus'

const DOUBLE_TAP_MS = 300
/** The pen-tip double-tap fallback: each tap shorter than this (ms) and moving less (px)… */
const TIP_TAP_MS = 200
const TIP_TAP_SLOP = 8
/** …the second landing this soon after the first lifts (ms), this close to it (px). */
const TIP_DOUBLE_MS = 300
const TIP_DOUBLE_DIST = 16
const DOUBLE_TAP_DIST = 24
/*
 * Palm rejection (pen-first): writing on a tablet, the side of the hand rests on the screen.
 * By contact and timing *now*, never by a cooldown (the instant the pen lifts, finger gestures
 * work: a two-finger tap undoes at once). A touch is a palm, and ignored, when:
 *  - the pen is down at that moment;
 *  - its contact patch is palm-sized (PALM_CONTACT_PX across), now or as it settles;
 *  - the pen lands while it's down: a palm usually touches first; whatever that touch started
 *    (a lasso, a move) is undone and the pen takes over.
 * Android also cancels touches it recognises as palms itself (pointercancel): cancelled
 * gestures are undone. A palm still on the screen rules out the two-finger Undo.
 */
/** A contact patch this wide (CSS px) is a palm, not a fingertip. */
const PALM_CONTACT_PX = 52
/** Two-finger Undo: both fingers land within this long of each other (ms)… */
export const TWO_FINGER_TOGETHER_MS = 120
/** …each no bigger than a fingertip (px across)… */
export const FINGERTIP_MAX_PX = 34
/** …and a fingertip pair apart (px between them): not touching, not a hand's width. */
export const TWO_FINGER_GAP = { min: 18, max: 150 }
/** Hold this long without moving (with a selecting pointer) to open the context menu. */
const LONG_PRESS_MS = 500
/** A two-finger tap (= Undo): from the first finger down to the lift, within this time (ms)… */
export const TWO_FINGER_TAP_MS = 250
/** …neither finger moving further than this from where it touched down (px). Also the deadzone
 * close-together fingers must leave before the view starts moving with them. */
export const TAP_SLOP = 12
/** Two fingers must turn this much (radians, ~12°) before the view starts turning with them. */
const ROTATE_ENGAGE = (12 * Math.PI) / 180
/** Within this of upright or a quarter turn (radians, ~6°), the view settles there. */
const ROTATE_MAGNET = (6 * Math.PI) / 180
/** Gaps bigger than this (radians) between the fingers' angle and the view's are eased over a few moves. */
const ROTATE_EASE_BELOW = (1.5 * Math.PI) / 180

/** An angle within (−π, π]. */
export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

/** A rotation pulled onto upright / a quarter turn when close to one. */
export function magnetRotation(r: number): number {
  const q = Math.PI / 2
  const nearest = Math.round(r / q) * q
  return Math.abs(r - nearest) < ROTATE_MAGNET ? wrapAngle(nearest) : wrapAngle(r)
}

const TOOL_KEYS: Record<string, ToolId | { tool: 'geo'; geo: GeoKind }> = {
  v: 'select',
  h: 'hand',
  d: 'draw',
  p: 'draw',
  k: 'laser',
  e: 'eraser',
  f: 'fill',
  i: 'eyedropper',
  l: 'line',
  a: 'arrow',
  t: 'text',
  n: 'note',
  g: 'geo',
  r: { tool: 'geo', geo: 'rectangle' },
  o: { tool: 'geo', geo: 'ellipse' },
}

export interface InputPolicy {
  /**
   * Pen-first: only pens (and the mouse, if `mouseIsPen`) use the active tool. A finger always
   * selects (tap, box-select, move, resize), two fingers pan and zoom, and touches
   * on the screen with the pen, or palm-sized, are ignored as palms. When false, every pointer uses the active tool.
   */
  penFirst: boolean
  mouseIsPen: boolean
}

type Mode =
  | 'idle'
  | 'tool' // primary pointer is driving a tool
  | 'double-tap' // second tap of a double tap; delivered to the tool on release
  | 'pan' // middle mouse button or Space + drag
  | 'pinch' // two fingers: zoom + pan together
  | 'transform' // two fingers on a selection: move + scale + rotate it
  | 'radial' // finger held on empty canvas: the radial quick menu follows it until it lifts

interface ActivePointer {
  p: Vec
  type: PointerKind
  /** When and where it went down, and the largest contact patch it has had (px). */
  downAt: number
  start: Vec
  maxSize: number
}

/** The contact patch of a touch (px across; devices that don't report it say 0–1). */
const contactSize = (e: PointerEvent) => Math.max(e.width || 0, e.height || 0)

const isEditableTarget = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')

/**
 * Turns raw DOM input into editor actions.
 *
 * - One pointer drives a tool. Which one depends on the policy: with `penFirst`, a pen uses
 *   the active tool and a finger uses Select, *without changing the active tool* (except the
 *   hand and the eyedropper, which a finger uses too; never the eraser). A finger
 *   selection therefore stays on screen and can be moved/resized with more finger gestures,
 *   while the pen keeps drawing with the tool the user chose.
 * - Two fingers pinch-zoom around their midpoint and pan with it, at the same time.
 * - Wheel: trackpad two-finger scroll pans; trackpad pinch (ctrl+wheel) and a mouse wheel
 *   zoom at the cursor.
 * - Space + drag or the middle button pans with any tool.
 *
 * Pointer moves arrive faster than the display refreshes; they only update state, and the
 * renderer draws once per animation frame.
 */
export class InputManager {
  private readonly el: HTMLElement
  private readonly editor: Editor
  private pointers = new Map<number, ActivePointer>()
  /** Pointers that are down but must do nothing until they lift. */
  private ignored = new Set<number>()
  private primary: number | null = null
  /** Tool receiving the current gesture (the active tool, or Select for a finger). */
  private gestureTool: Tool | null = null
  private mode: Mode = 'idle'
  private panLast: Vec = { x: 0, y: 0 }
  private pinch: {
    startDist: number
    startZ: number
    anchor: Vec
    moved: boolean
    /** Camera when the pinch began (restored if a third finger turns out to be a system gesture). */
    startCamera: { x: number; y: number; z: number; r?: number }
    /** Angle of the line between the two fingers when it began, and the view's rotation then. */
    startAngle: number
    startR: number
    /** The fingers have turned far enough that the view turns with them. */
    rotating: boolean
    /**
     * The view follows the fingers. Straight away when they landed wide apart (TWO_FINGER_GAP.max
     * or more: thumb and finger, navigating); fingers landing close together (maybe a two-finger
     * tap) leave it still until one of them moves past TAP_SLOP (then it catches up at once).
     */
    engaged: boolean
    /** The rotation shown (eased towards the fingers'). */
    shownR: number
  } | null = null
  /**
   * Three or more fingers are (or were) down: that's a system gesture (tablet screenshots…), so
   * the app ignores all touches until every finger has lifted.
   */
  private multiTouchBlocked = false
  /**
   * Pen pressed on a text block or sticky note while a drawing tool is active. If it lifts
   * without moving, it was a tap: the shape gets selected (format bar), exactly like a finger
   * tap, and the tiny stroke/shape the tool started is discarded. A drag draws as usual.
   */
  /** A pen tap with a drawing tool on text/a note (selects it) or a checklist box (ticks it). */
  private penTap: { shapeId: string; origin: Vec; type: PointerKind; para?: number } | null = null
  /** The primary finger went down on the current selection (so a second finger transforms it). */
  private primaryOnSelection = false
  private transform: { ids: [number, number]; a0: Vec; b0: Vec; initial: Shape[] } | null = null
  private longPress: { timer: number; origin: Vec; type: PointerKind } | null = null
  private lastTap: { time: number; p: Vec } | null = null
  /** Touches rejected as the writing hand: ignored, and never paired into a pinch. */
  private palms = new Set<number>()
  /** Where the pen last hovered, and when (where a stylus shortcut's palette opens). */
  private penHoverAt: { p: Vec; t: number } | null = null
  private spaceDown = false

  constructor(el: HTMLElement, editor: Editor) {
    this.el = el
    this.editor = editor
  }

  attach(): () => void {
    const el = this.el
    const preventMenu = (e: Event) => e.preventDefault()
    el.addEventListener('pointerdown', this.onPointerDown)
    el.addEventListener('pointermove', this.onPointerMove)
    el.addEventListener('pointerup', this.onPointerUp)
    el.addEventListener('pointercancel', this.onPointerUp)
    el.addEventListener('wheel', this.onWheel, { passive: false })
    el.addEventListener('contextmenu', preventMenu)
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
    window.addEventListener('blur', this.onBlur)
    // The pen's buttons and gestures, however they arrive (see stylus.ts), run their shortcut here.
    setStylusHandler(this.onStylusAction)
    return () => {
      setStylusHandler(null)
      this.onBlur()
      el.removeEventListener('pointerdown', this.onPointerDown)
      el.removeEventListener('pointermove', this.onPointerMove)
      el.removeEventListener('pointerup', this.onPointerUp)
      el.removeEventListener('pointercancel', this.onPointerUp)
      el.removeEventListener('wheel', this.onWheel)
      el.removeEventListener('contextmenu', preventMenu)
      window.removeEventListener('keydown', this.onKeyDown)
      window.removeEventListener('keyup', this.onKeyUp)
      window.removeEventListener('blur', this.onBlur)
    }
  }

  // ---------- helpers ----------

  private local(e: { clientX: number; clientY: number }, rect = this.el.getBoundingClientRect()): Vec {
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  private info(e: PointerEvent, screen: Vec, samples?: Vec[], pressures?: number[]): PointerInfo {
    const page = this.editor.screenToPage(screen)
    const pen = e.pointerType === 'pen'
    return {
      pointerId: e.pointerId,
      pointerType: (e.pointerType || 'mouse') as PointerKind,
      screen,
      page,
      samples: samples ?? [page],
      ...(pen ? { pressures: pressures ?? [e.pressure ?? 0.5] } : {}),
      shift: e.shiftKey,
      alt: e.altKey,
      mod: e.ctrlKey || e.metaKey,
    }
  }

  private isPenLike(type: PointerKind) {
    return type === 'pen' || (type === 'mouse' && this.editor.inputPolicy.mouseIsPen)
  }

  /** Is this screen point on the current selection (a handle, or inside its box)? */
  private isOnSelection(p: Vec, type: PointerKind) {
    const ed = this.editor
    const ui = getSelectionUi(ed)
    if (!ui) return false
    if (hitSelectionHandle(ui, p, handleRadius(type))) return true
    const b = ed.getSelectionBounds()
    return !!b && boxContainsPoint(expandBox(b, ed.hitTolerance(type)), ed.screenToPage(p))
  }

  private isOnHandle(p: Vec, type: PointerKind) {
    const ui = getSelectionUi(this.editor)
    return !!ui && !!hitSelectionHandle(ui, p, handleRadius(type))
  }

  /**
   * Which tool a new gesture drives:
   *  - with something selected, any pointer on the selection moves/resizes it (Select);
   *    a pen (or mouse) pressing elsewhere just ends the selection ('deselect');
   *  - otherwise the pen uses the active tool and a finger selects (pen-first policy).
   */
  private route(type: PointerKind, p: Vec): Tool | 'deselect' {
    const ed = this.editor
    const select = ed.getTool('select')
    if (ed.toolId === 'select') return select
    const penLike = !ed.inputPolicy.penFirst || this.isPenLike(type)
    // The eraser erases where the pen is pressed, also on and inside a selected shape: the
    // selection is let go and this same press erases (it never drags the shape along, nor gets
    // used up deselecting it). Only the pen: fingers never erase (they select, pan, zoom and
    // turn the canvas, as with every drawing tool).
    if (penLike && ed.toolId === 'eraser') {
      if (ed.selectedIds.size) ed.selectNone()
      return ed.tool
    }
    // The eyedropper takes the tap even with something selected (picking a colour for it from a
    // colour panel keeps it selected); pen or finger.
    if (ed.toolId === 'eyedropper') return ed.tool
    if (ed.selectedIds.size) {
      // A shape that just snapped is selected for its format bar; the pen can grab its handles,
      // but pressing anywhere else (even inside it) only deselects, ready to draw again.
      const onIt = penLike && ed.selectionIsSoft ? this.isOnHandle(p, type) : this.isOnSelection(p, type)
      if (onIt) return select
      return penLike ? 'deselect' : select
    }
    // The hand works with a finger too.
    if (penLike || ed.toolId === 'hand') return ed.tool
    return select
  }

  /** For hover: the tool a pointer of this type would use. */
  private toolFor(type: PointerKind): Tool {
    const ed = this.editor
    if (ed.toolId === 'select' || (ed.inputPolicy.penFirst && !this.isPenLike(type) && ed.toolId !== 'hand')) return ed.getTool('select')
    return ed.tool
  }

  private clearLongPress() {
    if (!this.longPress) return
    clearTimeout(this.longPress.timer)
    this.longPress = null
  }

  /** Held still on the canvas with a selecting pointer: open the context menu there. */
  private onLongPress = () => {
    const lp = this.longPress
    this.longPress = null
    const ed = this.editor
    if (!lp || this.mode !== 'tool' || this.primary === null || this.gestureTool !== ed.getTool('select')) return
    const page = ed.screenToPage(lp.origin)
    // Holding an object selects it: its menu is the object menu that shows for any selection.
    const hit = ed.pickShape(page, lp.type)
    if (hit) {
      this.cancelGesture()
      if (!ed.selectedIds.has(hit.id)) ed.select([hit.id])
      return
    }
    // Holding empty canvas: the radial quick menu, around the finger. The same finger goes on
    // to choose (slide to a tool, let go); its "More" item has paste and select all.
    this.gestureTool?.onCancel()
    this.gestureTool = null
    this.mode = 'radial'
    ed.setHovered(null)
    ed.openRadial(lp.origin)
  }

  /** Abort whatever the tool is doing; remaining pointers are ignored until they lift. */
  private cancelGesture() {
    this.clearLongPress()
    if (this.mode === 'radial') this.editor.closeRadial()
    if (this.mode === 'tool') this.gestureTool?.onCancel()
    if (this.primary !== null && this.pointers.has(this.primary)) this.ignored.add(this.primary)
    this.gestureTool = null
    this.mode = 'idle'
    this.primary = null
    this.editor.setCursor(this.spaceDown ? 'grab' : this.editor.tool.cursor)
  }

  // ---------- palm rejection ----------

  /** Is this new touch the writing hand rather than a finger? (See the rules at the top.) */
  private isPalm(e: PointerEvent): boolean {
    // Only what's true right now: the pen on the screen, or a palm-sized contact.
    if ([...this.pointers.values()].some((q) => this.isPenLike(q.type))) return true
    return this.palmSized(e)
  }

  /** A palm-sized contact patch (devices that don't report contact size say 0–1 px). */
  private palmSized(e: PointerEvent) {
    return Math.max(e.width || 0, e.height || 0) >= PALM_CONTACT_PX
  }

  /**
   * The pen just landed: any touch still down is the hand holding it. Undo whatever that touch
   * started (the palm usually lands first and may have begun a lasso or a move) and ignore it.
   */
  private rejectTouchesForPen() {
    if (!this.editor.inputPolicy.penFirst) return
    const touches = [...this.pointers.entries()].filter(([, q]) => q.type === 'touch')
    if (!touches.length) return
    const primaryIsTouch = this.primary !== null && this.pointers.get(this.primary)?.type === 'touch'
    if (this.mode === 'pinch' && this.pinch) this.editor.setCamera(this.pinch.startCamera)
    if (this.mode === 'transform') this.endTransform(true)
    else if (primaryIsTouch || this.mode === 'pinch') this.cancelGesture()
    this.pinch = null
    if (this.mode === 'pinch') this.mode = 'idle'
    for (const [id] of touches) this.markPalm(id)
  }

  private markPalm(id: number) {
    this.palms.add(id)
    this.ignored.add(id)
  }

  /** Pointers down that aren't a rejected palm. */
  private live() {
    return [...this.pointers.entries()].filter(([id]) => !this.palms.has(id))
  }

  // ---------- stylus shortcuts ----------

  /**
   * A stylus shortcut (stylus.ts: a tap or squeeze of the pen, by the user's settings). `at` is
   * where the pen is (client px) when the signal said so; else where it was last seen hovering,
   * if lately; else nowhere (the palette opens mid-screen).
   */
  private onStylusAction = (_gesture: string, action: StylusAction, at: Vec | null) => {
    const ed = this.editor
    // A gesture in progress (a stroke, a pinch) is left alone.
    if ([...this.pointers.values()].some((q) => q.type === 'pen') && action !== 'undo' && action !== 'redo') return
    switch (action) {
      case 'eraser':
        return ed.toggleEraser()
      case 'select':
        return ed.toggleSelectMode()
      case 'undo':
        return ed.undo()
      case 'redo':
        return ed.redo()
      case 'color':
        return ed.swapColor()
      case 'palette': {
        const rect = this.el.getBoundingClientRect()
        const p = at
          ? this.local({ clientX: at.x, clientY: at.y }, rect)
          : this.penHoverAt && performance.now() - this.penHoverAt.t < 1500
            ? this.penHoverAt.p
            : null
        return ed.openQuickPalette(p ?? { x: rect.width / 2, y: rect.height / 2 }, p !== null)
      }
    }
  }

  /** The tool the eraser end took over from, while it touches. */
  private eraserHold: { id: number; tool: ToolId } | null = null
  /** The pen press under way (for spotting quick taps), and the last quick tap of the pen tip. */
  private tipTapStart: { id: number; count: number } | null = null
  private lastTipTap: { p: Vec; upAt: number; before: number; after: number } | null = null

  /** The second of two quick pen-tip taps (when that fallback is on): a Stylus tap, and true. */
  private tipDoubleTap(e: PointerEvent, p: Vec): boolean {
    if (!getStylusSettings().tipDoubleTap) return false
    const now = performance.now()
    const first = this.lastTipTap
    this.lastTipTap = null
    if (first && now - first.upAt < TIP_DOUBLE_MS && dist(first.p, p) < TIP_DOUBLE_DIST) {
      const sig = { id: 'heuristic:tip-double-tap', label: 'Pen tip tapped twice (fallback)', raw: 'tip×2', source: 'heuristic' as const, type: 'pointerdown', suggest: 'tap' as const }
      // (Not tied to the event: it was already read for a pen button.)
      if (dispatchStylusSignal(sig, { x: e.clientX, y: e.clientY })) {
        // Take back the dot the first tap left (it's the last change, and nothing came since).
        const ed = this.editor
        if (first.after > first.before && ed.store.getAll().length === first.after) ed.undo()
        return true
      }
    }
    this.tipTapStart = { id: e.pointerId, count: this.editor.store.getAll().length }
    return false
  }

  /** A pen button signal in this event ran (or is) a stylus shortcut: the event does nothing else. */
  private stylusSignal(e: PointerEvent): boolean {
    return penEventSignal(e)
  }


  // ---------- pointers ----------

  private onPointerDown = (e: PointerEvent) => {
    // No compatibility mouse events → no focus change, no text selection, no double-tap zoom.
    e.preventDefault()
    const ed = this.editor
    // (A pen's eraser end may come as pointerType "eraser": a pen here.)
    const isPenType = e.pointerType === 'pen' || (e.pointerType as string) === 'eraser'
    const type = (isPenType ? 'pen' : e.pointerType || 'mouse') as PointerKind
    const p = this.local(e)
    // A pen button (a stylus shortcut): no stroke, no dot, no pan. The pen doing anything until
    // it lifts stays ignored: it isn't a pointer here.
    if (type === 'pen' && this.stylusSignal(e)) {
      return
    }
    // Fallback (when turned on): the pen tip tapped twice quickly on one spot is a Stylus tap,
    // for pens whose own double tap reaches no app. The first tap's dot is taken back.
    if (type === 'pen' && this.tipDoubleTap(e, p)) return
    // The eraser end (or eraser button held) touching: this stroke erases, then the tool is back.
    if (isPenType && ((e.buttons & 32) !== 0 || (e.pointerType as string) === 'eraser') && ed.toolId !== 'eraser' && this.eraserHold === null) {
      this.eraserHold = { id: e.pointerId, tool: ed.toolId }
      ed.setTool('eraser')
    }
    try {
      this.el.setPointerCapture(e.pointerId)
    } catch {
      /* pointer already gone */
    }
    this.pointers.set(e.pointerId, { p, type, downAt: performance.now(), start: p, maxSize: contactSize(e) })
    ed.setInteracting(true)

    // Any press on the canvas closes the context menu (and does nothing else).
    if (ed.contextMenu || ed.textPrompt || ed.overlapPicker) {
      // (Closing the overlap list leaves nothing selected: a tap outside it deselects.)
      ed.closeContextMenu()
      ed.closeTextPrompt()
      ed.closeOverlapPicker()
      this.ignored.add(e.pointerId)
      return
    }

    // While editing text or interacting with an embed, a press outside just finishes that.
    if (ed.editingId) {
      ed.stopEditing()
      this.ignored.add(e.pointerId)
      return
    }

    if (type === 'touch') {
      const touches = this.live().filter(([, q]) => q.type === 'touch').length
      if (touches >= 3 && !this.multiTouchBlocked) this.blockMultiTouch()
      if (this.multiTouchBlocked) {
        this.ignored.add(e.pointerId)
        return
      }
    }

    if (this.isPenLike(type)) {
      if (type === 'pen') {
        this.rejectTouchesForPen()
        this.ignored.delete(e.pointerId) // (cancelling the palm's gesture mustn't catch the pen)
      }
    } else if (type === 'touch' && ed.inputPolicy.penFirst && this.isPalm(e)) {
      this.markPalm(e.pointerId)
      return
    }

    // The radial menu is up: other fingers (and the pen) wait until it's closed.
    if (this.mode === 'radial') {
      this.ignored.add(e.pointerId)
      return
    }

    const live = this.live()
    if (live.length === 2 && type === 'touch') {
      // The other finger may be one left over from an earlier pinch (ignored): pinch again.
      // (A resting palm never counts as the other finger.)
      const others = live.filter(([id]) => id !== e.pointerId)
      if (others.length === 1 && others[0][1].type === 'touch' && this.mode !== 'pinch' && this.mode !== 'transform') {
        // Two fingers on a selection transform it; anywhere else they move the camera.
        if (this.primaryOnSelection && ed.selectedIds.size && this.mode === 'tool') this.startTransform(others[0][0], e.pointerId)
        else this.startPinch()
        return
      }
    }
    if (live.length > 1) {
      this.ignored.add(e.pointerId) // palm while drawing, third finger, …
      return
    }

    this.primary = e.pointerId
    // Pen touching with its side button held (a button bound to no shortcut): this stroke
    // selects, as a finger would.
    const barrel = type === 'pen' && (e.buttons & 2) !== 0
    if (e.button === 1 || (e.button === 0 && this.spaceDown)) {
      this.mode = 'pan'
      this.panLast = p
      ed.setCursor('grabbing')
      return
    }
    // (The eraser end lands as button 5: it draws, as the eraser.)
    if (e.button !== 0 && !barrel && this.eraserHold?.id !== e.pointerId) {
      this.primary = null
      this.ignored.add(e.pointerId)
      return
    }

    const tool = barrel ? ed.getTool('select') : this.route(type, p)
    this.primaryOnSelection = tool === ed.getTool('select') && ed.selectedIds.size > 0 && this.isOnSelection(p, type)
    ed.setHovered(null)
    if (tool === 'deselect') {
      // Tapping outside the selection ends selection mode; this press does nothing else, with
      // any tool: no stroke, note or text starts until the next press.
      ed.selectNone()
      this.primary = null
      this.ignored.add(e.pointerId)
      return
    }

    const now = performance.now()
    const isDouble = this.lastTap !== null && now - this.lastTap.time < DOUBLE_TAP_MS && dist(this.lastTap.p, p) < DOUBLE_TAP_DIST
    this.lastTap = isDouble ? null : { time: now, p }
    this.gestureTool = tool
    if (isDouble && tool.onDoubleTap) {
      this.mode = 'double-tap'
      return
    }
    this.mode = 'tool'
    this.penTap = null
    if (tool !== ed.getTool('select') && this.isPenLike(type) && !['eraser', 'laser', 'note', 'text', 'fill', 'eyedropper'].includes(tool.id)) {
      const page = ed.screenToPage(p)
      const task = ed.taskAt(page, type)
      const hit = task ? null : ed.pickShape(page, type)
      if (task) this.penTap = { shapeId: task.id, origin: p, type, para: task.para }
      else if (hit && (hit.type === 'text' || hit.type === 'note')) this.penTap = { shapeId: hit.id, origin: p, type }
    }
    tool.onPointerDown(this.info(e, p))
    if (tool === ed.getTool('select')) {
      this.longPress = { timer: window.setTimeout(this.onLongPress, LONG_PRESS_MS), origin: p, type }
    }
  }

  /**
   * A third finger landed: undo whatever the first two started (camera back where it was, a
   * transform or drag cancelled) and ignore every touch until all fingers are up.
   */
  private blockMultiTouch() {
    const ed = this.editor
    this.multiTouchBlocked = true
    if (this.mode === 'radial') {
      ed.closeRadial()
      this.mode = 'idle'
      this.primary = null
    }
    if (this.mode === 'transform') this.endTransform(true)
    else if (this.mode === 'pinch' && this.pinch) ed.setCamera(this.pinch.startCamera)
    else if (this.mode === 'tool' && this.gestureTool === ed.getTool('select')) this.cancelGesture()
    this.pinch = null
    this.transform = null
    if (this.mode === 'pinch') this.mode = 'idle'
    if (this.mode === 'idle') this.primary = null
    for (const [id, q] of this.pointers) if (q.type === 'touch') this.ignored.add(id)
  }

  /** The pinch's rotation, exactly where the fingers left it (no easing left over). */
  private settleRotation() {
    const pinch = this.pinch
    if (!pinch?.rotating) return
    const ed = this.editor
    const live = [...this.pointers.entries()].filter(([id]) => !this.ignored.has(id)).map(([, q]) => q)
    if (live.length < 2) return
    const [a, b] = live
    const target = magnetRotation(pinch.startR + wrapAngle(Math.atan2(b.p.y - a.p.y, b.p.x - a.p.x) - pinch.startAngle))
    if (target !== pinch.shownR) ed.setCameraAround(pinch.anchor, mid(a.p, b.p), ed.camera.z, target)
  }

  private startPinch() {
    this.cancelGesture()
    this.ignored.clear()
    const [a, b] = this.live().map(([, q]) => q)
    const center = mid(a.p, b.p)
    this.mode = 'pinch'
    this.lastTap = null // the first finger's tap isn't the start of a one-finger double tap
    this.pinch = {
      startDist: Math.max(dist(a.p, b.p), 1),
      startZ: this.editor.camera.z,
      anchor: this.editor.screenToPage(center),
      moved: false,
      startCamera: this.editor.camera,
      startAngle: Math.atan2(b.p.y - a.p.y, b.p.x - a.p.x),
      startR: this.editor.rotation,
      rotating: false,
      shownR: this.editor.rotation,
      engaged: dist(a.start, b.start) >= TWO_FINGER_GAP.max,
    }
    this.editor.setHovered(null)
  }

  private onPointerMove = (e: PointerEvent) => {
    const ed = this.editor
    const type = (e.pointerType || 'mouse') as PointerKind
    const pointer = this.pointers.get(e.pointerId)
    if (!pointer && type === 'pen') {
      // A button pressed while the pen hovers (or touches, after a shortcut press): a shortcut.
      this.stylusSignal(e)
      this.penHoverAt = { p: this.local(e), t: performance.now() }
    }
    if (!pointer) {
      if (this.mode === 'idle') {
        const tool = this.toolFor(type)
        tool.onHover?.(this.info(e, this.local(e)))
      }
      return
    }
    const rect = this.el.getBoundingClientRect()
    const p = this.local(e, rect)
    pointer.p = p
    pointer.maxSize = Math.max(pointer.maxSize, contactSize(e))
    if (this.ignored.has(e.pointerId)) return
    // A touch that spreads into a palm as the hand settles: undo what it did, ignore it.
    if (type === 'touch' && ed.inputPolicy.penFirst && this.palmSized(e)) {
      if (e.pointerId === this.primary && (this.mode === 'tool' || this.mode === 'double-tap')) this.cancelGesture()
      else if (this.mode === 'pinch' || this.mode === 'transform') {
        if (this.mode === 'transform') this.endTransform(true)
        else if (this.pinch) ed.setCamera(this.pinch.startCamera)
        this.pinch = null
        this.mode = 'idle'
        this.primary = null
      }
      this.markPalm(e.pointerId)
      return
    }

    switch (this.mode) {
      case 'radial':
        if (e.pointerId === this.primary) ed.moveRadial(p)
        return
      case 'transform': {
        const t = this.transform
        if (!t) return
        const a = this.pointers.get(t.ids[0])
        const b = this.pointers.get(t.ids[1])
        if (!a || !b) return
        const sim = similarityFrom(t.a0, t.b0, ed.screenToPage(a.p), ed.screenToPage(b.p))
        ed.store.put(t.initial.map((s) => transformShape(s, sim)))
        return
      }
      case 'pinch': {
        if (!this.pinch) return
        const active = [...this.pointers.entries()].filter(([id]) => !this.ignored.has(id)).map(([, q]) => q)
        if (active.length < 2) return
        // Moved past the deadzone from where it touched down: not a tap.
        const own = this.pointers.get(e.pointerId)
        if (own && dist(own.start, p) > TAP_SLOP) this.pinch.moved = true
        const [a, b] = active
        const pinch = this.pinch
        if (!pinch.engaged) {
          // Close together and still within the deadzone: the view stays put (a tap mustn't nudge
          // it). Past it, the pinch follows the fingers from where they touched down, so what
          // was under them stays under them.
          if (!pinch.moved) return
          pinch.engaged = true
        }
        const z = (pinch.startZ * dist(a.p, b.p)) / pinch.startDist
        // Turning: only once the fingers have turned clearly (a pinch or a pan never tilts the
        // view by accident); then the view follows them, eased so it glides into place, and
        // settles upright (or at a quarter turn) when close to it.
        const turn = wrapAngle(Math.atan2(b.p.y - a.p.y, b.p.x - a.p.x) - pinch.startAngle)
        if (!pinch.rotating && Math.abs(turn) > ROTATE_ENGAGE) pinch.rotating = true
        if (pinch.rotating) {
          const target = magnetRotation(pinch.startR + turn)
          const gap = wrapAngle(target - pinch.shownR)
          pinch.shownR = Math.abs(gap) > ROTATE_EASE_BELOW ? pinch.shownR + gap * 0.5 : target
          pinch.moved = true
        }
        ed.setCameraAround(pinch.anchor, mid(a.p, b.p), z, pinch.shownR)
        return
      }
      case 'pan':
        ed.panBy(p.x - this.panLast.x, p.y - this.panLast.y)
        this.panLast = p
        return
      case 'tool': {
        if (e.pointerId !== this.primary || !this.gestureTool) return
        if (this.longPress && dist(p, this.longPress.origin) > dragThreshold(this.longPress.type)) this.clearLongPress()
        if (this.penTap && dist(p, this.penTap.origin) > dragThreshold(this.penTap.type)) this.penTap = null
        // Coalesced events: every sample the hardware produced since the last frame (pens
        // report at 120–240 Hz). Without them, fast strokes turn into polygons.
        const coalesced = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
        const events = coalesced.length ? coalesced : [e]
        const samples = events.map((c) => ed.screenToPage(this.local(c, rect)))
        // Pen pressure with each sample: lines thicken and thin with it.
        const pressures = type === 'pen' ? events.map((c) => c.pressure ?? 0.5) : undefined
        this.gestureTool.onPointerMove(this.info(e, p, samples, pressures))
        return
      }
    }
  }

  private onPointerUp = (e: PointerEvent) => {
    const rec = this.pointers.get(e.pointerId)
    if (!rec) return
    const quickTap = rec.type === 'pen' && e.type === 'pointerup' && performance.now() - rec.downAt < TIP_TAP_MS && dist(rec.start, this.local(e)) < TIP_TAP_SLOP
    try {
      this.pointerUp(e)
    } finally {
      // The pen tip's quick taps (for the double-tap fallback): one, and the shapes before / after it.
      if (rec.type === 'pen' && this.tipTapStart?.id === e.pointerId) {
        this.lastTipTap = quickTap ? { p: rec.start, upAt: performance.now(), before: this.tipTapStart.count, after: this.editor.store.getAll().length } : null
        this.tipTapStart = null
      }
      if (this.eraserHold?.id === e.pointerId) {
        this.editor.setTool(this.eraserHold.tool)
        this.eraserHold = null
      }
      // Last pointer lifted: the UI catches up with everything that changed, right now.
      if (!this.pointers.size) this.editor.setInteracting(false)
    }
  }

  private pointerUp(e: PointerEvent) {
    const ed = this.editor
    const id = e.pointerId
    // A finger lifting ends a turning pinch: the view lands exactly where the fingers put it.
    if (this.mode === 'pinch' && e.type !== 'pointercancel') this.settleRotation()
    const record = this.pointers.get(id)
    if (!this.pointers.delete(id)) return
    this.palms.delete(id)
    const wasIgnored = this.ignored.delete(id)
    if (this.multiTouchBlocked && ![...this.pointers.values()].some((q) => q.type === 'touch')) this.multiTouchBlocked = false
    const cancelled = e.type === 'pointercancel'

    if (this.mode === 'radial') {
      if (id !== this.primary) return
      // Let go: what the finger points at is chosen; a cancelled touch chooses nothing.
      if (cancelled) ed.closeRadial()
      else ed.releaseRadial()
      this.mode = 'idle'
      this.primary = null
      return
    }
    if (this.mode === 'transform') {
      if (this.transform?.ids.includes(id)) this.endTransform(cancelled)
      return
    }
    if (this.mode === 'pinch') {
      const active = [...this.pointers.keys()].filter((p) => !this.ignored.has(p))
      if (active.length < 2) {
        if (!cancelled) this.checkTwoFingerTap(record)
        // The remaining finger must not suddenly start selecting.
        this.mode = 'idle'
        this.pinch = null
        this.primary = null
        for (const rest of this.pointers.keys()) this.ignored.add(rest)
      }
      return
    }
    if (wasIgnored || id !== this.primary) return

    this.clearLongPress()
    const info = this.info(e, this.local(e))
    const tool = this.gestureTool
    const penTap = this.penTap
    this.penTap = null
    if (this.mode === 'tool' && tool && penTap && !cancelled && ed.store.get(penTap.shapeId)) {
      tool.onCancel() // drop the dot / default shape the tap started
      if (penTap.para !== undefined) ed.toggleTask(penTap.shapeId, penTap.para)
      else ed.select([penTap.shapeId])
    } else if (this.mode === 'tool' && tool) {
      if (cancelled) tool.onCancel()
      else tool.onPointerUp(info)
    } else if (this.mode === 'double-tap' && tool && !cancelled) {
      tool.onDoubleTap?.(info)
    }
    if (this.mode === 'pan') ed.setCursor(this.spaceDown ? 'grab' : ed.tool.cursor)
    this.mode = 'idle'
    this.primary = null
    this.gestureTool = null
  }

  /**
   * Second finger landed while the first was on the selection: transform the selection with
   * both fingers (move, scale, rotate) as one undo step.
   */
  private startTransform(firstId: number, secondId: number) {
    const ed = this.editor
    this.cancelGesture() // the first finger's select gesture (and any partial move) is undone
    this.ignored.clear()
    const a = this.pointers.get(firstId)!
    const b = this.pointers.get(secondId)!
    this.mode = 'transform'
    this.lastTap = null
    ed.store.begin()
    this.transform = {
      ids: [firstId, secondId],
      a0: ed.screenToPage(a.p),
      b0: ed.screenToPage(b.p),
      initial: ed.getSelectedShapes(),
    }
  }

  private endTransform(cancelled: boolean) {
    const ed = this.editor
    if (cancelled) ed.store.cancel()
    else ed.store.commit()
    this.transform = null
    this.mode = 'idle'
    this.primary = null
    // The finger still down must not start anything new.
    for (const rest of this.pointers.keys()) this.ignored.add(rest)
  }

  /**
   * A two-finger tap = Undo. Only a deliberate one, never navigation or a resting hand:
   *  - close together where they touched down (under TWO_FINGER_GAP.max, 150 px; wider apart
   *    is thumb-and-finger navigation);
   *  - neither finger moved past the TAP_SLOP deadzone (12 px) from where it touched down;
   *  - brief: under TWO_FINGER_TAP_MS (250 ms) from the first finger down to the lift;
   *  - and a real pair of fingertips: small contacts, landing together; no pen (writing or
   *    hovering) and no palm just before.
   * `lifted` is the touch that just went up (the other is still down).
   */
  private checkTwoFingerTap(lifted?: ActivePointer) {
    const pinch = this.pinch
    const now = performance.now()
    if (!pinch || pinch.moved) return
    // A palm on the screen right now, or the pen down: the hand is there. (No cooldown after
    // the pen lifts: Undo works the instant it does.)
    if (this.palms.size || [...this.pointers.values()].some((q) => q.type === 'pen')) return
    const touches = [...this.pointers.values(), ...(lifted ? [lifted] : [])].filter((q) => q.type === 'touch')
    if (touches.length !== 2) return
    const [a, b] = touches
    // Brief: from the first finger touching down to now (resting fingers or a slow placement aren't taps).
    if (now - Math.min(a.downAt, b.downAt) > TWO_FINGER_TAP_MS) return
    // Neither finger moved past the deadzone from where it touched down.
    if (dist(a.start, a.p) > TAP_SLOP || dist(b.start, b.p) > TAP_SLOP) return
    if (Math.max(a.maxSize, b.maxSize) > FINGERTIP_MAX_PX) return
    if (Math.abs(a.downAt - b.downAt) > TWO_FINGER_TOGETHER_MS) return
    // Close together where they touched down (wide apart is navigating).
    const gap = dist(a.start, b.start)
    if (gap < TWO_FINGER_GAP.min || gap >= TWO_FINGER_GAP.max) return
    this.editor.undo()
  }

  // ---------- wheel ----------

  private onWheel = (e: WheelEvent) => {
    e.preventDefault()
    const ed = this.editor
    const p = this.local(e)
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? ed.viewportSize.h : 1
    let dx = e.deltaX * unit
    let dy = e.deltaY * unit

    if (e.ctrlKey || e.metaKey) {
      // Trackpad pinch (browsers report it as ctrl+wheel) or ctrl+mouse wheel.
      ed.zoomAt(p, ed.camera.z * Math.exp(-clamp(dy, -30, 30) * 0.01))
      return
    }
    // Mouse wheels step in large whole numbers on one axis; trackpads scroll smoothly on both.
    const isMouseWheel = e.deltaMode !== 0 || (dx === 0 && Number.isInteger(dy) && Math.abs(dy) >= 50)
    if (isMouseWheel && !e.shiftKey) {
      ed.zoomAt(p, ed.camera.z * Math.exp(-clamp(dy, -150, 150) * 0.002))
      return
    }
    if (e.shiftKey && dx === 0) {
      dx = dy
      dy = 0
    }
    ed.panBy(-dx, -dy)
  }

  // ---------- keyboard ----------

  private onKeyDown = (e: KeyboardEvent) => {
    if (isEditableTarget(e.target)) return
    const ed = this.editor
    const mod = e.ctrlKey || e.metaKey
    const key = e.key.toLowerCase()

    if (e.key === ' ') {
      e.preventDefault()
      if (!this.spaceDown) {
        this.spaceDown = true
        if (this.mode === 'idle') ed.setCursor('grab')
      }
      return
    }
    if (mod && key === 'z') {
      e.preventDefault()
      if (e.shiftKey) ed.redo()
      else ed.undo()
      return
    }
    if (mod && key === 'y') {
      e.preventDefault()
      ed.redo()
      return
    }
    if (mod && (key === 'c' || key === 'x' || key === 'v')) {
      e.preventDefault()
      if (key === 'c') ed.copy()
      else if (key === 'x') ed.cut()
      else ed.paste()
      return
    }
    if (mod && key === 'a') {
      e.preventDefault()
      ed.selectAll()
      return
    }
    if (mod || e.altKey) return

    switch (e.key) {
      case 'Delete':
      case 'Backspace':
        ed.deleteSelected()
        return
      case 'Escape':
        if (ed.quickPalette) ed.closeQuickPalette()
        else if (ed.contextMenu) ed.closeContextMenu()
        else if (this.mode === 'tool') this.cancelGesture()
        else ed.selectNone()
        return
      case '+':
      case '=':
        ed.zoomBy(1.25)
        return
      case '-':
        ed.zoomBy(0.8)
        return
      case '0':
        ed.resetZoom()
        return
      case '1':
        ed.zoomToFit()
        return
    }
    if (this.mode !== 'idle') return
    if (key === 'd' && e.shiftKey) return ed.setTool('highlight')
    const target = TOOL_KEYS[key]
    if (!target) return
    if (typeof target === 'string') ed.setTool(target)
    else {
      ed.setGeo(target.geo)
      ed.setTool('geo')
    }
  }

  private onKeyUp = (e: KeyboardEvent) => {
    if (e.key !== ' ') return
    this.spaceDown = false
    if (this.mode === 'idle') this.editor.setCursor(this.editor.tool.cursor)
  }

  /** Losing focus mid-gesture (app switch, alert) must not leave a gesture half done. */
  private onBlur = () => {
    this.spaceDown = false
    if (this.mode === 'transform') this.endTransform(true)
    this.cancelGesture()
    this.pinch = null
    this.pointers.clear()
    this.ignored.clear()
    this.palms.clear()
    this.editor.setInteracting(false)
  }
}
