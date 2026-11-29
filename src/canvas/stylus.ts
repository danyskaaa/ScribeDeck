/*
 * Hardware stylus shortcuts: the pen's own buttons and gestures (a side-button click, a
 * squeeze, a double tap on the barrel, the eraser end…) run an action of the user's choosing.
 *
 * Every way a pen reports one of these becomes a *signal* with a stable id:
 *  - from the page (PointerEvent): the barrel button (`button` 2 / `buttons & 2`), the eraser
 *    button (`button` 5 / `buttons & 32` while hovering), any other pen button bit;
 *  - from the page (KeyboardEvent): keys named Stylus… ("StylusButtonPrimary"…);
 *  - from the Android shell (MainActivity, the window event "universal-stylus-signal"): every
 *    key (211–214, vendor and unnamed ones by scan code) and every pen button going down,
 *    hovering or touching;
 *  - a heuristic, when turned on: two quick taps of the pen tip (InputManager).
 * Everything is logged (getStylusLog), for the diagnostics panel and the on-screen debugger.
 * A signal is bound to one of two gestures, Stylus tap and Stylus squeeze (defaults below; the
 * signal detector in the settings rebinds a vendor's own codes), and each gesture runs the
 * action chosen for it. One press often arrives several ways at once (the shell and the
 * WebView both report it): signals within SAME_PRESS_MS of the last one belong to that press
 * and are dropped.
 *
 * Settings are kept on this device (localStorage), not in the canvas.
 */

export type StylusGesture = 'tap' | 'squeeze'
export type StylusAction = 'eraser' | 'palette' | 'undo' | 'redo' | 'color' | 'select' | 'none'

export const STYLUS_ACTIONS: { value: StylusAction; label: string }[] = [
  { value: 'eraser', label: 'Toggle eraser' },
  { value: 'palette', label: 'Open tool palette' },
  { value: 'undo', label: 'Undo' },
  { value: 'redo', label: 'Redo' },
  { value: 'color', label: 'Color switcher' },
  { value: 'select', label: 'Selection mode' },
  { value: 'none', label: 'Do nothing' },
]

export type StylusSource = 'native-key' | 'native-motion' | 'native-touch' | 'native-broadcast' | 'native-info' | 'pointer' | 'mouse' | 'keyboard' | 'heuristic'

export interface StylusSignal {
  /** Stable id ("pointer:button2", "key:211", "motion:32"…), what a binding is kept under. */
  id: string
  /** What it is, for people ("Android key 211 · STYLUS_BUTTON_PRIMARY"). */
  label: string
  /** The raw code as reported. */
  raw: number | string
  /** Where it came from, and the event that carried it ("keydown", "ACTION_BUTTON_PRESS"…). */
  source: StylusSource
  type: string
  /** Which gesture it most likely is (Auto-bind's choice), when that can be told. */
  suggest?: StylusGesture
  /** More for the diagnostics (scan code, the input device…). */
  extra?: string
  /** The raw fields, for the live monitor ("KeyCode: 134", "ScanCode: 190", "Device: …"). */
  fields?: [string, string][]
}

export interface StylusSettings {
  tap: StylusAction
  squeeze: StylusAction
  /** Signals bound by the user (over the defaults); 'none' unbinds one. */
  bindings: Record<string, StylusGesture | 'none'>
  /**
   * Fallback for pens whose double tap reaches no app: two quick taps of the pen tip on the same
   * spot count as a Stylus tap (the first tap's dot is taken back). Off by default: it takes
   * over double taps with the pen.
   */
  tipDoubleTap: boolean
  /** The always-on live signal monitor: every raw signal shown at the top, with one-tap assign. */
  overlay: boolean
  /** Which kind of pen this is: found out ('auto'), or chosen. */
  profile: 'auto' | StylusProfile
}

/**
 * The kinds of pen, by what their hardware can send:
 *  - emr: a passive Wacom EMR pen (the Galaxy S Pen without Bluetooth, S25 Ultra on; Tab S
 *    pens): no battery, one barrel button, read when it's clicked hovering or drawing
 *    (BUTTON_STYLUS_PRIMARY / KEYCODE_STYLUS_BUTTON_PRIMARY / pointer button 2);
 *  - active: a powered pencil (Vivo, Huawei, Xiaomi, Honor…): squeeze, double tap, a second button;
 *  - standard: a plain stylus, or none: drawing, and the finger gestures.
 */
export type StylusProfile = 'emr' | 'active' | 'standard'

const KEY = 'conceptflow:stylus-shortcuts'
/** Signals this close together (ms) are one press reported more than once. */
export const SAME_PRESS_MS = 250

/** What each known signal means out of the box. */
export const DEFAULT_BINDINGS: Readonly<Record<string, StylusGesture>> = {
  'pointer:button2': 'squeeze',
  'pointer:button5': 'tap',
  'pointer:buttons32': 'tap',
  'key:211': 'squeeze', // KEYCODE_STYLUS_BUTTON_PRIMARY
  'key:212': 'tap', // KEYCODE_STYLUS_BUTTON_SECONDARY
  'key:214': 'tap', // KEYCODE_STYLUS_BUTTON_TAIL
  'motion:2': 'squeeze', // BUTTON_SECONDARY (some pens' side button)
  'motion:32': 'squeeze', // BUTTON_STYLUS_PRIMARY
  'motion:64': 'tap', // BUTTON_STYLUS_SECONDARY
  'webkey:StylusButtonPrimary': 'squeeze',
  'webkey:StylusButtonSecondary': 'tap',
  'heuristic:tip-double-tap': 'tap',
}

const DEFAULTS: StylusSettings = { tap: 'eraser', squeeze: 'palette', bindings: {}, tipDoubleTap: false, overlay: false, profile: 'auto' }

const ACTION_IDS = new Set(STYLUS_ACTIONS.map((a) => a.value))
const isAction = (v: unknown): v is StylusAction => typeof v === 'string' && ACTION_IDS.has(v as StylusAction)

function load(): StylusSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<StylusSettings> | null
    if (!raw || typeof raw !== 'object') return DEFAULTS
    const bindings: StylusSettings['bindings'] = {}
    for (const [k, v] of Object.entries(raw.bindings ?? {})) if (v === 'tap' || v === 'squeeze' || v === 'none') bindings[k] = v
    return {
      tap: isAction(raw.tap) ? raw.tap : DEFAULTS.tap,
      squeeze: isAction(raw.squeeze) ? raw.squeeze : DEFAULTS.squeeze,
      bindings,
      tipDoubleTap: raw.tipDoubleTap === true,
      overlay: raw.overlay === true,
      profile: raw.profile === 'emr' || raw.profile === 'active' || raw.profile === 'standard' ? raw.profile : 'auto',
    }
  } catch {
    return DEFAULTS
  }
}

let settings: StylusSettings = load()
const listeners = new Set<() => void>()
const notify = () => {
  for (const l of listeners) l()
}

export const getStylusSettings = () => settings
export function subscribeStylus(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function setStylusSettings(patch: Partial<StylusSettings>) {
  settings = { ...settings, ...patch }
  try {
    localStorage.setItem(KEY, JSON.stringify(settings))
  } catch {
    /* no storage: kept for this session */
  }
  notify()
}

/** Bind signals to a gesture ('none': they do nothing; null: back to their default). */
export function bindSignals(ids: readonly string[], to: StylusGesture | 'none' | null) {
  const bindings = { ...settings.bindings }
  for (const id of ids) {
    if (to === null || to === DEFAULT_BINDINGS[id]) delete bindings[id]
    else bindings[id] = to
  }
  setStylusSettings({ bindings })
}

/** The gesture a signal stands for, if any. */
export function gestureOf(id: string, s: StylusSettings = settings): StylusGesture | null {
  const b = s.bindings[id] ?? DEFAULT_BINDINGS[id]
  return b === 'tap' || b === 'squeeze' ? b : null
}

/** Auto-bind: the gesture a signal is best taken for (its own hint, else Stylus tap). */
export const autoGesture = (sig: StylusSignal): StylusGesture => sig.suggest ?? DEFAULT_BINDINGS[sig.id] ?? 'tap'

/* ---------- reading signals ---------- */

const ANDROID_KEYS: Record<number, string> = {
  0: 'UNKNOWN',
  95: 'SWITCH_CHARSET',
  110: 'BUTTON_MODE',
  211: 'STYLUS_BUTTON_PRIMARY',
  212: 'STYLUS_BUTTON_SECONDARY',
  213: 'STYLUS_BUTTON_TERTIARY',
  214: 'STYLUS_BUTTON_TAIL',
  219: 'ASSIST',
  231: 'VOICE_ASSIST',
}
const ANDROID_BUTTONS: Record<number, string> = {
  1: 'BUTTON_PRIMARY',
  2: 'BUTTON_SECONDARY',
  4: 'BUTTON_TERTIARY',
  32: 'BUTTON_STYLUS_PRIMARY',
  64: 'BUTTON_STYLUS_SECONDARY',
}
const POINTER_BITS: Record<number, string> = { 2: 'barrel', 4: 'middle', 8: 'back', 16: 'forward', 32: 'eraser' }

/**
 * A pen's button signal in a pointer event, if it has one. Buttons count when they go down
 * (`prevButtons`: the buttons the pen had before; a hover move reports a press as a new bit).
 * The eraser end touching (`buttons & 32` on pointerdown, pointerType "eraser") is no signal: it
 * erases (see InputManager). A pen landing with no pressure at all is reported (a few firmwares
 * send their barrel gesture so), but bound to nothing until the user binds it.
 */
export function pointerSignal(
  e: Pick<PointerEvent, 'pointerType' | 'button' | 'buttons' | 'type'> & { pressure?: number },
  prevButtons = 0,
): StylusSignal | null {
  if (e.pointerType !== 'pen') return null
  const down = e.type === 'pointerdown'
  const sig = (id: string, label: string, raw: number | string, suggest?: StylusGesture): StylusSignal => ({ id, label, raw, source: 'pointer', type: e.type, ...(suggest ? { suggest } : {}) })
  // The eraser end writing (a press with pressure; a pressureless one is the button clicked hovering).
  if (down && (e.buttons & 32) !== 0 && e.pressure !== 0) return null
  const fresh = (bit: number) => (e.buttons & bit) !== 0 && (prevButtons & bit) === 0
  // `button` names the button that changed: a press on pointerdown, or (on a move) when its bit is now set.
  const pressed = (button: number, bit: number) => e.button === button && (down || (e.buttons & bit) !== 0) && (prevButtons & bit) === 0
  if (pressed(5, 32)) return sig('pointer:button5', 'Pen button 5 (eraser button)', 5, 'tap')
  if (pressed(2, 2)) return sig('pointer:button2', 'Pen button 2 (barrel button)', 2, 'squeeze')
  if (fresh(32)) return sig('pointer:buttons32', 'Pen buttons & 32 (eraser button)', 32, 'tap')
  if (fresh(2)) return sig('pointer:button2', 'Pen button 2 (barrel button)', 2, 'squeeze')
  for (const bit of [4, 8, 16, 64, 128, 256]) if (fresh(bit)) return sig(`pointer:buttons${bit}`, `Pen buttons & ${bit}${POINTER_BITS[bit] ? ` (${POINTER_BITS[bit]})` : ''}`, bit)
  if (down && e.button > 0 && e.button !== 2 && e.button !== 5) return sig(`pointer:button${e.button}`, `Pen button ${e.button}`, e.button)
  if (down && e.button === 0 && e.pressure === 0) return sig('pointer:zero-pressure', 'Pen press with no pressure', 0)
  return null
}

/** A stylus key in a keyboard event (Chrome names them Stylus…), if it is one. */
export function keySignal(e: Pick<KeyboardEvent, 'key' | 'code' | 'repeat'>): StylusSignal | null {
  if (!e.key && !e.code) return null
  if (e.repeat) return null
  const name = /^Stylus/i.test(e.key) ? e.key : /^Stylus/i.test(e.code) ? e.code : null
  if (!name) return null
  return { id: `webkey:${name}`, label: `Key “${name}”`, raw: name, source: 'keyboard', type: 'keydown', ...(/primary/i.test(name) ? { suggest: 'squeeze' as const } : /secondary|tail/i.test(name) ? { suggest: 'tap' as const } : {}) }
}

/**
 * What the Android shell sends ("raw-hardware-signal", MainActivity / StylusBridgePlugin):
 * `source` 'key' (a KeyEvent: keyCode, scanCode, action 'down' | 'up'), 'motion' / 'touch' (a
 * pen button, hovering / touching), 'pointer-device' (a mouse-like device's button),
 * 'broadcast' (an intent: intentAction, a media key's keyCode), 'device' (an input device
 * added / removed / changed) or 'motion-other' (a joystick-like HID); `type` its reading
 * ('squeeze', 'tap', …). Earlier shells sent { type, source, code } ("universal-stylus-signal")
 * and { action, rawCode, source } ("native-stylus-action").
 */
export interface NativeStylusDetail {
  type?: string
  source?: 'key' | 'motion' | 'touch' | 'pointer-device' | 'broadcast' | 'device' | 'motion-other'
  path?: string
  code?: number
  keyCode?: number
  scanCode?: number
  action?: string
  repeat?: number
  metaState?: number
  button?: number
  buttonState?: number
  tool?: number
  event?: string
  device?: string
  deviceName?: string
  deviceSources?: number
  intentAction?: string
  extras?: string
  rawCode?: number
}

/** What a raw native event is: a signal to act on (`act`), or only something to show. */
export interface NativeReading {
  signal: StylusSignal
  act: boolean
}

/** Keys seen going down lately (a key that only ever reports going up still counts, on its up). */
const keysDown = new Map<string, number>()

/** Read what the Android shell sent. */
export function readNative(d: NativeStylusDetail, now = performance.now()): NativeReading | null {
  if (!d) return null
  const code = d.code ?? d.keyCode ?? d.rawCode
  const kind = d.type ?? (d.source === undefined || d.source === 'key' || d.source === 'motion' ? d.action : undefined)
  const suggest: StylusGesture | undefined = kind === 'squeeze' ? 'squeeze' : kind === 'tap' ? 'tap' : undefined
  const deviceName = d.deviceName ?? d.device ?? ''
  const extra = [d.scanCode ? `scan ${d.scanCode}` : '', deviceName].filter(Boolean).join(' · ') || undefined
  const dev: [string, string][] = deviceName ? [['Device', deviceName]] : []
  const base = { ...(suggest ? { suggest } : {}), ...(extra ? { extra } : {}) }

  if (d.source === 'broadcast') {
    const a = d.intentAction ?? '?'
    if (d.action === 'up') return null
    const k = d.keyCode !== undefined && d.keyCode >= 0 ? `:key${d.keyCode}` : ''
    return {
      act: true,
      signal: {
        id: `broadcast:${a}${k}`, label: `Broadcast ${a}${k ? ` (key ${d.keyCode})` : ''}`, raw: a, source: 'native-broadcast', type: 'Intent',
        ...(d.extras ? { extra: d.extras } : {}),
        fields: [['Intent', a], ...(k ? [['KeyCode', String(d.keyCode)] as [string, string]] : []), ...(d.extras ? [['Extras', d.extras] as [string, string]] : [])],
      },
    }
  }
  if (d.source === 'device' || d.source === 'motion-other') {
    const what = d.source === 'device' ? `Input device ${d.action ?? ''}: ${deviceName || `#${code}`}` : `HID motion ${d.action ?? ''} (source ${code})`
    return { act: false, signal: { id: `${d.source}:${code ?? '?'}`, label: what, raw: code ?? '', source: 'native-info', type: d.source, fields: [['Event', what], ...dev] } }
  }
  if (typeof code !== 'number') return null
  if (d.source === 'motion' || d.source === 'touch' || d.source === 'pointer-device') {
    if (d.action === 'release') return null
    const name = ANDROID_BUTTONS[code]
    const hid = d.source === 'pointer-device'
    return {
      act: true,
      signal: {
        id: `${hid ? 'hid-button' : 'motion'}:${code}`,
        label: `${hid ? 'Device button' : 'Android button'} ${code}${name ? ` · ${name}` : ''}${d.source === 'touch' ? ' (touching)' : ''}`,
        raw: code, source: d.source === 'touch' ? 'native-touch' : 'native-motion', type: d.path ?? d.event ?? 'MotionEvent', ...base,
        fields: [['Button', `${code}${name ? ` ${name}` : ''}`], ['ButtonState', String(d.buttonState ?? '')], ...dev],
      },
    }
  }
  // A key. Unnamed ones (an older Android, a vendor's own) are told apart by their scan code.
  const id = code === 0 && d.scanCode ? `scan:${d.scanCode}` : `key:${code}`
  const name = d.event?.replace(/^KEYCODE_/, '') || ANDROID_KEYS[code]
  const signal: StylusSignal = {
    id,
    label: id.startsWith('scan:') ? `Android scan code ${d.scanCode} (no key code)` : `Android key ${code}${name ? ` · ${name}` : ''}`,
    raw: id.startsWith('scan:') ? d.scanCode! : code,
    source: 'native-key',
    type: `KeyEvent ${d.action ?? 'down'}${d.path ? ` (${d.path})` : ''}`,
    ...base,
    fields: [['KeyCode', `${code}${name ? ` ${name}` : ''}`], ['ScanCode', String(d.scanCode ?? 0)], ...dev],
  }
  // (Older shells put the gesture in `action`: a press.)
  const action = d.action === 'up' || d.action === 'multiple' ? d.action : 'down'
  if (action === 'down') {
    if (d.repeat) return { act: false, signal }
    keysDown.set(id, now)
    return { act: true, signal }
  }
  if (action === 'up') {
    const downAt = keysDown.get(id)
    keysDown.delete(id)
    // Its down was seen: the press is done. Only an up: that's the press.
    return downAt !== undefined && now - downAt < 5000 ? null : { act: true, signal }
  }
  return { act: false, signal }
}

/** The signal the Android shell sent (when it's one to act on). */
export function nativeSignal(d: NativeStylusDetail): StylusSignal | null {
  const r = readNative(d)
  return r?.act ? r.signal : null
}

/** A DOM key outside typing (a Bluetooth HID pen can send F-keys, media keys…). */
export function domKeySignal(e: Pick<KeyboardEvent, 'key' | 'code' | 'repeat' | 'keyCode'>): StylusSignal | null {
  if (e.repeat) return null
  const stylus = keySignal(e)
  if (stylus) return stylus
  if (/^(Shift|Control|Alt|Meta|CapsLock|Fn|AltGraph)$/.test(e.key)) return null
  const name = e.key && e.key !== 'Unidentified' ? e.key : `Unidentified:${e.keyCode}`
  return {
    id: `webkey:${name}`, label: `Key “${name}”${e.code ? ` (${e.code})` : ''}`, raw: name, source: 'keyboard', type: 'keydown',
    fields: [['Key', name], ['Code', e.code || '—'], ['KeyCode', String(e.keyCode ?? '')]],
  }
}

/* ---------- the device's pen (profile) ---------- */

/** What the Android shell says about the device and its styluses ("stylus-device-info"). */
export interface StylusDeviceInfo {
  manufacturer?: string
  brand?: string
  model?: string
  sdk?: number
  styluses?: { name: string; vendorId?: number; productId?: number; bluetooth?: boolean; external?: boolean }[]
}

let deviceInfo: StylusDeviceInfo | null = null
/** What the pen has shown so far (this session): a pen at all, and which signals. */
let penSeen = false
const signalsSeen = new Set<string>()

export const getStylusDevice = () => deviceInfo
export function setStylusDevice(info: StylusDeviceInfo | null) {
  deviceInfo = info
  notify()
}
/** A pen was used (pointerType "pen"): enough to tell "a plain stylus" from "none". */
export function notePen() {
  if (penSeen) return
  penSeen = true
  notify()
}

const ACTIVE_PEN_MAKERS = /vivo|iqoo|huawei|honor|xiaomi|redmi|poco|oppo|oneplus|realme|lenovo|motorola|nothing/i
const EMR_NAME = /wacom|e-?pen|sec_e|s ?pen|emr/i

export interface DetectedProfile {
  profile: StylusProfile
  /** "Wacom EMR stylus / S Pen", "Active smart pencil", "Standard stylus", "No stylus yet". */
  label: string
  /** Why (for the settings). */
  reason: string
}

/** The kind of pen on this device, from what the shell describes and what the pen has sent. */
export function detectProfile(info: StylusDeviceInfo | null = deviceInfo, seen: ReadonlySet<string> = signalsSeen, pen = penSeen, ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''): DetectedProfile {
  const pens = info?.styluses ?? []
  const maker = `${info?.manufacturer ?? ''} ${info?.brand ?? ''}`
  const emrPen = pens.find((p) => EMR_NAME.test(p.name))
  const btPen = pens.find((p) => p.bluetooth)
  const multiButton = [...seen].some((id) => /^(key:21[234]|motion:64|pointer:button5|pointer:buttons32|webkey:.*Secondary)/.test(id))
  if (multiButton || btPen) return { profile: 'active', label: 'Active smart pencil', reason: btPen ? `Bluetooth stylus “${btPen.name}”` : 'The pen sent a second button, a tap or a squeeze' }
  if (emrPen) return { profile: 'emr', label: 'Wacom EMR stylus / S Pen', reason: `Pen digitizer “${emrPen.name}”: one barrel button, no battery` }
  if (/samsung/i.test(maker) && pens.length) return { profile: 'emr', label: 'Wacom EMR stylus / S Pen', reason: `${info?.model ?? 'Samsung'} with a pen digitizer` }
  if (ACTIVE_PEN_MAKERS.test(maker) && (pens.length || pen)) return { profile: 'active', label: 'Active smart pencil', reason: `${info?.manufacturer ?? ''} ${info?.model ?? ''}`.trim() + ' with a stylus' }
  if (!info && /SM-[STXPN]\d/.test(ua) && pen) return { profile: 'emr', label: 'Wacom EMR stylus / S Pen', reason: 'A Samsung device with a pen' }
  if (seen.has('pointer:button2') || seen.has('motion:32') || seen.has('key:211')) return { profile: 'emr', label: 'Stylus with a barrel button', reason: 'The pen sent one barrel button' }
  if (pens.length || pen) return { profile: 'standard', label: 'Standard stylus', reason: pens.length ? `Stylus input “${pens[0].name}”, no buttons seen yet` : 'A pen was used; no buttons seen yet' }
  return { profile: 'standard', label: 'No stylus yet', reason: 'Draw with the pen, or press its button, to detect it' }
}

/** The profile in use: the one chosen, else the one found. */
export const activeProfile = (s: StylusSettings = settings): StylusProfile => (s.profile === 'auto' ? detectProfile().profile : s.profile)

/* ---------- dispatch ---------- */

export interface StylusDetection {
  /** Every signal of the last press, first one first. */
  signals: StylusSignal[]
  at: number
}

/** One line of the signal log (diagnostics, the on-screen debugger). */
export interface StylusLogEntry {
  n: number
  at: number
  signal: StylusSignal
  /** The gesture it's bound to, and what happened: run, a repeat of the same press, unbound, or only shown. */
  gesture: StylusGesture | null
  outcome: 'ran' | 'same-press' | 'unbound' | 'diagnostics' | 'info'
  action?: StylusAction
}

const LOG_MAX = 40
let log: StylusLogEntry[] = []
let logN = 0
let detecting = false
let detection: StylusDetection | null = null
let lastSignalAt = -Infinity
let handler: ((gesture: StylusGesture, action: StylusAction, at: { x: number; y: number } | null) => void) | null = null

/** Every stylus signal lately, newest first. */
export const getStylusLog = () => log
export function clearStylusLog() {
  log = []
  notify()
}

/** The canvas runs the actions (one handler; set by the input manager). */
export function setStylusHandler(fn: typeof handler) {
  handler = fn
  if (fn) listen()
}

/** Diagnostics (the settings' panel): while on, signals are shown, not acted on. */
export function setStylusDetecting(on: boolean) {
  detecting = on
  if (on) detection = null
  notify()
}
export const isStylusDetecting = () => detecting
export const getStylusDetection = () => detection

/** Events already dispatched, and what came of them (the window and the canvas can both see one). */
const seen = new WeakMap<Event, boolean>()

/**
 * A stylus signal happened (`at`: where the pen is, in client px, when known). Returns whether
 * it belongs to a stylus shortcut (bound, a repeat of one, or being diagnosed): the event that
 * carried it must then do nothing else.
 */
export function dispatchStylusSignal(sig: StylusSignal, at: { x: number; y: number } | null = null, event?: Event, now = performance.now()): boolean {
  if (event) {
    const before = seen.get(event)
    if (before !== undefined) return before
  }
  const r = dispatch(sig, at, now)
  if (event) seen.set(event, r)
  return r
}

function dispatch(sig: StylusSignal, at: { x: number; y: number } | null, now: number): boolean {
  const samePress = now - lastSignalAt < SAME_PRESS_MS
  const gesture = gestureOf(sig.id)
  if (sig.source !== 'heuristic') signalsSeen.add(sig.id)
  // (Everything after this tells the subscribers: the log and the detected pen changed.)
  const record = (outcome: StylusLogEntry['outcome'], action?: StylusAction) => {
    log = [{ n: ++logN, at: now, signal: sig, gesture, outcome, ...(action ? { action } : {}) }, ...log].slice(0, LOG_MAX)
  }
  if (detecting) {
    lastSignalAt = now
    if (samePress && detection) {
      if (!detection.signals.some((s) => s.id === sig.id)) detection = { ...detection, signals: [...detection.signals, sig] }
    } else detection = { signals: [sig], at: now }
    record('diagnostics')
    notify()
    return true
  }
  if (!gesture) {
    record('unbound')
    notify()
    return false
  }
  if (samePress) {
    record('same-press')
    notify()
    return true
  }
  lastSignalAt = now
  const action = settings[gesture]
  record('ran', action)
  notify()
  if (action !== 'none') handler?.(gesture, action, at)
  return true
}

/** Something to show, not to act on (an input device connecting, other HID motion). */
function logInfo(sig: StylusSignal, now = performance.now()) {
  log = [{ n: ++logN, at: now, signal: sig, gesture: null, outcome: 'info' as const }, ...log].slice(0, LOG_MAX)
  notify()
}

/** The pen's buttons as last seen (any pen event, anywhere), to see one go down. */
let penButtons = 0

/**
 * A pen event's button signal, dispatched once however many listeners see the event (the
 * window's capture listener, then the canvas). True: it was a stylus shortcut; the event must
 * do nothing else.
 */
export function penEventSignal(e: PointerEvent): boolean {
  const before = seen.get(e)
  if (before !== undefined) return before
  if (e.pointerType !== 'pen' && (e.pointerType as string) !== 'eraser') return false
  if (!penSeen) notePen()
  const sig = pointerSignal(e, e.type === 'pointerdown' ? 0 : penButtons)
  penButtons = e.buttons
  const r = sig ? dispatch(sig, { x: e.clientX, y: e.clientY }, performance.now()) : false
  seen.set(e, r)
  return r
}

/** The events the Android shell sends: the current one, and those of earlier versions. */
export const NATIVE_STYLUS_EVENTS = ['raw-hardware-signal', 'universal-stylus-signal', 'native-stylus-action'] as const
// ("native-stylus-gesture" carries the same tap / squeeze signals again: not listened to twice.)

const isEditable = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')

/*
 * Everything that isn't the canvas's own: the shell's raw signals (window events), and in the
 * capture phase on the window, ahead of everything else on the page: keys (outside text fields;
 * a Bluetooth HID pen may type F-keys, media keys, Enter…), mouse buttons (a pen pretending to
 * be a mouse: buttons 1–4, auxclick, a context menu with no finger or pen down), and pen buttons
 * anywhere (pointerdown / pointermove / pointerrawupdate).
 */
let listening = false
function listen() {
  if (listening || typeof window === 'undefined') return
  listening = true
  const known = (window as unknown as { cfStylusDevice?: StylusDeviceInfo }).cfStylusDevice
  if (known) setStylusDevice(known)
  window.addEventListener('stylus-device-info', (e) => setStylusDevice((e as CustomEvent<StylusDeviceInfo>).detail ?? null))
  for (const name of NATIVE_STYLUS_EVENTS) {
    window.addEventListener(name, (e) => {
      const r = readNative((e as CustomEvent<NativeStylusDetail>).detail)
      if (!r) return
      if (r.act) dispatchStylusSignal(r.signal, null, e)
      else logInfo(r.signal)
    })
  }

  const swallow = (e: Event) => {
    e.preventDefault()
    e.stopImmediatePropagation()
  }
  const webKeysDown = new Set<string>()
  window.addEventListener(
    'keydown',
    (e) => {
      if (isEditable(e.target) && !detecting) return
      const sig = domKeySignal(e)
      if (!sig) return
      webKeysDown.add(sig.id)
      if (dispatchStylusSignal(sig, null, e)) swallow(e)
    },
    true,
  )
  window.addEventListener(
    'keyup',
    (e) => {
      if (isEditable(e.target) && !detecting) return
      const sig = domKeySignal({ key: e.key, code: e.code, keyCode: e.keyCode, repeat: false })
      if (!sig) return
      // Only a key that never reported going down counts on its way up.
      if (webKeysDown.delete(sig.id)) return
      if (dispatchStylusSignal({ ...sig, type: 'keyup' }, null, e)) swallow(e)
    },
    true,
  )

  let pointersDown = 0
  let lastMouse = { button: -1, at: -Infinity }
  const mouseSignal = (button: number, type: string): StylusSignal => ({
    id: `mouse:button${button}`,
    label: `Mouse button ${button}${['', ' (middle)', ' (right)', ' (back)', ' (forward)'][button] ?? ''}`,
    raw: button, source: 'mouse', type,
    fields: [['MouseButton', String(button)], ['Event', type]],
  })
  const onPointer = (e: PointerEvent) => {
    if (e.type === 'pointerdown') pointersDown++
    else if (e.type === 'pointerup' || e.type === 'pointercancel') pointersDown = Math.max(0, pointersDown - 1)
    if (e.pointerType === 'mouse') {
      if (e.type !== 'pointerdown' || e.button < 1) return
      lastMouse = { button: e.button, at: performance.now() }
      if (dispatchStylusSignal(mouseSignal(e.button, 'pointerdown'), { x: e.clientX, y: e.clientY }, e)) swallow(e)
      return
    }
    if (e.type === 'pointerup' || e.type === 'pointercancel') {
      if (e.pointerType === 'pen') penButtons = e.buttons
      return
    }
    // Pen buttons, anywhere: while diagnosing, the panel over the canvas mustn't take the press.
    if (penEventSignal(e) && detecting) swallow(e)
  }
  for (const t of ['pointerdown', 'pointermove', 'pointerrawupdate', 'pointerup', 'pointercancel']) window.addEventListener(t, onPointer as EventListener, true)
  window.addEventListener(
    'auxclick',
    (e) => {
      // (Already counted as its pointerdown.)
      if (e.button === lastMouse.button && performance.now() - lastMouse.at < 1000) return
      if (dispatchStylusSignal(mouseSignal(e.button, 'auxclick'), { x: e.clientX, y: e.clientY }, e)) swallow(e)
    },
    true,
  )
  window.addEventListener(
    'contextmenu',
    (e) => {
      // A context menu with no finger or pen on the screen: a device's button, not a long press.
      const type = (e as PointerEvent).pointerType
      if (pointersDown > 0 || (type && type !== 'mouse')) return
      const sig: StylusSignal = { id: 'dom:contextmenu', label: 'Context menu (no press)', raw: 'contextmenu', source: 'mouse', type: 'contextmenu', fields: [['Event', 'contextmenu']] }
      if (dispatchStylusSignal(sig, { x: e.clientX, y: e.clientY }, e)) swallow(e)
    },
    true,
  )
}
