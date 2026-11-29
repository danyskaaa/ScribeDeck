const listeners: Record<string, ((e: any) => void)[]> = {}
const winListeners: Record<string, ((e: any) => void)[]> = {}
let timers: { fn: () => void; id: number }[] = []
let tid = 0
;(globalThis as any).window = { innerWidth: 1000, innerHeight: 700, addEventListener: (t: string, fn: any) => ((winListeners[t] ??= []).push(fn)), removeEventListener() {}, devicePixelRatio: 1, setTimeout: (fn: () => void) => { timers.push({ fn, id: ++tid }); return tid }, clearTimeout: (id: number) => { timers = timers.filter((t) => t.id !== id) } }
;(globalThis as any).document = { createElement: () => ({ getContext: () => ({ font: '', measureText(t: string) { return { width: t.length * parseFloat(this.font.match(/(\d+(\.\d+)?)px/)![1]) * 0.5 } } }) }) }
const el: any = { addEventListener: (t: string, fn: any) => ((listeners[t] ??= []).push(fn)), removeEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }), setPointerCapture() {}, style: {} }
import { Editor } from '../src/canvas/editor'
import { InputManager } from '../src/canvas/input'
let fails = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); if (!c) fails++ }
let clock = 1000
;(globalThis as any).performance = { now: () => clock }
const ed = new Editor(); ed.setViewportSize(800, 600); new InputManager(el, ed).attach()
const fire = (type: string, id: number, pt: string, x: number, y: number, extra: any = {}) => listeners[type]?.forEach((fn) => fn({ type, pointerId: id, pointerType: pt, clientX: x, clientY: y, button: 0, buttons: 0, pressure: 0.5, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, preventDefault() {}, ...extra }))
const near = (a: number, b: number, e = 1) => Math.abs(a - b) <= e
const reset = () => { ed.store.load([]); ed.selectNone(); ed.setTool('draw'); ed.setCamera({ x: 0, y: 0, z: 1 }) }
const shapes = () => ed.store.getAll()
const tap = (x: number, y: number, pt = 'pen') => { fire('pointerdown', 7, pt, x, y); fire('pointerup', 7, pt, x, y); clock += 1000 }
void winListeners; void tap
const st = () => ({ ...ed.style, size: 4 })
const flush = () => { const t = timers; timers = []; t.forEach((x) => x.fn()) }
const P = 'src/' // run from the project root (see README)
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { getBounds, getStrokeWidth } from '../src/canvas/geometry'
import { recognizeStroke } from '../src/canvas/recognize'
import { getSelectionUi } from '../src/canvas/selection'
import { handwrittenFontSize } from '../src/canvas/editor'
import { betterReading, plausibility, splitLines, straightenLine, writingAngle } from '../src/lib/handwriting'
let seed = 11
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5 }

// ---- 1. thickness beyond 30 px ----
reset(); ed.setTool('draw'); ed.setStyle({ size: 80, dash: 'solid' })
fire('pointerdown', 9, 'mouse', 100, 300); for (let i = 1; i < 10; i++) fire('pointermove', 9, 'mouse', 100 + i * 30, 300); fire('pointerup', 9, 'mouse', 370, 300); timers = []; clock += 2000
const thick = shapes()[0]
ok(getStrokeWidth(thick) === 80 && near(getBounds(thick).h, 80, 1), `an 80 px stroke draws 80 px wide (bounds h ${getBounds(thick).h})`)
ed.select([thick.id]); ed.setSelectionSize(150)
ok(getStrokeWidth(ed.store.get(thick.id)!) === 150, 'the menu can set 150 px')
const sp = readFileSync(P + 'components/rail/StrokePopover.tsx', 'utf8')
ok(!sp.includes('Math.min(shown, 28)') && sp.includes('Math.ceil(shown) + 12'), 'the thickness preview is drawn at the true width (no 28 px clip)')
ed.setStyle({ size: 4, dash: 'draw' })

// ---- 2. eyedropper icon and recent colours ----
const icons = readFileSync(P + 'components/icons.tsx', 'utf8')
ok(icons.includes('A pipette') && !icons.includes("M14.5 4.5l5 5M13 6l5 5"), 'the eyedropper has a new pipette icon')
const rail = readFileSync(P + 'components/rail/ToolRail.tsx', 'utf8')
ok(/prevTool\.current === 'eyedropper' && toolNow !== 'eyedropper'\) record\(editor\.style\.color\)/.test(rail), 'a colour taken with the eyedropper is recorded in the recent colours')

// ---- 3. perfect circles and squares ----
const ring = (cx: number, cy: number, rx: number, ry: number, wob = 3): any[] => Array.from({ length: 61 }, (_, i) => ({ x: cx + Math.cos((i / 60) * Math.PI * 2) * rx + rnd() * wob, y: cy + Math.sin((i / 60) * Math.PI * 2) * ry + rnd() * wob }))
const rect = (x: number, y: number, w: number, h: number): any[] => { const c = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]; const o: any[] = []; for (let k = 0; k < 4; k++) for (let i = 0; i < 12; i++) { const a = c[k], b = c[(k + 1) % 4]; o.push({ x: a[0] + (b[0] - a[0]) * i / 12 + rnd() * 3, y: a[1] + (b[1] - a[1]) * i / 12 + rnd() * 3 }) } o.push({ x: x + 2, y: y + 1 }); return o }
let r: any = recognizeStroke(ring(300, 300, 100, 85), 1)
ok(r?.kind === 'ellipse' && near(r.box.w, r.box.h, 0.01) && !r.rotation, `a slightly oval hand-drawn circle becomes a true circle (${r?.box.w.toFixed(0)}×${r?.box.h.toFixed(0)})`)
r = recognizeStroke(ring(300, 300, 100, 60), 1)
ok(r?.kind === 'ellipse' && r.box.w > r.box.h * 1.4, 'a clearly oval one stays an ellipse')
r = recognizeStroke(rect(100, 100, 200, 178), 1)
ok(r?.kind === 'rectangle' && near(r.box.w, r.box.h, 0.01), `a nearly square rectangle becomes a square (${r?.box.w.toFixed(0)}×${r?.box.h.toFixed(0)})`)
r = recognizeStroke(rect(100, 100, 240, 140), 1)
ok(r?.kind === 'rectangle' && r.box.w > r.box.h * 1.4, 'a clear rectangle stays a rectangle')

// ---- 4. resize guides ----
reset()
ed.createShapes([
  { id: 'a', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 100, h: 100, style: st() },
  { id: 'b', type: 'geo', geo: 'rectangle', x: 100, y: 300, w: 203, h: 80, style: st() },
] as any)
ed.setTool('select'); ed.select(['a'])
const ui = getSelectionUi(ed) as any
const e = ui.handles.find((h: any) => h.id === 'e')
fire('pointerdown', 5, 'mouse', e.p.x, e.p.y)
let seen = 0
for (let i = 1; i <= 10; i++) { fire('pointermove', 5, 'mouse', e.p.x + i * 10.05, e.p.y); seen = Math.max(seen, ed.guides.length) }
const gb = getBounds(ed.store.get('a')!), bb = getBounds(ed.store.get('b')!)
ok(near(gb.x + gb.w, bb.x + bb.w, 0.01), `dragging the right edge near another object's right edge snaps to it (${(gb.x + gb.w).toFixed(2)} vs ${(bb.x + bb.w).toFixed(2)})`)
ok(seen > 0, `and shows an alignment guide (${seen})`)
fire('pointerup', 5, 'mouse', e.p.x + 100.5, e.p.y); clock += 1000
ok(ed.guides.length === 0, 'the guide goes away on release')
// Same height as another object.
ed.select(['a'])
const s2 = (getSelectionUi(ed) as any).handles.find((h: any) => h.id === 's')
fire('pointerdown', 5, 'mouse', s2.p.x, s2.p.y)
fire('pointermove', 5, 'mouse', s2.p.x, s2.p.y - 10); fire('pointermove', 5, 'mouse', s2.p.x, s2.p.y - 18.5)
ok(near(getBounds(ed.store.get('a')!).h, getBounds(ed.store.get('b')!).h, 0.01), `resizing to about another object's height snaps to it exactly (${getBounds(ed.store.get('a')!).h.toFixed(2)})`)
ok(ed.guides.length > 0, 'with guides marking both sizes')
ok(near(getBounds(ed.store.get('a')!).y, 98, 0.01), 'the opposite side stays exactly where it was')
fire('pointerup', 5, 'mouse', s2.p.x, s2.p.y - 18.5); clock += 1000
const before = getBounds(ed.store.get('a')!)
ed.select(['a'])
const s3 = (getSelectionUi(ed) as any).handles.find((h: any) => h.id === 'e')
listeners.pointerdown.forEach((fn) => fn({ type: 'pointerdown', pointerId: 6, pointerType: 'mouse', clientX: s3.p.x, clientY: s3.p.y, button: 0, buttons: 1, altKey: true, shiftKey: false, ctrlKey: false, metaKey: false, preventDefault() {} }))
listeners.pointermove.forEach((fn) => fn({ type: 'pointermove', pointerId: 6, pointerType: 'mouse', clientX: s3.p.x - 1, clientY: s3.p.y, button: 0, buttons: 1, altKey: true, shiftKey: false, ctrlKey: false, metaKey: false, preventDefault() {} }))
ok(near(getBounds(ed.store.get('a')!).w, before.w - 1, 0.05), `Alt turns snapping off (a 1 px drag moves it 1 px, away from the matching width: ${getBounds(ed.store.get('a')!).w.toFixed(2)})`)
listeners.pointerup.forEach((fn) => fn({ type: 'pointerup', pointerId: 6, pointerType: 'mouse', clientX: s3.p.x - 1, clientY: s3.p.y, button: 0, altKey: true, preventDefault() {} })); clock += 1000

// ---- 5. handwriting ----
const mk = (pts: number[][], id: string): any => ({ id, type: 'draw', x: 0, y: 0, points: pts.flat(), style: st() })
// "успешный успех"-like: cursive words with descenders (у), a breve (й), a tall capital.
const wordStroke = (x0: number, y0: number, n: number, id: string) => mk(Array.from({ length: n * 6 }, (_, i) => [x0 + i * 4, y0 + 15 + Math.sin(i * 1.1) * 12 + (i % 17 === 3 ? 22 : 0)]), id)
const line1 = [
  mk([[100, 100], [108, 130], [116, 100], [110, 150], [104, 162]], 'у'), // у with a long tail
  wordStroke(122, 100, 14, 'w1'),
  mk([[300, 88], [304, 84], [308, 88]], 'breve'),
  wordStroke(340, 100, 9, 'w2'),
  mk([[470, 80], [500, 80]], 'T-bar'), mk([[485, 80], [485, 130]], 'T-stem'),
]
ok(writingAngle(line1, getBounds) === 0, `level writing with tails and a capital Т stays level (${(writingAngle(line1, getBounds) * 180 / Math.PI).toFixed(1)}°)`)
const tilt = (ss: any[], deg: number) => { const a = deg * Math.PI / 180, c = { x: 300, y: 120 }; return ss.map((q) => ({ ...q, points: q.points.map((v: number, i: number) => i % 2 ? c.y + (q.points[i - 1] - c.x) * Math.sin(a) + (v - c.y) * Math.cos(a) : c.x + (v - c.x) * Math.cos(a) - (q.points[i + 1] - c.y) * Math.sin(a)) })) }
ok(writingAngle(tilt(line1, 4), getBounds) === 0, 'a slight 4° tilt counts as level (no askew text)')
ok(Math.abs(writingAngle(tilt(line1, 25), getBounds) - 25 * Math.PI / 180) < 4 * Math.PI / 180, 'a clear 25° tilt is still found')
const lines = splitLines(line1, getBounds)
ok(lines.length === 1 && lines[0].length === line1.length, `the й breve, the у tail and the Т bar all stay on one line (${lines.map((l) => l.length)})`)
const mk2 = (id: string, x: number, y: number, h: number): any => ({ id, type: 'draw', x, y, points: [0, 0, 10, h], style: st() })
ok(splitLines([mk2('c', 60, 200, 30), mk2('a', 0, 100, 30), mk2('b', 30, 104, 26), mk2('d', 0, 196, 34)], getBounds).map((l) => l.map((q) => q.id).join('')).join('/') === 'ab/dc', 'two lines of writing still split into two, each left to right')
const twoLines = [...line1, ...line1.map((q: any) => ({ ...q, id: q.id + '2', points: q.points.map((v: number, i: number) => (i % 2 ? v + 95 : v)) }))]
ok(splitLines(twoLines, getBounds).length === 2, 'and two lines of this writing (tails reaching toward the next line) split into two')
const same = straightenLine(line1, getBounds)
ok(same.every((q, i) => q.points.join() === line1[i].points.join()), 'level writing is passed on unchanged (no shearing of letters)')
ok(plausibility('успешный успех') > plausibility('ycnewHbIu ycnex'), 'a clean Russian reading beats a garbled Latin one')
ok(betterReading({ text: 'ycnewHbIu', score: null }, { text: 'успешный', score: null }).text === 'успешный', 'so "English + Русский" picks the Russian reading for Russian writing')
ok(betterReading({ text: 'hello world', score: null }, { text: 'неllо wоrld', score: null }).text === 'hello world', 'and the English one for English writing')
ok(betterReading({ text: 'Tecт', score: 0.9 }, { text: 'Тест', score: 0.4 }).text === 'Тест', 'with scores, the more confident reading wins')
const fs1 = handwrittenFontSize('успешный успех', { x: 0, y: 0, w: 420, h: 82 }, 1, 'sans')
ok(fs1 >= 82 / 1.35 * 0.85, `converted text stays about as big as the writing (${fs1} for 82 px tall writing)`)
reset()
const ink = line1.map((q: any) => ({ ...q }))
ed.createShapes(ink)
ed.replaceWithText(ink.map((q: any) => q.id), ['успешный', 'успех', 'й'])
const tx = shapes()[0] as any
ok(tx.fontSize >= 40 && !tx.rotation, `a stray extra line doesn't shrink it (font ${tx.fontSize}) or turn it`)


// ======== batch: overlap picker, eyedropper on stickers/fills, eraser, push-pin, spacing ========
import { exportSvg } from '../src/canvas/export'
import { noteSwatchOf, textOn } from '../src/canvas/palette'
import { spacingSnap } from '../src/canvas/editor'

// ---- overlap picker ----
reset(); ed.setTool('select')
ed.createShapes([
  { id: 'big', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 300, h: 300, style: { ...st(), fill: 'solid' } },
  { id: 'ink', type: 'draw', x: 150, y: 200, points: [0, 0, 200, 0], style: st() },
  { id: 'lone', type: 'geo', geo: 'rectangle', x: 600, y: 100, w: 80, h: 80, style: st() },
] as any)
const ftap = (x: number, y: number) => { fire('pointerdown', 31, 'touch', x, y); fire('pointerup', 31, 'touch', x, y); clock += 1000 }
ftap(250, 200)
ok(ed.overlapPicker?.ids.join() === 'ink,big' && ed.selectedIds.size === 0, `a tap where two objects overlap lists both, topmost first, selecting neither (${ed.overlapPicker?.ids})`)
ed.pickOverlapping('big')
ok(ed.selectedIds.has('big') && ed.overlapPicker === null, 'choosing one in the list selects it and closes the list')
ed.selectNone()
ftap(250, 200); ftap(750, 500)
ok(ed.overlapPicker === null && ed.selectedIds.size === 0, 'a tap elsewhere closes the list with nothing selected')
ftap(640, 140)
ok(ed.selectedIds.has('lone') && ed.overlapPicker === null, 'a tap on a single object selects it directly')
ed.selectNone()
ed.createShapes([
  { id: 'g1', type: 'draw', x: 150, y: 300, points: [0, 0, 100, 0], style: st(), groupId: 'G' },
  { id: 'g2', type: 'draw', x: 150, y: 300, points: [0, 0, 100, 1], style: st(), groupId: 'G' },
] as any)
ftap(200, 300)
ok(ed.overlapPicker?.ids.length === 2 && ed.overlapPicker.ids.includes('big'), 'a group counts as one entry')
ed.closeOverlapPicker()
ok(ed.shapesAt({ x: 250, y: 200 }, 'touch').length === 2, '(shapesAt lists what is under the point)')

// ---- stroke slider: no delay ----
ok(!readFileSync(P + 'components/rail/StrokePopover.tsx', 'utf8').includes('transition-[height]'), 'the thickness preview has no animation delay')

// ---- eyedropper on stickers and filled shapes ----
reset()
ed.createShapes([
  { id: 'n', type: 'note', x: 100, y: 100, w: 200, h: 200, text: '', noteColor: 'green', style: st() },
  { id: 'nc', type: 'note', x: 400, y: 100, w: 200, h: 200, text: '', noteColor: 'yellow', paperColor: '#336699', style: st() },
  { id: 'fs', type: 'geo', geo: 'rectangle', x: 100, y: 400, w: 200, h: 150, style: { ...st(), color: 'black', fill: 'solid' }, fillColor: 'red' },
] as any)
ed.setTool('draw'); ed.startEyedropper()
fire('pointerdown', 9, 'pen', 200, 200); fire('pointerup', 9, 'pen', 200, 200); clock += 1000
ok(ed.style.color === noteSwatchOf({ noteColor: 'green' } as any).fill, `tapping a sticker takes its paper colour (${ed.style.color})`)
ed.startEyedropper(); fire('pointerdown', 9, 'pen', 500, 200); fire('pointerup', 9, 'pen', 500, 200); clock += 1000
ok(ed.style.color === '#336699', 'a custom-coloured sticker too')
ed.startEyedropper(); fire('pointerdown', 9, 'pen', 200, 475); fire('pointerup', 9, 'pen', 200, 475); clock += 1000
ok(ed.style.color === 'red', `inside a filled shape: its fill colour (${ed.style.color})`)
ed.startEyedropper(); fire('pointerdown', 9, 'pen', 100, 475); fire('pointerup', 9, 'pen', 100, 475); clock += 1000
ok(ed.style.color === 'black', `on its outline: the outline colour (${ed.style.color})`)
ok(ed.eyedropperPreview({ x: 200, y: 475 }, 'pen', null) === '#e03131', 'the magnifier ring shows the fill colour there')

// ---- eyedropper from a colour panel: the colour goes to the panel, the selection stays ----
{
  ed.setTool('select'); ed.select(['nc'])
  const styleBefore = ed.style.color
  let got: string | null = null
  ed.startColorPick((h) => { got = h })
  ok(ed.toolId === 'eyedropper' && ed.pickingColor && ed.selectedIds.has('nc'), 'the panel eyedropper is up, the sticker still selected')
  fire('pointerdown', 9, 'pen', 200, 475); fire('pointerup', 9, 'pen', 200, 475); clock += 1000
  ok(got === '#e03131', `the colour tapped goes to the panel as a hex (${got})`)
  ok(ed.toolId === 'select' && !ed.pickingColor && ed.selectedIds.has('nc') && ed.style.color === styleBefore, 'then back to the tool in use, same selection, the pen colour untouched')
  got = null
  ed.startColorPick((h) => { got = h }); ed.endEyedropper()
  fire('pointerdown', 9, 'pen', 200, 475); fire('pointerup', 9, 'pen', 200, 475); clock += 1000
  ok(got === null && ed.toolId === 'select', 'cancelled: nothing is handed over')
  ed.startColorPick((h) => { got = h }); ed.setTool('draw'); ed.startEyedropper()
  fire('pointerdown', 9, 'pen', 500, 200); fire('pointerup', 9, 'pen', 500, 200); clock += 1000
  ok(got === null && ed.style.color === '#336699', 'another tool in between ends the panel pick (a later plain eyedropper is the usual one)')
  ed.selectNone()
}

// ---- eraser size is on the canvas ----
reset(); ed.setTool('eraser'); ed.setEraserSize(10)
for (const z of [0.5, 1, 3]) {
  ed.setCamera({ x: 0, y: 0, z })
  fire('pointerdown', 9, 'pen', 300, 300); fire('pointermove', 9, 'pen', 310, 300)
  ok(near(ed.eraserCursor!.r, 10, 1e-9), `at ${z * 100}% zoom it erases the same 10-unit radius on the canvas (its circle: ${10 * z}px on screen)`)
  fire('pointerup', 9, 'pen', 310, 300); clock += 1000
}
ed.setCamera({ x: 0, y: 0, z: 1 })
ed.createShapes([{ id: 'w', type: 'draw', x: 0, y: 300, points: [0, 0, 600, 0], style: st() }] as any)
ed.setEraserMode('stroke'); ed.setCamera({ x: 0, y: 0, z: 4 })
fire('pointerdown', 9, 'pen', 4 * 300, 4 * 300 - 4 * 30); fire('pointermove', 9, 'pen', 4 * 300, 4 * 300 + 4 * 30); fire('pointerup', 9, 'pen', 4 * 300, 4 * 300 + 4 * 30); clock += 1000
const gapW = (() => { const ps = shapes().filter((x) => x.type === 'draw'); if (ps.length !== 2) return -1; const [a, b] = ps.map(getBounds).sort((p, q) => p.x - q.x); return b.x - (a.x + a.w) })()
ok(gapW > 20 && gapW < 30, `zoomed in 4×, it still cuts a gap as wide as its size on the canvas (${gapW.toFixed(1)}: 20 across plus the line's width; a screen-sized eraser would cut ~8)`)
ed.setCamera({ x: 0, y: 0, z: 1 }); ed.setEraserMode('object')

// ---- push-pin sticker ----
const nb: any = { id: 'p', type: 'note', x: 0, y: 0, w: 200, h: 200, text: 'hi', noteColor: 'yellow', pinColor: '#3b82f6', paperColor: '#202a44', style: st() }
const svg = exportSvg([nb])!
ok(svg.includes('fill="#3b82f6"') && svg.includes('fill="#202a44"'), 'exports show the sticker in its paper colour with its pin colour')
ok(noteSwatchOf(nb).text !== noteSwatchOf({ ...nb, paperColor: '#fff6c0' }).text && textOn('#202a44') > '#8', 'text stays readable on any paper colour (light on dark, dark on light)')
ok(readFileSync(P + 'shapes/HtmlShapes.tsx', 'utf8').includes('<PushPin'), 'the live sticker has its push-pin')

// ---- equal spacing ----
const B = (x: number, y: number, w = 100, h = 80) => ({ x, y, w, h })
let spc = spacingSnap('x', B(152, 0), [B(0, 0), B(300, 0)], 6)
ok(spc !== null && near(spc.diff, -2, 1e-9) && spc.guides.length === 2 && spc.guides.every((g) => g.kind === 'spacing' && near(g.to - g.from, 50, 1e-9)), 'moved between two objects, it snaps to the middle: two equal 50-unit gaps')
spc = spacingSnap('x', B(304, 0), [B(0, 0), B(150, 0)], 6)
ok(spc !== null && near(spc.diff, -4, 1e-9) && spc.guides.length === 2, 'after a pair 50 apart, it snaps 50 after the last one (the gap repeated)')
spc = spacingSnap('x', B(-154, 0), [B(0, 0), B(150, 0)], 6)
ok(spc !== null && near(spc.diff, 4, 1e-9), 'and before the first one')
spc = spacingSnap('y', B(0, 124), [B(0, 0), B(0, 240)], 6)
ok(spc !== null && near(spc.diff, -4, 1e-9) && spc.guides.every((g) => g.axis === 'y'), 'vertical spacing too')
ok(spacingSnap('x', B(170, 0), [B(0, 0), B(300, 0)], 6) === null, 'far from equal: no snap')
ok(spacingSnap('x', B(152, 500), [B(0, 0), B(300, 0)], 6) === null, 'objects in another row don\'t count')
reset(); ed.setTool('select')
ed.createShapes([
  { id: 'L', type: 'geo', geo: 'rectangle', x: 0, y: 100, w: 100, h: 80, style: st() },
  { id: 'R', type: 'geo', geo: 'rectangle', x: 300, y: 100, w: 100, h: 80, style: st() },
  { id: 'M', type: 'geo', geo: 'rectangle', x: 150, y: 400, w: 100, h: 80, style: st() },
] as any)
ed.select(['M'])
fire('pointerdown', 9, 'mouse', 200, 440)
for (let i = 1; i <= 6; i++) fire('pointermove', 9, 'mouse', 200 + 3, 440 - i * 50)
const mb = getBounds(ed.store.get('M')!), lb = getBounds(ed.store.get('L')!), rb = getBounds(ed.store.get('R')!)
ok(near(mb.x - (lb.x + lb.w), rb.x - (mb.x + mb.w), 1e-6), `dragging it between two objects snaps it to equal gaps (${(mb.x - lb.x - lb.w).toFixed(2)} / ${(rb.x - mb.x - mb.w).toFixed(2)})`)
ok(ed.guides.filter((g) => g.kind === 'spacing').length === 2, 'with two purple spacing arrows showing')
fire('pointerup', 9, 'mouse', 203, 140); clock += 1000
ok(ed.guides.length === 0, 'they go away on release')


// ======== batch: handles outside the box, menu beside the selection, vector eraser ========
import { placeBeside } from '../src/components/menuPlacement'
import { getShapePaths as pathsOf } from '../src/canvas/paths'
import { HANDLE_OUTSET } from '../src/canvas/selection'

// ---- handles ----
reset(); ed.setTool('select')
ed.createShapes([{ id: 'tiny', type: 'geo', geo: 'rectangle', x: 300, y: 300, w: 30, h: 30, style: st() }] as any)
ed.select(['tiny'])
let hu = getSelectionUi(ed) as any
const nw = hu.handles.find((h: any) => h.id === 'nw')
ok(near(nw.p.x, hu.box.x - HANDLE_OUTSET, 1e-9) && near(nw.p.y, hu.box.y - HANDLE_OUTSET, 1e-9), 'resize handles sit outside the selection box')
const t0 = { ...ed.store.get('tiny')! } as any
fire('pointerdown', 40, 'touch', 312, 312); for (let i = 1; i <= 5; i++) fire('pointermove', 40, 'touch', 312 + i * 8, 312 + i * 4); fire('pointerup', 40, 'touch', 352, 332); clock += 1000
const t1 = ed.store.get('tiny') as any
ok(t1.w === t0.w && t1.h === t0.h && t1.x > t0.x + 30, `a finger drag on a small object (even near its corner) moves it, never resizes (w ${t1.w})`)
hu = getSelectionUi(ed) as any
const se = hu.handles.find((h: any) => h.id === 'se')
fire('pointerdown', 40, 'touch', se.p.x + 3, se.p.y + 3); for (let i = 1; i <= 4; i++) fire('pointermove', 40, 'touch', se.p.x + 3 + i * 10, se.p.y + 3 + i * 10); fire('pointerup', 40, 'touch', se.p.x + 43, se.p.y + 43); clock += 1000
ok((ed.store.get('tiny') as any).w > 60, 'pressing the handle just outside the box resizes it')
reset(); ed.setTool('select')
ed.createShapes([{ id: 'rr', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 300, h: 200, style: st() }] as any)
ed.select(['rr'])
hu = getSelectionUi(ed) as any
ok(hu.radius.length === 4 && hu.radius.some((h: any) => near(h.p.x, 100, 1e-6) && near(h.p.y, 100, 1e-6)), 'the corner-rounding dots sit right on the corners')
fire('pointerdown', 40, 'touch', 103, 103); fire('pointermove', 40, 'touch', 120, 120); fire('pointermove', 40, 'touch', 140, 140); fire('pointerup', 40, 'touch', 140, 140); clock += 1000
ok((ed.store.get('rr') as any).cornerRadius > 10 && (ed.store.get('rr') as any).w === 300, `dragging a corner dot inward rounds the corners (r ${(ed.store.get('rr') as any).cornerRadius?.toFixed(1)})`)

// ---- menu beside the selection ----
const view = { w: 1000, h: 700 }
const menu = { w: 330, h: 260 }
const covers = (p: { left: number; top: number; maxHeight?: number }, t: any) => {
  const r = { left: p.left, top: p.top, right: p.left + menu.w, bottom: p.top + Math.min(menu.h, p.maxHeight ?? menu.h) }
  return r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top
}
const inView = (p: { left: number; top: number; maxHeight?: number }) => p.left >= 0 && p.top >= 0 && p.left + menu.w <= view.w && p.top + Math.min(menu.h, p.maxHeight ?? menu.h) <= view.h
const cases: [string, any][] = [
  ['in the middle', { left: 400, top: 400, right: 500, bottom: 470 }],
  ['near the top', { left: 400, top: 70, right: 500, bottom: 140 }],
  ['tall, full height', { left: 300, top: 30, right: 450, bottom: 690 }],
  ['tall at the right', { left: 650, top: 30, right: 980, bottom: 690 }],
  ['wide and tall', { left: 20, top: 120, right: 980, bottom: 560 }],
]
for (const [name, t] of cases) {
  const p = placeBeside(t, menu, view)
  ok(!covers(p, t) && inView(p), `the menu doesn't cover the selection (${name}) and stays on screen: ${JSON.stringify(p)}`)
}
const pm = placeBeside({ left: 400, top: 400, right: 500, bottom: 470 }, menu, view)
ok(pm.top + menu.h <= 400 - 20, 'with room, it goes above (clear of the handles)')
const pr = placeBeside({ left: 300, top: 30, right: 450, bottom: 690 }, menu, view)
ok(pr.left >= 450 + 64, 'beside a tall object it goes to the right, past the rotation handle')

// ---- vector eraser ----
reset(); ed.setTool('eraser'); ed.setEraserMode('stroke'); ed.setEraserSize(10)
ed.createShapes([{ id: 'F', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 300, h: 200, style: { ...st(), color: 'blue', fill: 'solid', dash: 'solid' }, fillColor: 'yellow' }] as any)
const swipe = (pts: [number, number][]) => { fire('pointerdown', 9, 'pen', ...pts[0]); for (const q of pts.slice(1)) fire('pointermove', 9, 'pen', ...q); fire('pointerup', 9, 'pen', ...pts[pts.length - 1]); clock += 1000 }
swipe([[250, 60], [250, 120], [250, 200], [250, 280], [250, 340]])
let left = shapes()
const F = left.find((x) => x.id === 'F') as any
ok(left.length === 1 && F?.type === 'fill', `erasing across a filled shape keeps one object: the shape, now a filled region (${left.map((x) => x.type)})`)
ok(F.style.color === 'yellow' && F.outlineColor === 'blue', 'with its fill colour and its outline colour kept')
ok((F.breaks?.length ?? 0) === 1, `cut in two: two pieces (${(F.breaks?.length ?? 0) + 1} rings)`)
ok(!ed.shapesAt({ x: 250, y: 200 }, 'mouse').length && ed.shapesAt({ x: 150, y: 200 }, 'mouse')[0]?.id === 'F' && ed.shapesAt({ x: 350, y: 200 }, 'mouse')[0]?.id === 'F', 'the cut is empty; both sides are still the filled shape')
const gb2 = getBounds(F)
ok(near(gb2.x, 100 - getStrokeWidth(F) / 2, 0.6) && near(gb2.w, 300 + getStrokeWidth(F), 1), 'the rest keeps its exact outline (corners included)')
ed.undo(); ok((ed.store.get('F') as any).type === 'geo', 'one undo brings the shape back')
// A bite out of the side: one piece with a notch.
swipe([[430, 200], [410, 200], [390, 200]])
const N = ed.store.get('F') as any
ok(N.type === 'fill' && !N.breaks && !ed.shapesAt({ x: 395, y: 200 }, 'mouse').length && ed.shapesAt({ x: 300, y: 200 }, 'mouse')[0]?.id === 'F', 'a bite out of the edge leaves one piece with a notch, outline following it')
// Unfilled: exact outline paths.
reset(); ed.setTool('eraser'); ed.setEraserMode('stroke')
ed.createShapes([{ id: 'H', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 300, h: 200, style: { ...st(), dash: 'draw', fill: 'none' } }] as any)
swipe([[250, 60], [250, 140]])
const parts = shapes()
ok(parts.length === 1 && parts[0].type === 'draw' && (parts[0] as any).vector === true, `one cut through an unfilled shape's outline leaves one exact, open vector path (${parts.length})`)
swipe([[250, 260], [250, 340]])
ok(shapes().length === 2 && shapes().every((x) => (x as any).vector), 'a second cut makes two')
const pts = (parts[0] as any).points as number[], o = parts[0] as any
const hasCorner = (x: number, y: number) => pts.some((v, i) => i % 2 === 0 && near(o.x + v, x, 0.01) && near(o.y + pts[i + 1], y, 0.01))
ok(hasCorner(400, 100) && hasCorner(400, 300) && hasCorner(100, 300), 'its corners are kept exactly')
ok(!/[CQ]/.test(pathsOf(parts[0] as any).d), 'drawn as straight segments, not smoothed ink')
// A paint-bucket fill can be erased too (a hole).
reset(); ed.setTool('eraser'); ed.setEraserMode('stroke')
ed.createShapes([{ id: 'B', type: 'fill', x: 100, y: 100, points: [0, 0, 300, 0, 300, 300, 0, 300], style: { ...st(), color: 'green' } }] as any)
swipe([[240, 250], [260, 250]])
const Bf = ed.store.get('B') as any
ok(Bf.breaks?.length === 1 && !ed.shapesAt({ x: 250, y: 250 }, 'mouse').length && ed.shapesAt({ x: 150, y: 150 }, 'mouse')[0]?.id === 'B', 'erasing in the middle of a fill region leaves a hole')
ok(!Bf.outlineColor, 'a bucket fill stays without an outline')

// ---- pressure: the chosen thickness is the medium ----
{
  const { normalizePressure, learnTypical, pressureFactor, DEFAULT_TYPICAL_PRESSURE } = await import('../src/canvas/pressure')
  ok(pressureFactor(0.5) === 1, 'medium pressure draws exactly the chosen thickness')
  ok(pressureFactor(0) < 0.4 && pressureFactor(1) === 2, `light thins it (×${pressureFactor(0)}), hard goes beyond it (×${pressureFactor(1)})`)
  ok(near(normalizePressure(0.3, 0.3), 0.5, 1e-9) && normalizePressure(1, 0.3) === 1 && normalizePressure(0, 0.3) === 0, 'the usual pressure maps to the middle; 0 and 1 stay put')
  ok(normalizePressure(0.2, 0.3) < 0.5 && normalizePressure(0.6, 0.3) > 0.5, 'lighter / harder than usual fall either side')
  let t = DEFAULT_TYPICAL_PRESSURE
  for (let k = 0; k < 20; k++) t = learnTypical(t, Array.from({ length: 30 }, (_, i) => 0.2 + (i % 5) * 0.01))
  ok(near(t, 0.22, 0.02), `the usual pressure is learned from strokes (${t.toFixed(3)})`)
  ok(learnTypical(0.35, [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]) === 0.35 && learnTypical(0.35, [0.1, 0.9]) === 0.35, 'even (non-sensing) pens and taps teach nothing')
  // A pen stroke at the usual pressure is as wide as chosen.
  reset(); ed.setTool('draw'); ed.setStyle({ size: 10, dash: 'draw' }); ed.setPressureEnabled(true)
  const typ = ed.typicalPressure
  fire('pointerdown', 4, 'pen', 100, 400, { pressure: typ }); for (let i = 1; i < 12; i++) fire('pointermove', 4, 'pen', 100 + i * 20, 400, { pressure: i % 2 ? typ * 1.1 : typ * 0.9 }); fire('pointerup', 4, 'pen', 320, 400, { pressure: typ }); timers = []; clock += 2000
  const pen = shapes()[0] as any
  const avg = pen?.pressures ? pen.pressures.reduce((a: number, b: number) => a + b, 0) / pen.pressures.length : 0
  ok(near(avg, 0.5, 0.03), `a stroke at your usual pressure averages the medium (${avg.toFixed(3)}) = the chosen thickness`)
}

// ---- frames ----
{
  reset(); ed.store.load([]); ed.setViewportSize(800, 600)
  ed.setCamera({ x: -200, y: -100, z: 2 })
  const f1 = ed.addFrame()
  ok(f1.name === 'Frame 1' && near(f1.x, 100, 1e-9) && near(f1.y, 50, 1e-9) && f1.w === 400 && f1.h === 300 && f1.z === 2, 'adding a frame captures the visible area and zoom')
  ed.setCamera({ x: 500, y: 300, z: 0.5 })
  const f2 = ed.addFrame()
  ed.setCamera({ x: 0, y: 0, z: 1 })
  ok(ed.frames.length === 2 && f2.name === 'Frame 2', 'frames are listed in order')
  ed.goToFrame(f1.id)
  const c = ed.camera
  ok(near(c.x, -200, 1e-6) && near(c.y, -100, 1e-6) && near(c.z, 2, 1e-9), 'going to a frame restores the exact view and zoom')
  ok(!ed.canStepFrame(-1) && ed.canStepFrame(1), '‹ is off at the first frame, › on')
  ed.stepFrame(1)
  ok(ed.currentFrameId === f2.id && near(ed.camera.x, 500, 1e-6) && near(ed.camera.z, 0.5, 1e-9), '› goes to the next frame')
  ed.stepFrame(1)
  ok(ed.currentFrameId === f2.id, '› at the last frame stays')
  ed.stepFrame(-1)
  ok(ed.currentFrameId === f1.id, '‹ goes back')
  ed.setViewportSize(400, 600)
  ed.goToFrame(f1.id)
  const vis = ed.getViewportPageBounds()
  ok(vis.x <= f1.x + 1e-6 && vis.y <= f1.y + 1e-6 && vis.x + vis.w >= f1.x + f1.w - 1e-6 && vis.y + vis.h >= f1.y + f1.h - 1e-6, 'on a smaller screen the frame is fitted whole')
  ed.setViewportSize(800, 600)
  ed.renameFrame(f2.id, '  Overview ')
  ok(ed.frames[1].name === 'Overview', 'frames can be renamed')
  ed.moveFrame(f2.id, -1)
  ok(ed.frames[0].id === f2.id, 'and reordered')
  ed.removeFrame(f1.id)
  ok(ed.frames.length === 1, 'and deleted')
  ed.store.undo()
  ok(ed.frames.length === 2, 'deleting a frame can be undone')
  const snap = ed.getSnapshot()
  ok(snap.meta?.frames?.length === 2, 'frames are saved with the canvas')
  ed.loadSnapshot({ ...snap, meta: {} })
  ok(ed.frames.length === 0 && !ed.canStepFrame(1), 'another canvas has its own frames')
}


// ---- line / fill opacity ----
{
  reset(); ed.setTool('select')
  ed.createShapes([{ id: 'G', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 200, h: 100, style: { ...st(), dash: 'solid', fill: 'solid' } }] as any)
  ed.select(['G'])
  ok(ed.partOpacityTargets('line').length === 1 && ed.partOpacityTargets('fill').length === 1, 'a filled shape offers line and fill opacity')
  ed.setSelectionPartOpacity('fill', 0.3)
  const g = ed.store.get('G') as any
  ok(g.fillOpacity === 0.3 && g.lineOpacity === undefined && g.style.opacity === st().opacity, 'fill opacity is set on its own (outline stays solid)')
  ed.setSelectionPartOpacity('line', 0.6, 'k'); ed.setSelectionPartOpacity('line', 0.5, 'k')
  ok((ed.store.get('G') as any).lineOpacity === 0.5, 'and line opacity separately')
  ed.setSelectionPartOpacity('fill', 1)
  ok(!('fillOpacity' in (ed.store.get('G') as any)), '100% clears it')
  const { exportSvg } = await import('../src/canvas/export')
  ed.setSelectionPartOpacity('fill', 0.25)
  const svg = exportSvg([ed.store.get('G')!])!
  ok(/fill-opacity="0.25"/.test(svg) && /stroke-opacity="0.5"/.test(svg), 'SVG export keeps both')
  ed.createShapes([{ id: 'NF', type: 'geo', geo: 'ellipse', x: 400, y: 100, w: 50, h: 50, style: { ...st(), fill: 'none' } }] as any)
  ed.select(['NF'])
  ok(ed.partOpacityTargets('fill').length === 0 && ed.partOpacityTargets('line').length === 1, 'an unfilled shape only offers line opacity')
  const { geoAsFill } = await import('../src/canvas/erase')
  const cut = geoAsFill(ed.store.get('G') as any)!
  ok(cut.fillOpacity === 0.25 && cut.lineOpacity === 0.5, 'erasing into a shape keeps both opacities')
}

// ---- paper & grid snapping ----
{
  reset(); ed.setCamera({ x: 0, y: 0, z: 1 })
  ok(ed.background === 'dots', 'canvases start with the dotted paper')
  ed.setBackground('papyrus')
  ok(ed.background === 'papyrus' && ed.getSnapshot().meta?.background === 'papyrus', 'the paper is saved with the canvas')
  ok(ed.gridStep('x') === null, 'papyrus does not snap')
  ed.setBackground('grid')
  const step = ed.gridStep('x')!
  ok(step === 32 && ed.gridStep('y') === 32, `grid paper snaps both ways (every ${step})`)
  // Move: an unstroked box lands on the grid.
  ed.createShapes([{ id: 'S', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 64, h: 64, noStroke: true, style: { ...st(), fill: 'solid' } }] as any)
  ed.select(['S'])
  const m = ed.alignMove(getBounds(ed.store.get('S')!), { x: 37, y: 22 })
  const b = getBounds(ed.store.get('S')!)
  ok(near((b.x + m.d.x) % 32, 0, 1e-6) && near((b.y + m.d.y) % 32, 0, 1e-6), `a move puts its edges on grid lines (${b.x + m.d.x}, ${b.y + m.d.y})`)
  // Drag with the selection tool.
  ed.setTool('select')
  fire('pointerdown', 3, 'mouse', 132, 132); for (let i = 1; i <= 5; i++) fire('pointermove', 3, 'mouse', 132 + i * 9, 132 + i * 5); fire('pointerup', 3, 'mouse', 177, 157); timers = []; clock += 1000
  const S = ed.store.get('S') as any
  ok(near(S.x % 32, 0, 1e-6) && near(S.y % 32, 0, 1e-6), `dragging snaps it to the grid (${S.x}, ${S.y})`)
  // A stroked shape: its outline's centre line sits on the grid.
  ed.createShapes([{ id: 'T', type: 'geo', geo: 'rectangle', x: 300, y: 300, w: 64, h: 64, style: { ...st(), size: 8, dash: 'solid', fill: 'none' } }] as any)
  ed.select(['T'])
  const tb = getBounds(ed.store.get('T')!)
  const tm = ed.alignMove(tb, { x: 13, y: 0 })
  ok(near((tb.x + tm.d.x + 4) % 32, 0, 1e-6), 'an outlined shape snaps its border line onto the grid')
  // Resize: the dragged edge snaps to a line, never onto the fixed side.
  ed.select(['S'])
  ok(near(ed.snapResizeEdge('x', 250, 160)!, 256, 1e-6), 'a resized edge snaps to the nearest grid line')
  ok(Math.abs(ed.snapResizeEdge('x', 165, 160)! - 160) >= 16, 'never collapsing onto the fixed side')
  // Ruled paper: rows only.
  ed.setBackground('lined')
  ok(ed.gridStep('x') === null && ed.gridStep('y') === 32, 'lined paper snaps only to its rows')
  ed.setGridSnap(false)
  ok(ed.gridStep('y') === null, 'snapping can be turned off')
  ed.setGridSnap(true)
  // Zoomed out the lines are further apart in page units, and so is the snap.
  ed.setBackground('grid'); ed.setCamera({ x: 0, y: 0, z: 0.25 })
  ok(ed.gridStep('x') === 160, `zoomed out it snaps to the lines shown: the former major lines (${ed.gridStep('x')})`)
  ed.setCamera({ x: 0, y: 0, z: 1 })
  ed.store.undo(); ed.store.undo()
  const bp = readFileSync(P + 'components/rail/BrushPopover.tsx', 'utf8')
  ok(!/hint=/.test(bp), 'the brush menu shows no stray shortcut letters')
}


// ---- small shapes are recognised ----
{
  const circ = (sz: number) => Array.from({ length: 40 }, (_, i) => { const a = (i / 38) * Math.PI * 2; return { x: 100 + Math.cos(a) * sz / 2 + rnd() * sz * 0.05, y: 100 + Math.sin(a) * sz / 2 + rnd() * sz * 0.05 } })
  const poly = (v: number[][], sz: number) => { const out: any[] = []; for (let k = 0; k < v.length; k++) { const a = v[k], b = v[(k + 1) % v.length]; for (let t = 0; t < 10; t++) out.push({ x: 100 + (a[0] + (b[0] - a[0]) * t / 10) * sz + rnd() * sz * 0.05, y: 100 + (a[1] + (b[1] - a[1]) * t / 10) * sz + rnd() * sz * 0.05 }) } out.push({ x: 100 + v[0][0] * sz, y: 100 + v[0][1] * sz }); return out }
  for (const sz of [14, 20, 28]) {
    const c = recognizeStroke(circ(sz), 1) as any, q = recognizeStroke(poly([[0, 0], [1, 0], [1, 1], [0, 1]], sz), 1) as any, t = recognizeStroke(poly([[0.5, 0], [1, 0.9], [0, 0.9]], sz), 1) as any
    ok(c?.kind === 'ellipse' && q?.kind === 'rectangle' && t?.kind === 'triangle', `${sz} px circle / square / triangle are recognised (${c?.kind}, ${q?.kind}, ${t?.kind})`)
  }
  const small = recognizeStroke(circ(20), 0.5) as any
  ok(small?.kind === 'ellipse', 'judged on screen: 20 page units at 50 % (10 px) still counts')
  ok(!recognizeStroke(circ(5), 1), 'a speck (5 px) does not')
  // Holding still: drawing a small circle slowly mustn't snap half-way (the pen keeps travelling).
  reset(); ed.setTool('draw'); ed.setStyle({ size: 2, dash: 'draw' })
  fire('pointerdown', 6, 'pen', 300, 300)
  // The hold timer must be re-armed well within its 500 ms while the pen keeps drawing (60 ms a move).
  let lastId = Math.max(0, ...timers.map((t) => t.id)), since = 0, worst = 0
  for (let i = 1; i <= 30; i++) {
    const a = (i / 30) * Math.PI * 1.6
    fire('pointermove', 6, 'pen', 300 + Math.cos(a) * 9 - 9, 300 + Math.sin(a) * 9)
    const id = Math.max(0, ...timers.map((t) => t.id))
    since = id !== lastId ? 0 : since + 1
    lastId = id
    worst = Math.max(worst, since)
  }
  const snappedEarly = (worst + 1) * 60 >= 500
  ok(!snappedEarly, `drawing a small circle slowly is not taken for a hold (timer re-armed at least every ${worst + 1} moves)`)
  timers = []; fire('pointermove', 6, 'pen', 300, 300); flush()
  ok(!!ed.snapPreview, 'holding still at the end of a small circle snaps it')
  fire('pointerup', 6, 'pen', 300, 300); timers = []; clock += 1000
}

// ---- turning the view ----
{
  const { magnetRotation } = await import('../src/canvas/input')
  reset(); ed.setViewportSize(800, 600)
  ed.setCamera({ x: 120, y: -40, z: 1.5, r: 0.7 })
  const p = { x: 37, y: -210 }
  const back = ed.screenToPage(ed.pageToScreen(p))
  ok(near(back.x, p.x, 1e-9) && near(back.y, p.y, 1e-9), 'page → screen → page round-trips with the view turned')
  ed.setCameraAround({ x: 10, y: 20 }, { x: 400, y: 300 }, 2, 1.2)
  const s1 = ed.pageToScreen({ x: 10, y: 20 })
  ok(near(s1.x, 400, 1e-9) && near(s1.y, 300, 1e-9) && near(ed.rotation, 1.2, 1e-12), 'turning about a point keeps that point in place')
  const vb = ed.getViewportPageBounds(), c = ed.getViewportPageCenter()
  ok(near(vb.x + vb.w / 2, c.x, 1e-6) && vb.w > 800 / 2, 'the view\'s page area covers the turned screen')
  ok(magnetRotation(0.07) === 0 && near(magnetRotation(Math.PI / 2 - 0.05), Math.PI / 2, 1e-12) && near(magnetRotation(0.3), 0.3, 1e-12), 'close to upright / a quarter turn it settles there')
  ed.resetRotation(true)
  const s2 = ed.pageToScreen(ed.screenToPage({ x: 400, y: 300 }))
  ok(ed.rotation === 0 && ed.camera.r === undefined && near(s2.x, 400, 1e-9), 'resetting turns it upright about the middle')
  // Two fingers: a pure pinch doesn't turn it; a twist does.
  reset(); ed.setTool('select'); clock += 5000
  const twist = (deg: number, spread = 1) => {
    fire('pointerdown', 21, 'touch', 300, 300, { width: 10, height: 10 }); fire('pointerdown', 22, 'touch', 500, 300, { width: 10, height: 10 })
    for (let i = 1; i <= 10; i++) {
      const a = (deg * Math.PI / 180) * i / 10, rr = 100 * (1 + (spread - 1) * i / 10)
      fire('pointermove', 22, 'touch', 400 + Math.cos(a) * rr, 300 + Math.sin(a) * rr, { width: 10, height: 10 })
      fire('pointermove', 21, 'touch', 400 - Math.cos(a) * rr, 300 - Math.sin(a) * rr, { width: 10, height: 10 })
    }
    fire('pointerup', 22, 'touch', 0, 0); fire('pointerup', 21, 'touch', 0, 0); clock += 1000
  }
  twist(8, 1.5)
  ok(ed.rotation === 0 && near(ed.camera.z, 1.5, 0.01), `pinching (with a slight twist) zooms without turning (${(ed.rotation * 180 / Math.PI).toFixed(1)}°)`)
  twist(40)
  ok(near(ed.rotation * 180 / Math.PI, 40, 0.5), `twisting two fingers turns the view with them (${(ed.rotation * 180 / Math.PI).toFixed(1)}°)`)
  const mid = ed.screenToPage({ x: 400, y: 300 })
  ok(near(ed.pageToScreen(mid).x, 400, 1e-6), 'about the point between the fingers')
  ed.resetRotation(true); twist(-87)
  ok(near(ed.rotation, -Math.PI / 2, 1e-9), 'and settles at a quarter turn when close')
  // Frames remember the turn.
  ed.setCamera({ x: 50, y: 60, z: 1.25, r: 0.5 })
  const fr = ed.addFrame()
  const before = ed.camera
  ed.setCamera({ x: 0, y: 0, z: 1 })
  ed.goToFrame(fr.id, true)
  ok(near(ed.camera.x, before.x, 1e-6) && near(ed.camera.y, before.y, 1e-6) && near(ed.camera.z, 1.25, 1e-9) && near(ed.rotation, 0.5, 1e-9), 'a frame restores a turned view exactly')
  ed.setCamera({ x: 0, y: 0, z: 1 })
}


// ---- sticker text size: 40–100 % ----
{
  const g = await import('../src/canvas/geometry')
  ok(g.TEXT_SCALE_MAX === 1, 'the sticker text slider ends at 100 % (the automatic fit)')
  const auto = g.fitNoteText('Hi', 200, 200, {}).fontSize
  const old = g.fitNoteText('Hi', 200, 200, { textScale: 2.5 }).fontSize
  const half = g.fitNoteText('Hi', 200, 200, { textScale: 0.5 }).fontSize
  ok(old === auto && near(half, auto / 2, 0.5), `older >100 % values draw as 100 % (${old} = ${auto}); 50 % halves it (${half})`)
  const ts = readFileSync(P + 'components/TextSection.tsx', 'utf8')
  ok(/Math\.min\(TEXT_SCALE_MAX, shape\.textScale/.test(ts), 'the slider shows older values as 100 %')
}

// ---- pressure sensitivity ----
{
  const { applySensitivity, pressureFactor, DEFAULT_SENSITIVITY } = await import('../src/canvas/pressure')
  ok(applySensitivity(0.8, DEFAULT_SENSITIVITY) === 0.8 && applySensitivity(0.2, DEFAULT_SENSITIVITY) === 0.2, 'standard sensitivity leaves the response as it was')
  for (const s of [0, 0.25, 0.75, 1]) ok(applySensitivity(0.5, s) === 0.5, `your usual pressure draws the chosen thickness at sensitivity ${s}`)
  const spread = (s: number) => pressureFactor(applySensitivity(0.8, s)) - pressureFactor(applySensitivity(0.2, s))
  ok(spread(0) < spread(0.5) * 0.25 && spread(1) > spread(0.5) * 1.5, `soft flattens, strong exaggerates (${spread(0).toFixed(2)} / ${spread(0.5).toFixed(2)} / ${spread(1).toFixed(2)})`)
  ed.setPressureSensitivity(1)
  const strong = ed.normalizePressure(ed.typicalPressure * 1.3)
  ed.setPressureSensitivity(0)
  const soft = ed.normalizePressure(ed.typicalPressure * 1.3)
  ed.setPressureSensitivity(DEFAULT_SENSITIVITY)
  ok(strong > soft && soft > 0.5 && soft < 0.56, `the setting shapes new pen readings (soft ${soft.toFixed(3)}, strong ${strong.toFixed(3)})`)
  // A soft setting doesn't make a real pressure stroke look like a non-sensing pen.
  reset(); ed.setTool('draw'); ed.setStyle({ size: 10, dash: 'draw' }); ed.setPressureEnabled(true); ed.setPressureSensitivity(0)
  const typ = ed.typicalPressure
  fire('pointerdown', 4, 'pen', 100, 400, { pressure: typ }); for (let i = 1; i < 12; i++) fire('pointermove', 4, 'pen', 100 + i * 20, 400, { pressure: i % 2 ? typ * 1.08 : typ * 0.92 }); fire('pointerup', 4, 'pen', 320, 400, { pressure: typ }); timers = []; clock += 2000
  ok(!!(shapes()[0] as any)?.pressures, 'at the softest setting a pressure stroke still keeps its readings')
  ed.setPressureSensitivity(DEFAULT_SENSITIVITY)
}


// ---- cut shapes: line & fill colours, one object until Split ----
{
  const { hasStroke, hasDash } = await import('../src/canvas/editor')
  const { isCompoundFill } = await import('../src/canvas/erase')
  reset(); ed.setTool('eraser'); ed.setEraserMode('stroke')
  ed.createShapes([{ id: 'C', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 300, h: 200, fillColor: 'yellow', style: { ...st(), color: 'blue', dash: 'solid', fill: 'solid' } }] as any)
  swipe([[250, 60], [250, 120], [250, 200], [250, 280], [250, 340]])
  const C = ed.store.get('C') as any
  ok(shapes().length === 1 && C.type === 'fill' && isCompoundFill(C), 'a filled shape cut in two stays one compound object')
  ok(hasStroke(C) && hasDash(C), 'its outline counts as a line (thickness and line style apply)')
  ed.setTool('select'); ed.select(['C'])
  ok(ed.canSplit(), 'Split is offered for it')
  ed.updateShape('C', { outlineColor: 'red' } as any); ed.updateShape('C', { style: { ...C.style, color: 'green' } } as any)
  const C2 = ed.store.get('C') as any
  ok(C2.outlineColor === 'red' && C2.style.color === 'green', 'its line and fill colours change separately')
  const om = readFileSync(P + 'components/ObjectMenu.tsx', 'utf8'), sc = readFileSync(P + 'components/ShapeColors.tsx', 'utf8')
  ok(/single\.type === 'fill'/.test(om) && /outlineColor: c \?\? undefined/.test(sc), 'the menu shows Line and Fill colour rows for cut shapes')
  const idsBefore = ed.store.getAll().map((x) => x.id)
  ed.splitSelection()
  const parts = shapes()
  ok(parts.length === 2 && parts.every((x) => x.type === 'fill' && !(x as any).breaks && (x as any).outlineColor === 'red'), `Split makes standalone shapes, one per part (${parts.length})`)
  ok(ed.selectedIds.size === 2 && idsBefore.length === 1, 'both parts stay selected')
  ed.store.undo()
  ok(shapes().length === 1 && isCompoundFill(shapes()[0]), 'Split undoes in one step')
  // Unfilled outline cut twice: pieces grouped (one object) until split.
  reset(); ed.setTool('eraser'); ed.setEraserMode('stroke')
  ed.createShapes([{ id: 'U', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 300, h: 200, style: { ...st(), dash: 'solid', fill: 'none' } }] as any)
  swipe([[250, 60], [250, 140]]); swipe([[250, 260], [250, 340]])
  const ps = shapes()
  ok(ps.length === 2 && ps[0].groupId && ps[0].groupId === ps[1].groupId, 'an outline cut in two stays one object (its pieces grouped)')
  ed.setTool('select'); ed.select([ps[0].id])
  ok(ed.selectedIds.size === 2 && ed.canSplit(), 'selecting one piece selects the whole; Split is offered')
  ed.splitSelection()
  ok(shapes().every((x) => !x.groupId), 'Split frees the pieces')
  // Pen ink still splits freely.
  reset(); ed.setTool('eraser'); ed.setEraserMode('stroke')
  ed.createShapes([{ id: 'I', type: 'draw', x: 100, y: 300, points: [0, 0, 100, 0, 200, 0, 300, 0], style: { ...st(), dash: 'solid' } }] as any)
  swipe([[250, 260], [250, 340]])
  ok(shapes().length === 2 && shapes().every((x) => !x.groupId), 'pen ink cut in two becomes two separate strokes, as before')
}


// ---- smart checklists ----
{
  const ck = await import('../src/canvas/checklist')
  const ink = { ...st(), size: 2, dash: 'draw' as const }
  const stroke = (id: string, pts: [number, number][]) => ({ id, type: 'draw', x: pts[0][0], y: pts[0][1], points: pts.flatMap(([x, y]) => [x - pts[0][0], y - pts[0][1]]), style: ink }) as any
  const boxPts = (x: number, y: number, a: number): [number, number][] => {
    const c: [number, number][] = [[x, y], [x + a, y], [x + a, y + a], [x, y + a], [x, y + 1]]
    const out: [number, number][] = []
    for (let k = 0; k < 4; k++) for (let t = 0; t < 8; t++) out.push([c[k][0] + (c[k + 1][0] - c[k][0]) * t / 8, c[k][1] + (c[k + 1][1] - c[k][1]) * t / 8])
    out.push([x + 0.5, y + 1])
    return out
  }
  // A handwritten letter: a little zig-zag (up and down strokes) h tall and ~0.7 h wide.
  const letter = (id: string, x: number, y: number, h: number) => stroke(id, Array.from({ length: 9 }, (_, i): [number, number] => [x + i * h * 0.09, y + (i % 2 ? h * 0.1 : h * 0.95)]))
  const word = (pre: string, x: number, y: number, h: number, n = 4) => Array.from({ length: n }, (_, i) => letter(`${pre}${i}`, x + i * h * 0.85, y, h))
  const star = (id: string, cx: number, cy: number, r: number) => stroke(id, Array.from({ length: 11 }, (_, i): [number, number] => { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.42 : r; return [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr] }).flatMap((p, i, arr) => i < arr.length - 1 ? Array.from({ length: 5 }, (_, t): [number, number] => [p[0] + (arr[i + 1][0] - p[0]) * t / 5, p[1] + (arr[i + 1][1] - p[1]) * t / 5]) : [p]))
  const arrow = (id: string, x: number, y: number, l: number) => stroke(id, [...Array.from({ length: 12 }, (_, i): [number, number] => [x + l * i / 11, y]), [x + l - 10, y - 8], [x + l - 14, y - 11], [x + l, y], [x + l - 10, y + 8], [x + l - 14, y + 11]])

  // 1. Only beside writing.
  reset(); ed.createShapes([...word('w', 150, 100, 30)]); ed.createShapes([stroke('B', boxPts(100, 100, 30))])
  ok(ed.linkHandwritingChecklist(ed.store.get('B') as any) && (ed.store.get('B') as any).checklist === 'open', 'a box beside handwriting becomes a checklist box')
  reset(); ed.createShapes([star('S', 175, 115, 22)]); ed.createShapes([stroke('B', boxPts(100, 100, 30))])
  ok(!ed.linkHandwritingChecklist(ed.store.get('B') as any) && (ed.store.get('B') as any).type === 'draw', 'a box beside a star stays a box')
  reset(); ed.createShapes([arrow('A', 150, 115, 90)]); ed.createShapes([stroke('B', boxPts(100, 100, 30))])
  ok(!ed.linkHandwritingChecklist(ed.store.get('B') as any), 'a box beside an arrow stays a box')
  reset(); ed.createShapes([stroke('D', Array.from({ length: 30 }, (_, i): [number, number] => [150 + i * 5, 115 + Math.sin(i / 5) * 6])), stroke('B', boxPts(100, 100, 30))])
  ok(!ed.linkHandwritingChecklist(ed.store.get('B') as any), 'a box beside a wavy doodle stays a box')
  reset(); ed.createShapes([...word('w', 150, 100, 30)]); ed.createShapes([{ id: 'R', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 30, h: 30, style: ink } as any, arrow('A2', 150, 160, 90)])
  ok(!ed.linkHandwritingChecklist(ed.store.get('A2') as any), 'an arrow drawn beside a square doesn\'t make it a checkbox')

  // 2. Ticks: on the box only.
  const setupBox = () => { reset(); ed.createShapes([...word('w', 150, 100, 30), { id: 'K', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 30, h: 30, checklist: 'open', style: ink } as any]) }
  setupBox()
  ok(ed.tickTaskFromStroke(stroke('t1', [[104, 115], [110, 121], [113, 125], [119, 113], [126, 103], [133, 95]])) && (ed.store.get('K') as any).checklist === 'done', 'a tick across the box checks it')
  setupBox()
  ok(!ed.tickTaskFromStroke(stroke('t2', [[124, 115], [130, 121], [133, 125], [139, 113], [146, 103], [153, 95]])), 'a tick mostly beside the box does not')
  setupBox()
  ok(!ed.tickTaskFromStroke(stroke('t3', [[104, 80], [110, 86], [113, 90], [119, 78], [126, 70], [133, 64]])), 'a tick above the box does not')
  setupBox()
  ok(!ed.tickTaskFromStroke(stroke('t4', [[96, 98], [100, 103], [102, 106], [104, 100]])), 'a nick on its corner does not')

  // 3. Several lines: each struck through on its own.
  reset()
  ed.createShapes([...word('a', 150, 100, 30, 5), ...word('b', 150, 140, 30, 4), { id: 'K', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 30, h: 30, checklist: 'done', style: ink } as any,
    { id: 'K2', type: 'geo', geo: 'rectangle', x: 100, y: 185, w: 30, h: 30, checklist: 'open', style: ink } as any, ...word('c', 150, 185, 30, 3)])
  const items = ck.checklistItems(getBounds(ed.store.get('K')!), shapes(), null, new Set(['K']))
  ok(items.length === 9 && !items.some((x) => x.id.startsWith('c')), `an item's second line is part of it, the next item's isn't (${items.length})`)
  clock += 2000 // past the strike animation the tick test started
  const decor = ck.checklistDecor(shapes(), { dark: false, customColors: {} })
  const strikes = decor.strikes
  ok(strikes.length === 2 && near(strikes[0].y, 115, 3) && near(strikes[1].y, 155, 3), `one strike-through per line (${strikes.map((x) => Math.round(x.y))})`)
  ok(near(strikes[0].x1 - strikes[0].x0, 5 * 30 * 0.85 - 30 * 0.85 + 30 * 0.72, 4) && strikes[1].x1 < strikes[0].x1, 'each as long as its own line')
  ok(!decor.dim.has('c0'), 'the next item is not dimmed')
  // Writing that isn't indented under the item (a new paragraph) isn't part of it.
  reset(); ed.createShapes([...word('a', 150, 100, 30, 5), ...word('n', 60, 140, 30, 4), { id: 'K', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 30, h: 30, checklist: 'done', style: ink } as any])
  ok(ck.checklistItems(getBounds(ed.store.get('K')!), shapes(), null, new Set(['K'])).length === 5, 'writing starting further left (a new paragraph) is not')

  // 4. An item's own area.
  reset()
  ed.createShapes([...word('a', 150, 100, 30, 3), ...word('z', 300, 160, 30, 2), ...word('o', 150, 260, 30, 3), { id: 'K', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 30, h: 30, checklist: 'done', checklistZone: { x: 0, y: 0, w: 300, h: 100 }, style: ink } as any])
  const zitems = ck.checklistItems(getBounds(ed.store.get('K')!), shapes(), ck.zoneOf(ed.store.get('K') as any), new Set(['K']))
  ok(zitems.length === 5 && zitems.every((x) => /^[az]/.test(x.id)), `with an area, exactly the writing inside it is the item (${zitems.length})`)
  ok(ck.checklistDecor(shapes(), { dark: false, customColors: {} }).strikes.length === 2, 'struck through line by line')
  // Dragging it out: hold the box till it snaps, then pull the pen.
  reset(); ed.setTool('draw'); ed.setStyle({ size: 2, dash: 'draw' })
  ed.createShapes(word('w', 150, 100, 30))
  const bp = boxPts(100, 100, 30)
  fire('pointerdown', 8, 'pen', ...bp[0]); for (const q of bp.slice(1)) fire('pointermove', 8, 'pen', ...q)
  flush()
  const boxId = shapes().find((x) => (x as any).checklist)?.id
  ok(!!boxId, 'holding a box drawn beside writing snaps it into a checklist box')
  fire('pointermove', 8, 'pen', 108, 104); fire('pointermove', 8, 'pen', 250, 180); fire('pointermove', 8, 'pen', 420, 230)
  ok(ed.zoneEdit === boxId, 'pulling the pen on drags out its area (outlined meanwhile)')
  fire('pointerup', 8, 'pen', 420, 230); timers = []; clock += 1000
  const zb = ed.store.get(boxId!) as any
  const zz = ck.zoneOf(zb)!
  ok(zz && near(zz.x, zb.x, 1e-6) && near(zz.x + zz.w, 420, 1) && near(zz.y + zz.h, 230, 1) && ed.zoneEdit === null, `the area runs from the box to where the pen let go (${zz && Math.round(zz.w)} × ${zz && Math.round(zz.h)})`)
  ok(shapes().filter((x) => x.type === 'draw').length === 4, 'the drag draws nothing')
  ed.store.undo()
  ok(!shapes().some((x) => (x as any).checklist), 'one undo step takes back the box and its area')
}


// ---- true cut-through eraser ----
{
  const { geoDrawnLines } = await import('../src/canvas/paths')
  const { Editor: E2 } = await import('../src/canvas/editor')
  ok(new E2().eraserMode === 'stroke', 'the eraser starts as the cutting brush')
  const cutAt = (pts: [number, number][]) => { ed.setTool('eraser'); ed.setEraserMode('stroke'); ed.setEraserSize(8); swipe(pts) }
  // Hand-drawn filled shape: what's left keeps the exact wobbly outline it was drawn with.
  reset()
  const hd = { id: 'H', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 300, h: 200, fillColor: 'yellow', style: { ...st(), color: 'blue', dash: 'draw', fill: 'solid' } } as any
  ed.createShapes([hd])
  const drawn = geoDrawnLines(ed.store.get('H') as any).outline
  cutAt([[95, 95], [110, 110]])
  const H = ed.store.get('H') as any
  const ring: { x: number; y: number }[] = []
  for (let i = 0; i < H.points.length; i += 2) ring.push({ x: H.x + H.points[i], y: H.y + H.points[i + 1] })
  const far = drawn.filter((q) => Math.hypot(q.x - 100, q.y - 100) > 40)
  const kept = far.filter((q) => ring.some((r) => Math.hypot(r.x - q.x, r.y - q.y) < 0.05)).length
  ok(H.type === 'fill' && kept / far.length > 0.97, `a hand-drawn shape keeps its drawn outline exactly away from the cut (${kept}/${far.length} points)`)
  ok(H.style.dash === 'draw', 'and its hand-drawn line style')
  // Passing near but not over a shape leaves it alone (no conversion).
  reset(); ed.createShapes([{ ...hd, id: 'N' }])
  cutAt([[100, 40], [300, 40]])
  ok((ed.store.get('N') as any).type === 'geo', 'a shape the eraser doesn\'t touch stays as it is')
  // Through every layer: a stroke under a filled shape is cut too.
  reset()
  ed.createShapes([{ id: 'P', type: 'draw', x: 150, y: 200, points: [0, 0, 50, 0, 100, 0, 150, 0, 200, 0], style: { ...st(), dash: 'solid' } } as any, { ...hd, id: 'T', style: { ...hd.style, dash: 'solid' } }])
  cutAt([[250, 60], [250, 200], [250, 340]])
  const strokes = shapes().filter((x) => x.type === 'draw')
  ok(strokes.length === 2 && (ed.store.get('T') as any)?.type === 'fill', `it cuts through all the layers: the shape and the stroke under it (${strokes.length} stroke pieces)`)
  // Inner lines stay: an X-box cut at its edge keeps its cross.
  reset()
  ed.createShapes([{ id: 'X', type: 'geo', geo: 'x-box', x: 100, y: 100, w: 200, h: 200, style: { ...st(), dash: 'solid', fill: 'none' } } as any])
  cutAt([[200, 90], [200, 110]])
  const xs = shapes()
  ok(xs.length === 3 && xs.every((x) => x.type === 'draw' && x.groupId === xs[0].groupId), `an X-box's cross stays (outline + 2 lines, one object: ${xs.length})`)
  // A label stays as text where it was.
  reset()
  ed.createShapes([{ id: 'L', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 300, h: 200, text: 'Hello', style: { ...st(), dash: 'solid', fill: 'solid' } } as any])
  cutAt([[95, 95], [110, 110]])
  const lab = shapes().find((x) => x.type === 'text') as any
  ok(lab?.text === 'Hello' && near(lab.x + lab.w / 2, 250, 1) && lab.groupId && lab.groupId === (ed.store.get('L') as any)?.groupId, 'a cut shape keeps its label (as text, centred where it was, same object)')
}


// ---- text boxes ----
{
  const g = await import('../src/canvas/geometry')
  const { exportSvg } = await import('../src/canvas/export')
  reset(); ed.setTool('text'); ed.offerVoiceForText = false
  tap(300, 300, 'mouse')
  const tb = shapes()[0] as any
  ok(tb?.type === 'note' && tb.bare && ed.editingId === tb.id, 'tapping with the text tool makes a text box and starts typing')
  ed.stopEditing()
  ok(shapes().length === 0, 'an empty text box is dropped')
  fire('pointerdown', 5, 'mouse', 100, 100); fire('pointermove', 5, 'mouse', 200, 150); fire('pointermove', 5, 'mouse', 400, 220); fire('pointerup', 5, 'mouse', 400, 220); clock += 1000
  const fb = shapes()[0] as any
  ok(fb?.bare && near(fb.x, 100, 0.01) && near(fb.w, 300, 0.01) && near(fb.h, 120, 0.01) && ed.editingId === fb.id, `dragging draws the text box's frame (${fb?.w} × ${fb?.h}), then typing starts`)
  ed.updateText('Hello world'); ed.stopEditing()
  ok((ed.store.get(fb.id) as any).text === 'Hello world', 'typed text stays')
  // Text fits the frame: bigger frame → bigger text; narrow frame → wraps and shrinks.
  const fit = (w: number, h: number, text = 'Hello world') => g.fitNoteText(text, w, h, { bare: true })
  const a = fit(300, 120), b = fit(600, 240), c = fit(120, 120)
  ok(b.fontSize > a.fontSize * 1.6, `the text grows with its frame (${a.fontSize.toFixed(1)} → ${b.fontSize.toFixed(1)})`)
  ok(c.layout.lines.length >= 2 && c.layout.width <= 120 - 8 + 0.5 && c.layout.height <= 120 - 8 + 0.5, `a narrow frame wraps it and it still fits (${c.layout.lines.length} lines)`)
  const long = fit(300, 120, 'A much longer sentence that has to wrap over several lines to fit in here')
  ok(long.layout.height <= 112.5 && long.layout.width <= 292.5 && long.fontSize < a.fontSize, 'more text: it shrinks to stay inside')
  ok(a.layout.height > 120 * 0.55, `a short line fills a good part of the frame's height (${(a.layout.height / 120 * 100).toFixed(0)} %)`)
  const svg = exportSvg([ed.store.get(fb.id)!], { background: false })!
  ok(!/<rect/.test(svg) && /Hello/.test(svg) && !/<circle/.test(svg), 'no paper or pin: just the text (export)')
  ed.createTextBox({ x: 0, y: 0 }, 'said this')
  const said = shapes().find((x) => (x as any).text === 'said this') as any
  ok(said?.bare && ed.selectedIds.has(said.id), 'dictated text goes into a text box, selected')
  const sticker = readFileSync(P + 'components/TextSection.tsx', 'utf8')
  ok(/\{!note\.bare && <StickerPaper/.test(sticker) && /\{!note\.bare && <StickerPin/.test(sticker), 'a text box has no paper or pin settings in its menu (just its text)')
}


// ---- brush eraser on text, stickers and pictures (masks) ----
{
  const mk = await import('../src/canvas/mask')
  const { exportSvg } = await import('../src/canvas/export')
  const brush = (pts: [number, number][], size = 10) => { ed.setTool('eraser'); ed.setEraserMode('stroke'); ed.setEraserSize(size); swipe(pts) }
  const pic = (extra: any = {}) => ({ id: 'IMG', type: 'image', x: 100, y: 100, w: 200, h: 100, src: 'data:image/png;base64,AAAA', style: st(), ...extra })
  // Is page point p erased (inside the mask, in the object's frame)?
  const erasedAt = (sh: any, p: { x: number; y: number }) => {
    const q = mk.toFrame(mk.maskFrameOf(sh)!, p)
    const inRing = (ring: [number, number][]) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if ((yi > q.y) !== (yj > q.y) && q.x < ((xj - xi) * (q.y - yi)) / (yj - yi) + xi) c = !c } return c }
    return (sh.erased ?? []).some((poly: any) => inRing(poly[0]) && !poly.slice(1).some(inRing))
  }
  reset(); ed.createShapes([pic()] as any)
  brush([[200, 80], [200, 150], [200, 220]])
  let I = ed.store.get('IMG') as any
  ok(I?.erased?.length && erasedAt(I, { x: 200, y: 150 }) && !erasedAt(I, { x: 130, y: 150 }) && !erasedAt(I, { x: 270, y: 150 }), 'the brush erases a picture exactly where it passed')
  ok(I.x === 100 && I.y === 100 && I.w === 200 && I.h === 100 && I.src === 'data:image/png;base64,AAAA', 'the picture itself is unchanged (nothing moves)')
  ed.store.undo()
  ok(!(ed.store.get('IMG') as any).erased, 'one undo step brings it back')
  reset(); ed.createShapes([pic()] as any); brush([[100, 300], [300, 300]])
  ok(!(ed.store.get('IMG') as any).erased, 'passing nearby leaves it alone')
  reset(); ed.createShapes([pic({ w: 40, h: 30, x: 100, y: 100 })] as any)
  brush([[80, 100], [160, 100], [160, 115], [80, 115], [80, 130], [160, 130]], 14)
  ok(!ed.store.get('IMG'), 'erased all over, it\'s gone')
  // Turned and mirrored: the mask is in its own frame.
  reset(); ed.createShapes([pic({ rotation: Math.PI / 2, flipX: true })] as any)
  brush([[160, 150], [180, 150]], 6)
  I = ed.store.get('IMG') as any
  const q = mk.toFrame(mk.maskFrameOf(I)!, { x: 170, y: 150 })
  ok(erasedAt(I, { x: 170, y: 150 }) && !erasedAt(I, { x: 230, y: 150 }) && q.x >= 0 && q.x <= 1, 'on a turned, mirrored picture it erases where the brush went')
  // It moves and stretches with the object.
  ed.store.put([{ ...I, x: I.x + 50, w: I.w * 2 }])
  const moved = ed.store.get('IMG') as any
  ok(moved.erased === I.erased, 'moving or resizing keeps the erased areas (in its own frame)')
  // Stickers and text boxes: paper, pin, colours and text stay; only the erased part goes.
  reset(); ed.createShapes([{ id: 'N', type: 'note', x: 100, y: 100, w: 200, h: 200, text: 'Remember', noteColor: 'yellow', paperColor: '#ffcc00', pinColor: '#3366ff', style: st() } as any])
  brush([[150, 90], [150, 320]])
  const N = ed.store.get('N') as any
  ok(N.erased?.length && N.text === 'Remember' && N.paperColor === '#ffcc00' && N.pinColor === '#3366ff' && N.type === 'note', 'a sticker keeps its paper, pin and text; the brush masks it')
  reset(); ed.createShapes([{ id: 'TB', type: 'note', bare: true, x: 100, y: 100, w: 300, h: 80, text: 'Hello there', noteColor: 'yellow', style: st() } as any])
  brush([[200, 80], [200, 200]])
  ok((ed.store.get('TB') as any).erased?.length && (ed.store.get('TB') as any).text === 'Hello there', 'text boxes too (still editable text)')
  reset(); ed.createShapes([{ id: 'TX', type: 'text', x: 100, y: 100, w: 300, autoWidth: true, text: 'Plain text', fontSize: 30, style: st() } as any])
  brush([[150, 80], [150, 160]])
  const TX = ed.store.get('TX') as any
  ok(TX.erased?.length && TX.text === 'Plain text' && TX.fontSize === 30, 'and plain text: masked, its text and size unchanged')
  // Drawn and exported clipped the same way.
  const d = mk.shapeClipD(N)!
  ok(d.startsWith(`M${-mk.MASK_MARGIN}`) && (d.match(/M/g) ?? []).length >= 2, 'its clip path keeps a margin (shadow, pin) and cuts the erased areas out')
  const svg = exportSvg([N], { background: false })!
  ok(/<clipPath id="erased-\d+"[^>]*><path d="[^"]+" clip-rule="evenodd"\/><\/clipPath>/.test(svg) && /clip-path="url\(#erased-/.test(svg), 'the SVG export cuts it out too')
  const hl = readFileSync(P + 'canvas/react/HtmlLayer.tsx', 'utf8'), dr = readFileSync(P + 'canvas/draw.ts', 'utf8')
  ok(/clipPath: clip/.test(hl) && (dr.match(/clipErased\(ctx, s\)/g) ?? []).length === 2, 'live view (stickers, pictures) and canvas (text, PNG export) use the same clip')
}


// ---- project files (.conceptflow) and PDF ----
{
  const pj = await import('../src/lib/project')
  const { jpegToPdf } = await import('../src/lib/pdf')
  const { Editor: E3 } = await import('../src/canvas/editor')
  // A canvas using everything: every kind of object and setting.
  reset(); ed.setViewportSize(800, 600)
  ed.createShapes([
    { id: 'p1', type: 'draw', x: 10, y: 10, points: [0, 0, 5, 5, 10, 2], pressures: [0.3, 0.6, 0.5], style: { ...st(), dash: 'draw' } },
    { id: 'p2', type: 'geo', geo: 'rectangle', x: 50, y: 50, w: 100, h: 80, cornerRadii: [4, 8, 0, 12], fillColor: '#ff8800', lineOpacity: 0.5, fillOpacity: 0.3, groupId: 'G1', style: { ...st(), fill: 'solid', dash: 'dashed' } },
    { id: 'p3', type: 'arrow', x: 0, y: 200, end: { x: 100, y: 20 }, bend: 15, groupId: 'G1', style: st() },
    { id: 'p4', type: 'note', x: 300, y: 50, w: 200, h: 200, text: '**Hi**', noteColor: 'pink', paperColor: '#ffeeaa', pinColor: '#2266ff', textScale: 0.6, erased: [[[[0.1, 0.1], [0.2, 0.1], [0.2, 0.2], [0.1, 0.1]]]], style: st() },
    { id: 'p5', type: 'note', bare: true, x: 300, y: 300, w: 200, h: 60, text: 'Box', noteColor: 'yellow', textColor: '#123456', style: st() },
    { id: 'p6', type: 'geo', geo: 'rectangle', x: 20, y: 400, w: 20, h: 20, checklist: 'done', checklistZone: { x: 0, y: 0, w: 200, h: 40 }, style: st() },
    { id: 'p7', type: 'text', x: 60, y: 400, w: 200, autoWidth: true, text: 'Buy milk', fontSize: 18, tasks: [true], style: st() },
    { id: 'p8', type: 'image', x: 600, y: 50, w: 120, h: 90, src: 'data:image/png;base64,iVBORw0KGgo=', rotation: 0.3, flipX: true, style: st() },
  ] as any)
  ed.setBackground('grid')
  ed.setCamera({ x: 40, y: -30, z: 1.7, r: 0.4 })
  ed.addFrame()
  const before = ed.getSnapshot()
  const text = pj.serializeProject('Trip plan', before)
  const file = JSON.parse(text)
  ok(file.format === 'conceptflow-project' && file.formatVersion === 1 && file.name === 'Trip plan' && file.app === 'ScribeDeck', 'a project file says what it is, its version and its name')
  const back = pj.parseProject(text)
  ok(back.name === 'Trip plan' && back.skipped === 0 && JSON.stringify(back.doc) === JSON.stringify({ version: 2, shapes: before.shapes, meta: before.meta, camera: before.camera }), 'it comes back exactly as it was: every object and field, layers, groups, frames, paper, view')
  const other = new E3(); other.setViewportSize(800, 600)
  other.loadSnapshot(back.doc)
  const after = other.getSnapshot()
  ok(JSON.stringify(after.shapes) === JSON.stringify(before.shapes) && JSON.stringify(after.meta) === JSON.stringify(before.meta), 'opened in another editor it is the same canvas')
  ok(near(other.camera.z, 1.7, 1e-9) && near(other.rotation, 0.4, 1e-9) && other.frames.length === 1 && other.background === 'grid', 'with its view (zoom, pan, rotation), frames and paper')
  ok(after.shapes.map((x) => x.id).join() === before.shapes.map((x) => x.id).join(), 'in the same layer order')
  // Older exports and other files.
  const legacy = pj.parseProject(JSON.stringify({ app: 'conceptflow', version: 2, shapes: before.shapes.slice(0, 2), meta: {} }), 'old file')
  ok(legacy.name === 'old file' && legacy.doc.shapes.length === 2 && !legacy.doc.camera, 'an older JSON export opens too (named after the file)')
  let err = ''
  try { pj.parseProject('{"hello": 1}') } catch (e) { err = (e as Error).message }
  ok(/isn’t a ScribeDeck project/.test(err), 'another JSON file is refused with a clear message')
  try { pj.parseProject('not json at all') } catch (e) { err = (e as Error).message }
  ok(/couldn’t be read/.test(err), 'so is a file that isn\'t JSON')
  try { pj.parseProject(JSON.stringify({ format: 'conceptflow-project', formatVersion: 99, document: { version: 2, shapes: [] } })) } catch (e) { err = (e as Error).message }
  ok(/newer version/.test(err), 'a file from a newer version asks for an update')
  const messy = pj.parseProject(JSON.stringify({ format: 'conceptflow-project', formatVersion: 1, name: 'M', document: { version: 2, shapes: [before.shapes[0], { type: 'mystery', x: 1, y: 1, style: {} }, { id: 'p1', ...before.shapes[1] }, null], camera: { x: 0, y: 0, z: -1 } } }))
  ok(messy.skipped === 2 && messy.doc.shapes.length === 2 && new Set(messy.doc.shapes.map((x) => x.id)).size === 2 && !messy.doc.camera, 'damaged objects are left out (counted), duplicate ids renewed, a broken view dropped')
  ok(pj.projectFileName('Plan: A/B? "x"') === 'Plan A B x.conceptflow' && pj.projectFileName('   ') === 'Canvas.conceptflow', 'file names are safe on any device')
  // PDF: well-formed, the cross-reference table points at each object.
  const jpeg = new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9])
  const pdf = jpegToPdf(jpeg, 300, 150, 2 / 0.75)
  const str = new TextDecoder('latin1').decode(pdf)
  const xrefAt = Number(/startxref\n(\d+)/.exec(str)![1])
  const offsets = [...str.slice(xrefAt).matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]))
  ok(str.startsWith('%PDF-1.4') && str.slice(xrefAt).startsWith('xref') && offsets.length === 5 && offsets.every((o, i) => str.slice(o).startsWith(`${i + 1} 0 obj`)), 'the PDF is well-formed (every object where the index says)')
  ok(/\/MediaBox \[0 0 112\.5 56\.25\]/.test(str) && /\/Width 300 \/Height 150/.test(str) && /\/Length 7 >>/.test(str), 'its page is the picture\'s size (in points) and holds the picture')
  const sources = ['hooks/useCanvasExport.ts', 'lib/files.ts', 'components/TopBar.tsx'].map((f) => readFileSync(P + f, 'utf8')).join('\n')
  ok(/Filesystem\.writeFile\(\{ path: `exports\/\$\{name\}`/.test(sources) && /Share\.share\(\{ title, url: uri, dialogTitle/.test(sources) && /Import project…/.test(sources), 'exports go through the cache and the share sheet / save picker; Import project is in the top bar')
}


// ---- erasing inside filled shapes ----
{
  const { exportSvg } = await import('../src/canvas/export')
  const erase = (pts: [number, number][]) => { ed.setTool('eraser'); ed.setEraserMode('stroke'); ed.setEraserSize(10); swipe(pts) }
  const covered = (id: string, p: { x: number; y: number }) => ed.shapesAt(p, 'mouse').some((x) => x.id === id)
  const make = (fill: string) => ed.createShapes([{ id: 'S', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 300, h: 200, fillColor: 'blue', style: { ...st(), color: 'red', dash: 'solid', fill } }] as any)
  for (const fill of ['solid', 'semi', 'pattern'] as const) {
    for (const how of ['unselected', 'selected', 'just snapped'] as const) {
      reset(); make(fill)
      if (how === 'selected') ed.select(['S'])
      if (how === 'just snapped') ed.select(['S'], { soft: true })
      const before = getBounds(ed.store.get('S')!)
      erase([[200, 180], [230, 200], [260, 220]])
      const S = ed.store.get('S') as any
      const after = getBounds(S)
      ok(S?.type === 'fill' && !covered('S', { x: 230, y: 200 }) && covered('S', { x: 130, y: 130 }) && covered('S', { x: 370, y: 270 }),
        `${fill} fill, ${how}: erasing inside cuts a hole in the fill`)
      ok(near(after.x, before.x, 0.01) && near(after.y, before.y, 0.01) && near(after.w, before.w, 0.01), `${fill} fill, ${how}: nothing moves`)
      ok(S.style.color === 'blue' && S.outlineColor === 'red' && (fill === 'solid' ? !S.fillStyle : S.fillStyle === fill), `${fill} fill, ${how}: its fill stays ${fill === 'solid' ? 'solid' : fill === 'semi' ? 'tinted' : 'hatched'}, in its colours`)
      ok(ed.selectedIds.size === 0, `${fill} fill, ${how}: the selection is let go`)
    }
  }
  // From inside out across the edge: fill and outline are cut together.
  reset(); make('solid')
  ed.setTool('eraser'); ed.setEraserMode('stroke'); ed.setEraserSize(18); swipe([[250, 250], [250, 290], [250, 330]])
  const E = ed.store.get('S') as any
  ok(E.type === 'fill' && !covered('S', { x: 250, y: 300 }) && !covered('S', { x: 250, y: 270 }) && covered('S', { x: 200, y: 300 }), 'erasing from inside across the edge cuts the fill and the outline together')
  ok(!E.breaks, 'a hole opened out to the edge leaves one clean outline (no stale ring breaks)')
  // Exported the same way.
  reset(); make('pattern'); erase([[200, 180], [230, 200]])
  const svg = exportSvg([ed.store.get('S')!], { background: false })!
  ok(/<pattern id="hatch-/.test(svg) && /fill="url\(#hatch-/.test(svg), 'a cut hatched shape exports hatched')
}


// ---- erasing from inside: every kind of filled shape, and with a finger ----
{
  const kinds = ['rectangle', 'ellipse', 'triangle', 'diamond', 'oval', 'pentagon', 'hexagon', 'octagon', 'star', 'heart', 'rhombus', 'trapezoid', 'cloud', 'x-box', 'check-box', 'arrow-right']
  const bad: string[] = []
  let n = 0
  for (const geo of kinds) for (const dash of ['draw', 'solid', 'dashed'] as const) for (const fill of ['solid', 'semi', 'pattern'] as const) for (const rot of [0, 0.5]) for (const extra of [{}, { text: 'Hi' }, { cornerRadius: 20 }]) {
    n++
    reset()
    ed.createShapes([{ id: 'S', type: 'geo', geo, x: 100, y: 100, w: 300, h: 240, rotation: rot || undefined, style: { ...st(), dash, fill }, ...extra }] as any)
    const before = getBounds(ed.store.get('S')!)
    ed.setTool('eraser'); ed.setEraserMode('stroke'); ed.setEraserSize(12)
    swipe([[245, 215], [250, 220], [255, 225]])
    const S = ed.store.get('S') as any
    const holed = S && !ed.shapesAt({ x: 250, y: 220 }, 'mouse').some((x) => x.id === 'S')
    const still = S && near(getBounds(S).x, before.x, 3) && near(getBounds(S).y, before.y, 3)
    if (!S || S.type !== 'fill' || !holed || !still) bad.push(`${geo}/${dash}/${fill}/r${rot}/${Object.keys(extra).join('')}`)
  }
  ok(!bad.length, `a stroke starting inside cuts the fill of every kind of shape, in every style, turned or not, without moving it (${n - bad.length}/${n}${bad.length ? ': ' + bad.slice(0, 5).join(', ') : ''})`)
  // Fingers never erase: with the eraser chosen they still select, pan, zoom and turn.
  const touch = (id: number, pts: [number, number][]) => { clock += 2000; fire('pointerdown', id, 'touch', ...pts[0], { width: 8, height: 8 }); for (const q of pts.slice(1)) fire('pointermove', id, 'touch', ...q, { width: 8, height: 8 }); fire('pointerup', id, 'touch', ...pts[pts.length - 1], { width: 8, height: 8 }); clock += 1000 }
  reset(); ed.createShapes([{ id: 'F', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 300, h: 240, style: { ...st(), dash: 'solid', fill: 'solid' } }, { id: 'K', type: 'draw', x: 500, y: 150, points: [0, 0, 100, 0], style: st() }] as any)
  ed.setTool('eraser'); ed.setEraserMode('stroke'); ed.setEraserSize(12)
  touch(31, [[250, 220]])
  ok((ed.store.get('F') as any).type === 'geo' && ed.selectedIds.has('F'), 'with the eraser, a finger tap on a shape selects it (nothing erased)')
  touch(32, [[520, 140], [550, 150], [580, 160]])
  ok((ed.store.get('K') as any)?.type === 'draw' && shapes().length === 2, 'a finger stroke across ink erases nothing')
  ed.selectNone()
  const cam0 = { ...ed.camera }
  clock += 2000
  fire('pointerdown', 33, 'touch', 600, 450, { width: 8, height: 8 }); fire('pointerdown', 34, 'touch', 700, 450, { width: 8, height: 8 })
  fire('pointermove', 34, 'touch', 760, 470, { width: 8, height: 8 }); fire('pointerup', 34, 'touch', 760, 470); fire('pointerup', 33, 'touch', 600, 450); clock += 1000
  ok(ed.camera.z !== cam0.z && shapes().length === 2 && (ed.store.get('F') as any).type === 'geo', 'two fingers zoom the canvas (still nothing erased)')
  ed.setCamera({ x: 0, y: 0, z: 1 })
  // The pen erases, even on a shape a finger just selected.
  ed.select(['F']); clock += 2000
  swipe([[240, 210], [250, 220], [260, 230]])
  ok((ed.store.get('F') as any).type === 'fill', 'the pen erases (a finger-selected shape included)')
  const ep = readFileSync(P + 'components/rail/EraserPopover.tsx', 'utf8')
  ok(/editor\.setEraserMode\(m\.value\)\s*\n\s*onDone\(\)/.test(ep), 'choosing an eraser mode closes its menu, so the next stroke erases')
}


// ---- a real stylus stroke (hundreds of close samples) starting inside a filled shape ----
{
  const g0 = await import('../src/canvas/geometry')
  for (const dash of ['solid', 'draw'] as const) for (const geo of ['rectangle', 'ellipse', 'star']) {
    reset()
    const many: any[] = []
    for (let i = 0; i < 30; i++) many.push({ id: 'o' + i, type: 'geo', geo: 'ellipse', x: 1000 + i * 50, y: 1000, w: 40, h: 40, text: i % 3 ? undefined : 'Lbl', style: { ...st(), fill: 'solid', dash } })
    ed.createShapes([...many, { id: 'S', type: 'geo', geo, x: 100, y: 100, w: 300, h: 240, style: { ...st(), dash, fill: 'solid' } }] as any)
    ed.setTool('eraser'); ed.setEraserMode('stroke'); ed.setEraserSize(10)
    const start = Date.now()
    fire('pointerdown', 9, 'pen', 200, 210)
    let x = 200, y = 210
    const path: { x: number; y: number }[] = []
    for (let i = 0; i < 200; i++) { x += 0.5; y += Math.sin(i / 10) * 0.5; path.push({ x, y }); fire('pointermove', 9, 'pen', x, y) }
    fire('pointerup', 9, 'pen', x, y); clock += 1000
    const ms = Date.now() - start
    const S = ed.store.get('S')!
    const covered = path.filter((q, i) => i % 5 === 0 && g0.hitTest(S, q, 0)).length
    ok(S.type === 'fill' && covered === 0, `${geo} (${dash}): a dense stroke from inside clears its whole path, not just under the pen tip (${covered} points left)`)
    ok(ms < 1500, `${geo} (${dash}): 200 samples erased in ${ms} ms (objects out of reach are skipped)`)
    ok(shapes().filter((q) => q.id.startsWith('o')).every((q) => q.type === 'geo'), `${geo} (${dash}): objects it didn't touch are untouched`)
  }
  // The fill keeps every earlier cut: two separate strokes inside leave two holes.
  reset(); ed.createShapes([{ id: 'T', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 300, h: 240, style: { ...st(), dash: 'solid', fill: 'solid' } }] as any)
  ed.setTool('eraser'); ed.setEraserMode('stroke'); ed.setEraserSize(10)
  swipe([[160, 160], [170, 170], [180, 180]]); swipe([[320, 280], [330, 290], [340, 300]])
  const T = ed.store.get('T')!
  ok(!g0.hitTest(T, { x: 170, y: 170 }, 0) && !g0.hitTest(T, { x: 330, y: 290 }, 0) && g0.hitTest(T, { x: 250, y: 220 }, 0), 'two strokes inside: both holes stay (the first doesn\'t close up)')
}


// ---- radial quick menu ----
{
  const rd = await import('../src/canvas/radial')
  const C = { x: 400, y: 300 }
  const at = (deg: number, d: number) => ({ x: C.x + Math.cos((deg * Math.PI) / 180) * d, y: C.y + Math.sin((deg * Math.PI) / 180) * d })
  const none = { item: null, child: null, open: null }
  ok(rd.radialPick(C, at(10, 10), none).item === null, 'near the middle nothing is pointed at')
  const e1 = rd.radialPick(C, at(0, 86), none)
  ok(e1.item === 'eraser' && e1.open === 'eraser' && !e1.child, 'on a tool\'s circle: it lights up (and opens its kinds)')
  const e2 = rd.radialPick(C, at(-15, 165), e1)
  ok(e2.item === 'eraser' && e2.child === 'eraser:stroke', 'on one of its kinds on the outer arc: that kind')
  ok(rd.radialPick(C, at(150, 170), e1).item === 'note' && rd.radialPick(C, at(150, 170), e1).open === null, 'far out in another direction: the tool in that direction (angle, not distance)')
  ok(rd.radialPick(C, at(-90, 90), e1).item === 'select' && rd.radialPick(C, at(-90, 90), e1).open === null, 'on another ring tool: that one (the arc closes)')
  // Angular hit-testing: each ring item owns a 45° wedge (8 items), whatever the distance.
  ok(rd.radialPick(C, at(-22.5 + 3, 50), none).item === 'eraser' && rd.radialPick(C, at(-22.5 - 3, 50), none).item === 'brush', 'between two buttons: the one whose wedge holds the direction')
  ok(rd.radialPick(C, at(90, 40), none).item === 'text' && rd.radialPick(C, at(90, 600), none).item === 'text', 'close in or far beyond the button: same direction, same tool')
  ok(rd.radialPick(C, at(20, 60), none).item === 'eraser' && rd.radialPick(C, at(20, 60), none).child === null, 'anywhere inside its wedge (off the button itself)')
  ok(rd.radialPick(C, at(22.5 + 3, 60), e1).item === 'eraser' && rd.radialPick(C, at(22.5 + 6, 60), e1).item === 'shapes', 'the item it\'s in holds 5° past its wedge (no flicker on the edge), then the next takes over')
  // The kinds on the outer arc: by direction too, from halfway out to the arc and beyond.
  ok(rd.radialPick(C, at(-15, rd.RADIAL_ARC_FROM - 2), e1).child === null && rd.radialPick(C, at(-15, rd.RADIAL_ARC_FROM + 2), e1).child === 'eraser:stroke', 'past halfway to the arc, the kind in that direction')
  ok(rd.radialPick(C, at(12, 500), e1).child === 'eraser:object' && rd.radialPick(C, at(12, 500), e1).item === 'eraser', 'far beyond the arc: still the kind in that direction (its group stays lit)')
  const sh = rd.radialPick(C, at(45, 80), none)
  ok(sh.open === 'shapes' && rd.radialPick(C, at(118, 300), sh).child === 'arrow' && rd.radialPick(C, at(118, 300), sh).item === 'shapes', 'a wide arc keeps its kinds even outside its group\'s own wedge')
  ok(rd.radialPick(C, at(-150, 300), sh).item === 'eyedropper' || rd.radialPick(C, at(-150, 300), sh).item === 'more', 'outside the open arc, far out: the ring tool in that direction')
  ok(rd.radialPick(C, at(-12, 300), none).child === 'eraser:stroke', 'straight out to a kind in one move: its group opens and the kind is picked at once')
  ok(rd.radialPick(C, at(0, 20), e2).item === null && rd.radialPick(C, at(0, 20), e2).open === null, 'back to the middle: nothing, the arc closes')
  const c = rd.radialCenter({ x: 20, y: 590 }, 800, 600)
  ok(c.x - (rd.RADIAL.ring + rd.RADIAL.button) >= 0 && c.y + rd.RADIAL.ring + rd.RADIAL.button <= 600, 'near a corner the ring moves in to stay on screen')

  const rm = readFileSync(P + 'components/RadialMenu.tsx', 'utf8')
  ok(!/backdrop-blur|cf-radial-disc/.test(rm) && !/radialSnapPoint|finger|dot/i.test(rm.replace(/the finger|a finger|held|Nothing follows the finger/g, '')), 'no backdrop, and nothing follows the finger (no dot)')
  ok(/animate-\[cf-radial-in_250ms_var\(--m3-emph-decel\)_both\]/.test(rm) && /@keyframes cf-radial-in \{\s*from \{ opacity: 0; scale: 0\.92; \}/.test(readFileSync(P + 'index.css', 'utf8')) && !/cf-radial-dot/.test(readFileSync(P + 'index.css', 'utf8')), 'its buttons just fade and scale in (M3), nothing flies out')
  // The whole gesture, with a finger.
  const fdown = (x: number, y: number) => { clock += 3000; fire('pointerdown', 61, 'touch', x, y, { width: 8, height: 8 }) }
  const fmove = (q: { x: number; y: number }) => fire('pointermove', 61, 'touch', q.x, q.y, { width: 8, height: 8 })
  const fup = (q: { x: number; y: number }, extra: any = {}) => { fire(extra.cancel ? 'pointercancel' : 'pointerup', 61, 'touch', q.x, q.y, { width: 8, height: 8 }); clock += 1000 }
  const hold = (x = 400, y = 300) => { timers = []; fdown(x, y); flush() }
  reset(); ed.setViewportSize(800, 600); ed.setCamera({ x: 0, y: 0, z: 1 })
  ed.createShapes([{ id: 'B', type: 'geo', geo: 'rectangle', x: 600, y: 450, w: 100, h: 80, style: { ...st(), fill: 'solid' } }] as any)
  ed.setTool('draw'); ed.setTool('highlight'); ed.setTool('text')
  hold()
  ok(!!ed.radial && near(ed.radial.center.x, 400, 0.01), 'holding a finger on empty canvas opens the radial menu around it')
  fmove({ x: 410, y: 285 })
  ok(!ed.radial!.pick.item, 'a little way from the middle: nothing yet')
  const brushDir = -45 // the 2nd of 8 items, clockwise from the top
  fmove(at(brushDir, 60)); fmove(at(brushDir, 88))
  ok(ed.radial?.pick.item === 'brush' && ed.radial.pick.open === 'brush', 'sliding to Brushes lights it and fans out the brushes (no second tap)')
  fmove(at(-25, 125)); fmove(at(-15, 165))
  ok(ed.radial?.pick.child === 'fill', 'sliding on over the arc picks a brush (Fill bucket)')
  fup(at(-15, 165))
  ok(!ed.radial && ed.toolId === 'fill', 'letting go there chooses it')
  // A group itself: its last-used kind.
  ed.setTool('highlight'); ed.setTool('eraser')
  hold(); fmove(at(brushDir, 60)); fmove(at(brushDir, 88)); fup(at(brushDir, 88))
  ok(ed.toolId === 'highlight', 'letting go on Brushes itself takes the brush used last (Highlighter)')
  ed.setGeo('star'); ed.setTool('geo'); ed.setTool('text')
  hold(); fmove(at(45, 88)); fup(at(45, 88))
  ok(ed.toolId === 'geo' && ed.geo === 'star', 'on Shapes: the shape used last (Star)')
  // Nothing chosen.
  ed.setTool('text')
  hold(); fmove(at(brushDir, 88)); fmove(at(0, 10)); fup(at(0, 10))
  ok(ed.toolId === 'text' && !ed.radial, 'letting go in the middle changes nothing')
  hold(); fmove(at(170, 240))
  ok(ed.radial?.pick.item === 'eyedropper', 'far out between buttons: the tool in that direction is the one lit (angular)')
  fmove(at(170, 12)); fup(at(170, 12))
  ok(ed.toolId === 'text', 'back to the middle before letting go: nothing changes')
  hold(); fmove(at(0, 88)); fup(at(0, 88), { cancel: true })
  ok(ed.toolId === 'text' && !ed.radial, 'a cancelled touch changes nothing')
  // A second finger doesn't pinch while it's open.
  hold(); const z0 = ed.camera.z
  fire('pointerdown', 62, 'touch', 600, 100, { width: 8, height: 8 }); fire('pointermove', 62, 'touch', 650, 60, { width: 8, height: 8 }); fire('pointerup', 62, 'touch', 650, 60)
  ok(ed.camera.z === z0 && !!ed.radial, 'another finger meanwhile is ignored')
  fmove(at(-90, 88)); fup(at(-90, 88))
  ok(ed.toolId === 'select', 'and the first finger still chooses (Select)')
  // Eraser kinds and "More".
  ed.setTool('draw')
  hold(); fmove(at(0, 88)); fmove(at(15, 165)); fup(at(15, 165))
  ok(ed.toolId === 'eraser' && ed.eraserMode === 'object', 'Eraser → Erase whole objects')
  ed.setTool('draw')
  hold(); fmove(at(-135, 88)); fup(at(-135, 88))
  ok(!!ed.contextMenu && ed.toolId === 'draw', 'More opens paste / select all there (the tool stays)')
  ed.closeContextMenu()
  // Holding on an object still selects it; the pen draws as before.
  hold(650, 490); fup({ x: 650, y: 490 })
  ok(!ed.radial && ed.selectedIds.has('B'), 'holding a finger on an object selects it (no menu)')
  ed.selectNone(); ed.setTool('draw'); timers = []
  fire('pointerdown', 63, 'pen', 300, 200); flush()
  ok(!ed.radial, 'the pen held still draws, no menu')
  fire('pointerup', 63, 'pen', 300, 200); timers = []; clock += 1000
}


// ---- no dots or followers anywhere ----
{
  const app = readFileSync(P + 'App.tsx', 'utf8'), css = readFileSync(P + 'index.css', 'utf8')
  ok(!existsSync(P + 'components/MagneticTouch.tsx') && !existsSync(P + 'lib/magnet.ts') && !/MagneticTouch/.test(app) && !/data-cf-magnet/.test(css), 'the magnetic dot layer over the toolbar and menus is gone')
  const sp = readFileSync(P + 'components/rail/StrokePopover.tsx', 'utf8')
  ok(/const chip = \{ x: drag\.x, y: drag\.y \}/.test(sp) && !/cubic-bezier\(0\.25, 1\.45/.test(sp), 'a dragged preset stays under the finger (no springing into the trash)')
}


// ---- two-finger navigation keeps the selection ----
{
  const T = (type: string, id: number, x: number, y: number, extra: any = {}) => fire(type, id, 'touch', x, y, { width: 8, height: 8, ...extra })
  for (const tool of ['draw', 'select', 'eraser', 'geo'] as const) {
    reset(); ed.setViewportSize(800, 600)
    ed.createShapes([{ id: 'A', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 100, h: 80, style: st() }] as any)
    ed.setTool(tool); ed.select(['A']); clock += 3000
    const z0 = ed.camera.z
    T('pointerdown', 71, 500, 300); clock += 30; T('pointerdown', 72, 600, 300)
    for (let i = 1; i <= 6; i++) { clock += 16; T('pointermove', 71, 500 - i * 10, 300); T('pointermove', 72, 600 + i * 10, 300 + i * 4) }
    T('pointerup', 72, 660, 324); T('pointerup', 71, 440, 300); clock += 1000
    ok(ed.selectedIds.has('A') && ed.camera.z !== z0, `${tool}: pinching to zoom away from the selection keeps it selected`)
    // The second finger arriving late, after the first moved a little (a loop had started).
    ed.select(['A']); clock += 3000
    T('pointerdown', 73, 500, 300); clock += 16; T('pointermove', 73, 530, 330); clock += 100; T('pointerdown', 74, 600, 300); clock += 16; T('pointermove', 74, 640, 330); T('pointerup', 74, 640, 330); T('pointerup', 73, 530, 330); clock += 1000
    ok(ed.selectedIds.has('A') && !ed.lasso, `${tool}: even when a selection loop had begun, the pan keeps the old selection`)
  }
  // A plain tap on empty canvas still deselects.
  ed.setTool('select'); ed.select(['A']); clock += 3000
  T('pointerdown', 75, 600, 500); T('pointerup', 75, 600, 500); clock += 1000
  ok(ed.selectedIds.size === 0, 'a one-finger tap on empty canvas deselects')
}

// ---- two-finger Undo: deliberate taps only ----
{
  const T = (type: string, id: number, x: number, y: number, size = 8) => fire(type, id, 'touch', x, y, { width: size, height: size })
  const tap2 = (o: { size1?: number; size2?: number; gapMs?: number; apart?: number } = {}) => {
    const { size1 = 10, size2 = 10, gapMs = 20, apart = 90 } = o
    T('pointerdown', 81, 400, 300, size1); clock += gapMs; T('pointerdown', 82, 400 + apart, 300, size2)
    clock += 80; T('pointerup', 82, 400 + apart, 300, size2); T('pointerup', 81, 400, 300, size1); clock += 1000
  }
  const fresh = () => { reset(); ed.setTool('draw'); ed.createShapes([{ id: 'U', type: 'geo', geo: 'rectangle', x: 50, y: 50, w: 40, h: 40, style: st() }] as any); clock += 5000 }
  fresh(); tap2()
  ok(!ed.store.get('U'), 'a deliberate two-finger tap undoes')
  fresh(); tap2({ size2: 48 })
  ok(!!ed.store.get('U'), 'not when one contact is broad (the side of a hand)')
  fresh(); tap2({ gapMs: 250 })
  ok(!!ed.store.get('U'), 'not when the touches land one after the other (a hand settling)')
  fresh(); tap2({ apart: 420 })
  ok(!!ed.store.get('U'), 'not when they\'re a hand\'s width apart')
  fresh(); fire('pointerdown', 83, 'pen', 700, 500); tap2(); fire('pointerup', 83, 'pen', 700, 500)
  ok(!!ed.store.get('U'), 'not while the pen is on the screen')
  fresh(); T('pointerdown', 84, 200, 400, 70); tap2(); T('pointerup', 84, 200, 400, 70)
  ok(!!ed.store.get('U'), 'not while a palm is on the screen')
  // No cooldown: right after writing (50 ms), with the pen still hovering, or a palm just gone.
  reset(); ed.setTool('draw'); clock += 5000
  fire('pointerdown', 85, 'pen', 100, 100); for (let i = 1; i <= 8; i++) { clock += 8; fire('pointermove', 85, 'pen', 100 + i * 20, 100 + i * 5) }
  fire('pointerup', 85, 'pen', 260, 140); fire('pointermove', 85, 'pen', 262, 150, { buttons: 0, pressure: 0 })
  const before = shapes().length; clock += 50
  T('pointerdown', 81, 400, 300); clock += 20; T('pointerdown', 82, 490, 300); clock += 60; T('pointerup', 82, 490, 300); T('pointerup', 81, 400, 300)
  ok(before === 1 && shapes().length === 0, 'a two-finger tap 50 ms after the stroke (pen hovering) undoes it at once')
  clock += 120
  T('pointerdown', 86, 600, 500); T('pointerup', 86, 600, 500); clock += 120; T('pointerdown', 86, 602, 501); T('pointerup', 86, 602, 501)
  ok(shapes().length === 1, '…and a one-finger double tap right after redoes it')
  clock += 1000
  fresh(); T('pointerdown', 84, 200, 400, 70); T('pointerup', 84, 200, 400, 70); clock += 40; tap2()
  ok(!ed.store.get('U'), 'a palm that has lifted no longer blocks it')
  const src = readFileSync(P + 'canvas/input.ts', 'utf8')
  ok(!/PALM_GRACE_MS|TWO_FINGER_AFTER_PEN_MS|TWO_FINGER_AFTER_PALM_MS|PALM_NEAR_MS|lastPenAt/.test(src + readFileSync(P + 'lib/padGestures.ts', 'utf8')), 'no time-based lockout after the pen or a palm, anywhere')
}

// ---- shape recognition: the stroke's own geometry ----
{
  const sq = (x: number, y: number, a: number): [number, number][] => { const c: [number, number][] = [[x, y], [x + a, y], [x + a, y + a], [x, y + a], [x, y + 2]]; const o: [number, number][] = []; for (let k = 0; k < 4; k++) for (let t = 0; t < 10; t++) o.push([c[k][0] + (c[k + 1][0] - c[k][0]) * t / 10 + rnd() * 2, c[k][1] + (c[k + 1][1] - c[k][1]) * t / 10 + rnd() * 2]); o.push([x + 1, y + 2]); return o }
  const ink = { ...st(), size: 2, dash: 'draw' as const }
  const strokeAt = (id: string, pts: [number, number][]) => ({ id, type: 'draw', x: pts[0][0], y: pts[0][1], points: pts.flatMap(([px, py]) => [px - pts[0][0], py - pts[0][1]]), style: ink })
  const neighbours: Record<string, any[]> = {
    'a shape': [{ id: 'N', type: 'geo', geo: 'rectangle', x: 200, y: 100, w: 60, h: 60, style: ink }],
    'a squiggle': [strokeAt('N', Array.from({ length: 30 }, (_, i) => [200 + i * 3, 130 + Math.sin(i / 2) * 15]))],
    'a drawn square': [strokeAt('N', sq(200, 100, 60))],
    'a sticker': [{ id: 'N', type: 'note', x: 200, y: 90, w: 120, h: 120, text: '', noteColor: 'yellow', style: st() }],
    'a picture': [{ id: 'N', type: 'image', x: 200, y: 90, w: 120, h: 90, src: 'data:,', style: st() }],
  }
  for (const [name, objs] of Object.entries(neighbours)) {
    reset(); ed.setTool('draw'); ed.setStyle({ size: 2, dash: 'draw' }); ed.createShapes(objs as any)
    const pts = sq(100, 100, 60)
    timers = []
    fire('pointerdown', 8, 'pen', ...pts[0]); for (const q of pts.slice(1)) fire('pointermove', 8, 'pen', ...q)
    flush()
    const kind = (ed.snapPreview?.shape as any)?.geo
    fire('pointerup', 8, 'pen', ...pts[pts.length - 1]); timers = []; clock += 1000
    ok(kind === 'rectangle', `a square drawn with ${name} to its right still straightens (${kind ?? 'nothing'})`)
  }
  // Rounded corners: still a rectangle; real circles stay circles.
  const rounded = (w: number, h: number, cr: number) => { const r = Math.min(w, h) * cr, out: { x: number; y: number }[] = []; const seg = (ax: number, ay: number, bx: number, by: number) => { for (let i = 0; i < 12; i++) out.push({ x: 300 + ax + (bx - ax) * i / 12 + rnd(), y: 300 + ay + (by - ay) * i / 12 + rnd() }) }; const arc = (cx: number, cy: number, a0: number) => { for (let i = 0; i < 8; i++) { const a = a0 + Math.PI / 2 * i / 8; out.push({ x: 300 + cx + Math.cos(a) * r, y: 300 + cy + Math.sin(a) * r }) } }; seg(r, 0, w - r, 0); arc(w - r, r, -Math.PI / 2); seg(w, r, w, h - r); arc(w - r, h - r, 0); seg(w - r, h, r, h); arc(r, h - r, Math.PI / 2); seg(0, h - r, 0, r); arc(r, r, Math.PI); out.push(out[0], out[1]); return out }
  for (const cr of [0.15, 0.25, 0.3]) for (const [w, h] of [[150, 150], [200, 120]]) {
    const r = recognizeStroke(rounded(w, h, cr), 1) as any
    ok(r?.kind === 'rectangle', `a ${w}×${h} box with corners rounded ${cr * 100}% is a rectangle, not a circle (${r?.kind})`)
  }
  const circ = Array.from({ length: 70 }, (_, i) => ({ x: 300 + Math.cos(i / 64 * Math.PI * 2) * 80 + rnd() * 2, y: 300 + Math.sin(i / 64 * Math.PI * 2) * 76 + rnd() * 2 }))
  ok((recognizeStroke(circ, 1) as any)?.kind === 'ellipse', 'a circle is still a circle')
}

// ---- handwriting: descenders stay on their line; case ----
{
  const hw = await import('../src/lib/handwriting')
  const mk = (id: string, pts: number[][]): any => ({ id, type: 'draw', x: 0, y: 0, points: pts.flat(), style: st() })
  // Small letters on two lines (x-height 20, lines 60 apart), with «у» and «д» among them.
  const letterAt = (id: string, x: number, base: number) => mk(id, [[x, base - 20], [x + 6, base], [x + 12, base - 20], [x + 14, base - 4]])
  const u = (id: string, x: number, base: number) => mk(id, [[x, base - 20], [x + 6, base - 4], [x + 12, base - 20], [x + 8, base + 4], [x + 3, base + 18], [x - 2, base + 22]])
  const d = (id: string, x: number, base: number) => mk(id, [[x - 2, base + 9], [x, base], [x + 4, base - 20], [x + 10, base - 20], [x + 14, base], [x + 16, base + 9], [x + 16, base], [x - 2, base]])
  const strokes = [letterAt('a1', 100, 100), u('у1', 120, 100), letterAt('a2', 140, 100), d('д1', 160, 100), letterAt('a3', 185, 100),
    letterAt('b1', 100, 160), u('у2', 120, 160), d('д2', 140, 160), letterAt('b2', 165, 160)]
  const lines = hw.splitLines(strokes, getBounds)
  ok(lines.length === 2 && lines[0].map((q: any) => q.id).join() === 'a1,у1,a2,д1,a3' && lines[1].map((q: any) => q.id).join() === 'b1,у2,д2,b2', `«у» and «д» stay on their own line (${lines.map((l) => l.map((q: any) => q.id).join('')).join(' / ')})`)
  const xh = hw.writingXHeight(strokes, getBounds)
  ok(xh >= 16 && xh <= 24, `the writing's x-height is found from its letters' bodies (${xh.toFixed(1)}; tails don't count)`)
  const area = hw.writingArea(100, 22, xh)
  ok(area.h >= xh * hw.AREA_PER_X_HEIGHT - 1e-9 && area.h > 22, 'a line of small letters gets a writing area with room above (not read as capitals)')
  ok(hw.writingArea(100, 80, xh).h === 80, 'a line with tall capitals keeps its own height')
  // Checklists: an item whose writing has «у» with a long tail is still one line.
  const ck = await import('../src/canvas/checklist')
  reset()
  ed.createShapes([{ id: 'K', type: 'geo', geo: 'rectangle', x: 70, y: 80, w: 20, h: 20, checklist: 'done', style: st() } as any, letterAt('c1', 100, 100), u('у3', 120, 100), letterAt('c2', 140, 100), letterAt('c3', 160, 100)])
  clock += 2000
  const items = ck.checklistItems(getBounds(ed.store.get('K')!), shapes(), null, new Set(['K']))
  const strikes = ck.checklistDecor(shapes(), { dark: false, customColors: {} }).strikes
  ok(items.length === 4 && strikes.length === 1 && near(strikes[0].y, 90, 4), `a checklist line with «у» is one item, struck through its letters' middle (${items.length} items, ${strikes.map((q) => Math.round(q.y))})`)
}


// ---- rectangles drawn with sides running past their corners ----
{
  /** One stroke: each side runs `over` (of the shorter side) past its corner, then the pen comes back. */
  const overrun = (w: number, h: number, over: number, rot = 0) => {
    const c = [[0, 0], [w, 0], [w, h], [0, h]], pts: { x: number; y: number }[] = []
    for (let k = 0; k < 4; k++) {
      const [ax, ay] = c[k], [bx, by] = c[(k + 1) % 4], L = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / L, uy = (by - ay) / L
      const s0 = k === 0 ? 0 : -over * Math.min(w, h) * 0.4, s1 = L + over * Math.min(w, h) * (k === 0 ? 0.3 : 1)
      for (let i = 0; i <= 40; i++) { const sv = s0 + (s1 - s0) * i / 40; pts.push({ x: ax + ux * sv + rnd(), y: ay + uy * sv + rnd() }) }
    }
    for (let i = 0; i < 6; i++) pts.push({ x: (i / 6) * w * 0.08, y: rnd() })
    const cs = Math.cos(rot), sn = Math.sin(rot)
    return pts.map((p) => ({ x: 300 + p.x * cs - p.y * sn, y: 300 + p.x * sn + p.y * cs }))
  }
  for (const over of [0.1, 0.2, 0.3]) for (const [w, h] of [[150, 150], [220, 130]]) {
    const r = recognizeStroke(overrun(w, h, over), 1) as any
    ok(r?.kind === 'rectangle', `a ${w}×${h} box whose sides run ${over * 100}% past the corners is a rectangle (${r?.kind ?? 'nothing'})`)
    if (r?.kind === 'rectangle') ok(near(r.box.w, w, w * 0.08) && near(r.box.h, h, h * 0.08), `  and it's the box's own size, over-runs left out (${Math.round(r.box.w)}×${Math.round(r.box.h)})`)
  }
  const tilted = recognizeStroke(overrun(200, 120, 0.2, 0.3), 1) as any
  ok(tilted?.kind === 'rectangle' && near(tilted.rotation ?? 0, 0.3, 0.06), 'turned, too (and keeps its turn)')
  const tri = Array.from({ length: 90 }, (_, i) => { const k = Math.floor(i / 30), t = (i % 30) / 30, c = [[0, 0], [160, 0], [0, 140]], a = c[k], b = c[(k + 1) % 3]; return { x: 300 + a[0] + (b[0] - a[0]) * t + rnd(), y: 300 + a[1] + (b[1] - a[1]) * t + rnd() } })
  tri.push(tri[0])
  ok((recognizeStroke(tri, 1) as any)?.kind === 'triangle', 'a right triangle (two square sides) stays a triangle')
}

// ---- handwriting: «Т», descenders ----
{
  const hw = await import('../src/lib/handwriting')
  let n = 0
  const S = (label: string, pts: number[][]): any => ({ id: `${label}#${n++}`, type: 'draw', x: 0, y: 0, points: pts.flat(), style: st() })
  const L: Record<string, (x: number, b: number) => any[]> = {
    'Т': (x, b) => [S('Т-bar', [[x, b - 32], [x + 22, b - 31]]), S('Т-stem', [[x + 11, b - 31], [x + 11, b]])],
    'т': (x, b) => [S('т-bar', [[x, b - 20], [x + 16, b - 20]]), S('т-stem', [[x + 8, b - 20], [x + 8, b]])],
    'у': (x, b) => [S('у-arm', [[x, b - 20], [x + 7, b - 6]]), S('у-tail', [[x + 14, b - 20], [x + 6, b + 2], [x + 1, b + 14]])],
    'д': (x, b) => [S('д', [[x, b + 7], [x + 1, b], [x + 5, b - 20], [x + 12, b - 20], [x + 14, b], [x + 16, b + 7], [x + 16, b], [x, b]])],
    'р': (x, b) => [S('р', [[x, b + 14], [x, b - 20], [x + 10, b - 18], [x + 10, b - 8], [x, b - 6]])],
    'ф': (x, b) => [S('ф-stem', [[x + 9, b - 30], [x + 9, b + 14]]), S('ф-o', [[x + 9, b - 18], [x, b - 10], [x + 9, b - 2], [x + 18, b - 10], [x + 9, b - 18]])],
    'а': (x, b) => [S('а', [[x + 12, b - 16], [x, b - 18], [x, b - 2], [x + 12, b - 4], [x + 13, b - 20], [x + 13, b]])],
    'о': (x, b) => [S('о', [[x + 7, b - 20], [x, b - 10], [x + 7, b], [x + 14, b - 10], [x + 7, b - 20]])],
  }
  const word = (txt: string, x: number, b: number) => { const out: any[] = []; for (const ch of txt) { out.push(...L[ch](x, b)); x += 20 } return out }
  for (const gap of [70, 48]) {
    n = 0
    const all = [...word('Туда', 100, 100), ...word('руфа', 220, 100), ...word('Тору', 100, 100 + gap), ...word('дуфо', 220, 100 + gap), ...word('уда', 100, 100 + 2 * gap)]
    const lines = hw.splitLines(all, getBounds).map((l) => l.map((q: any) => q.id.split('#')[0].replace(/-.*/, '')).join(''))
    ok(lines.join(' / ') === 'ТТуударууффа / ТТоруудууффо / ууда', `print writing with «у», «д», «р», «ф» on lines ${gap} apart: each letter on its own line (${lines.join(' / ')})`)
  }
  n = 0
  const line = [...word('Туда', 100, 100), ...word('то', 220, 100)]
  const ts = hw.crossbarTs(line, getBounds, 20)
  ok(ts.length === 2 && ts[0].capital && !ts[1].capital && ts[0].at < 0.2 && ts[1].at > 0.7, `«Т» and «т» written as bar + stem are found, capital and small (${JSON.stringify(ts.map((q) => q.capital))})`)
  ok(hw.fixCrossbarLetters('1-уда то', ts.slice(0, 1)) === 'Туда то', 'a «Т» read as "1-" is set right')
  ok(hw.fixCrossbarLetters('-1уда', ts.slice(0, 1)) === 'Туда' && hw.fixCrossbarLetters('1уда', ts.slice(0, 1)) === 'Туда', 'so is "-1" or a stray "1"')
  ok(hw.fixCrossbarLetters('Туда 1о', ts) === 'Туда то', 'a small «т» too (by its place in the line)')
  ok(hw.fixCrossbarLetters('1-й урок', []) === '1-й урок', 'a real "1-й" (no crossbar written) is left alone')
  ok(hw.fixCrossbarLetters('1уда 1-й', [{ at: 0.05, capital: true }]) === 'Туда 1-й', 'and stays when a «Т» elsewhere on the line is fixed')
  ok(hw.fixCrossbarLetters('1-able', [{ at: 0.05, capital: true }]) === 'Table' && hw.fixCrossbarLetters('Ill', [{ at: 0.5, capital: true }]) === 'Ill', 'Latin: "1-able" → "Table"; a real "I"/"l" stays')
  // A bar added after the rest of the word goes right after its stem for the recogniser.
  n = 0
  const [bar, stem] = L['Т'](100, 100), rest = word('уда', 120, 100)
  const ordered = hw.crossbarsWithStems([stem, ...rest, bar], getBounds, 20)
  ok(ordered.indexOf(bar) === ordered.indexOf(stem) + 1 && ordered.length === rest.length + 2, 'a «Т» bar written last is passed on right after its stem')
}


// ---- vector boolean operations ----
{
  const g0 = await import('../src/canvas/geometry')
  const area = (sh: any) => g0.fillRings(sh).reduce((a: number, r: any[]) => { let v = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; v += p.x * q.y - q.x * p.y } return a + Math.abs(v) / 2 }, 0)
  const two = (extraA: any = {}, extraB: any = {}) => {
    reset()
    ed.createShapes([
      { id: 'Z0', type: 'geo', geo: 'ellipse', x: 600, y: 600, w: 40, h: 40, style: st() },
      { id: 'A', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 200, h: 150, fillColor: 'blue', style: { ...st(), color: 'red', dash: 'solid', fill: 'solid' }, ...extraA },
      { id: 'B', type: 'geo', geo: 'rectangle', x: 200, y: 150, w: 200, h: 150, fillColor: 'green', style: { ...st(), color: 'black', dash: 'dashed', fill: 'semi' }, ...extraB },
      { id: 'Z1', type: 'geo', geo: 'ellipse', x: 700, y: 600, w: 40, h: 40, style: st() },
    ] as any)
    ed.select(['A', 'B'])
  }
  const result = () => shapes().find((x) => x.type === 'fill') as any
  const at = (x: number, y: number) => !!result() && g0.hitTest(result(), { x, y }, 0)
  two()
  ok(ed.canBoolean(), 'two overlapping shapes: the shape operations are offered')
  ed.booleanSelection('weld')
  ok(shapes().length === 3 && near(area(result()), 50000, 50) && at(150, 120) && at(350, 280) && at(250, 200), `Weld: one outline around both (area ${Math.round(area(result()))})`)
  ok(result().style.color === 'blue' && result().outlineColor === 'red' && ed.selectedIds.has(result().id), 'it looks like the back one, and is selected')
  ok(shapes().map((x) => x.id).join() === `Z0,${result().id},Z1`, 'in the back one\'s place in the layers')
  ed.store.undo()
  ok(!!ed.store.get('A') && !!ed.store.get('B') && !result(), 'one undo brings both back')
  two(); ed.booleanSelection('backMinusFront')
  ok(near(area(result()), 20000, 50) && at(150, 120) && !at(250, 200) && !at(350, 280), `Back minus front: the back one with the front's area cut away (${Math.round(area(result()))})`)
  two(); ed.booleanSelection('frontMinusBack')
  ok(near(area(result()), 20000, 50) && at(350, 280) && !at(250, 200) && result().style.color === 'green' && result().fillStyle === 'semi' && result().style.dash === 'dashed', 'Front minus back: the front one (with its own look) minus the back one')
  two(); ed.booleanSelection('intersect')
  ok(near(area(result()), 10000, 50) && at(250, 200) && !at(150, 120), 'Intersect: only the overlap')
  two(); ed.booleanSelection('exclude')
  ok(near(area(result()), 40000, 50) && !at(250, 200) && at(150, 120) && at(350, 280), 'Exclude: both, without the overlap')
  // Not overlapping: intersect leaves nothing, so nothing happens.
  two({}, { x: 500, y: 400 })
  ok(!ed.booleanSelection('intersect') && !!ed.store.get('A') && !!ed.store.get('B'), 'intersecting shapes that don\'t overlap changes nothing')
  // A label stays as text; a sticker in the selection is left alone.
  two({ text: 'Plan' })
  ed.createShapes([{ id: 'N', type: 'note', x: 120, y: 120, w: 60, h: 60, text: '', noteColor: 'yellow', style: st() } as any])
  ed.select(['A', 'B', 'N'])
  ed.booleanSelection('weld')
  ok(!!ed.store.get('N') && shapes().some((x) => x.type === 'text' && (x as any).text === 'Plan'), 'a label is kept (as text); a sticker isn\'t taken')
  // A closed pen loop takes part too; a single shape or text doesn't make it possible.
  reset()
  ed.createShapes([{ id: 'R', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 100, h: 100, style: { ...st(), fill: 'solid' } }, { id: 'L', type: 'draw', x: 180, y: 150, points: Array.from({ length: 33 }, (_, i) => [Math.cos(i / 32 * Math.PI * 2) * 40 + 40, Math.sin(i / 32 * Math.PI * 2) * 40]).flat(), style: st() }] as any)
  ed.select(['R', 'L'])
  ok(ed.canBoolean() && ed.booleanSelection('weld') && shapes().length === 1, 'a closed pen loop welds with a shape')
  ed.select([shapes()[0].id])
  ok(!ed.canBoolean(), 'one object alone: no shape operation')
  const om = readFileSync(P + 'components/ObjectMenu.tsx', 'utf8')
  const row2 = om.slice(om.indexOf('aria-label="Combine"'))
  ok(om.indexOf('aria-label="Actions"') < om.indexOf('aria-label="Combine"') && row2.indexOf('icon="group"') < row2.indexOf("bool('weld'") && row2.indexOf("bool('weld'") < row2.indexOf("bool('backMinusFront'") && row2.indexOf("bool('intersect'") < row2.indexOf("bool('exclude'"), 'a second row under copy / duplicate: Group first, then Weld, Trim ×2, Intersect, Exclude')
}

// ---- sticker settings in sections ----
{
  const { exportSvg } = await import('../src/canvas/export')
  const g0 = await import('../src/canvas/geometry')
  const note = (extra: any = {}) => ({ id: 'N', type: 'note', x: 0, y: 0, w: 200, h: 200, text: 'Hi', noteColor: 'yellow', style: st(), ...extra }) as any
  ok(/<circle/.test(exportSvg([note()], { background: false })!) && !/<circle/.test(exportSvg([note({ noPin: true })], { background: false })!), 'the pin can be hidden')
  ok(g0.notePin(200, 200, 'left').cx < 50 && g0.notePin(200, 200, 'right').cx > 150 && g0.notePin(200, 200).cx === 100, 'and placed left, centre or right')
  ok((exportSvg([note({ paperPattern: 'lined' })], { background: false })!.match(/<line /g) ?? []).length >= 5 && (exportSvg([note({ paperPattern: 'dots' })], { background: false })!.match(/r="1.4"/g) ?? []).length > 20, 'the paper can be lined, squared or dotted')
  ok(/text-anchor="end"/.test(exportSvg([note({ align: 'right' })], { background: false })!) && !/text-anchor/.test(exportSvg([note({ align: 'left' })], { background: false })!), 'its text lines up left, centre or right')
  const ts = readFileSync(P + 'components/TextSection.tsx', 'utf8')
  ok(!/MenuCard|<section/.test(ts) && /<StickerPaper/.test(ts) && /<StickerPin/.test(ts) && /label="Texture"/.test(ts) && /title="Paper opacity \(the text stays\)"/.test(ts) && /<Switch checked=\{shown\} label="Show the pin"/.test(ts) && /label="Position"/.test(ts), 'the sticker menu is one plain panel again (no section cards), still with texture, opacity, pin on/off and position')
}


// ---- thickness presets ----
{
  const ts = await import('../src/lib/thicknessSlots')
  const empty = ts.loadThicknessSlots()
  ok(empty.length === 4 && empty.every((v) => v === null), 'four preset slots, empty to start with (or when nothing can be saved)')
  const one = ts.withSlot(empty, 1, 7.26)
  ok(one[1] === 7.5 && one[0] === null && empty[1] === null, 'tapping an empty slot saves the thickness in use (rounded like the slider)')
  ok(ts.withSlot(empty, 2, 42.4)[2] === 42, 'thick ones in whole pixels')
  ok(ts.withoutSlot(one, 1).every((v) => v === null), 'dropping it on the trash empties the slot')
  const trash = { x: 200, y: 100 }
  ok(ts.overTrash(trash, { x: 200 + ts.TRASH_R + ts.TRASH_MAGNET - 1, y: 100 }, false), 'the trash catches the preset a little before it\'s on it (magnetic)')
  ok(!ts.overTrash(trash, { x: 200 + ts.TRASH_R + ts.TRASH_MAGNET + 5, y: 100 }, false) && ts.overTrash(trash, { x: 200 + ts.TRASH_R + ts.TRASH_MAGNET + 5, y: 100 }, true), 'and holds it a little further once it\'s there (no flicker)')
  ok(ts.trashPlace({ left: 100, top: 300, width: 40, height: 40 }).y < 300 && ts.trashPlace({ left: 100, top: 20, width: 40, height: 40 }).y > 60, 'the trash appears above the slot (below it near the top of the screen)')
  const sp = readFileSync(P + 'components/rail/StrokePopover.tsx', 'utf8')
  ok(/<ThicknessPresets width=\{width\}/.test(sp) && /createPortal\(<DragToTrash/.test(sp) && /editor\.setStyle\(\{ size: v \}\)/.test(sp), 'under the thickness slider; a filled slot applies its thickness; held, it drags to a trash')
}


// ---- pill sliders ----
{
  const ps = await import('../src/components/PillSlider')
  ok(ps.pillWidth('100') > ps.pillWidth('5') - 1 && ps.pillWidth('100') >= 30 && ps.pillWidth('Auto') > ps.pillWidth('100'), 'the pill is sized for the longest value it shows (so it doesn\'t jump)')
  const { readdirSync } = await import('node:fs')
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(`${dir}/${d.name}`) : d.name.endsWith('.tsx') ? [`${dir}/${d.name}`] : []))
  const all = files(P + 'components')
  const ranges = all.filter((f) => /type="range"/.test(readFileSync(f, 'utf8'))).map((f) => f.split('/').pop())
  ok(ranges.join() === 'PillSlider.tsx', `every slider in the app is a pill slider (${ranges.join(', ')})`)
  const src = all.map((f) => readFileSync(f, 'utf8')).join('\n')
  const units = (src.match(/unit="px"/g) ?? []).length + (src.match(/unit="%"/g) ?? []).length
  ok(units >= 7, `with its unit (px, %) right of the track (${units} sliders)`)
  const css = readFileSync(P + 'index.css', 'utf8')
  ok(/width: var\(--pill-w, 32px\)/.test(css) && /\.cf-pill-range:active ~ \.cf-pill-rail \.cf-pill/.test(css) && /width: `calc\(100% - \$\{pill\}px\)`, transform: `translateX\(\$\{f \* 100\}%\)`/.test(readFileSync(P + 'components/PillSlider.tsx', 'utf8')), 'the pill sits exactly on the (invisible) native handle (its layer spans the travel, moved by a transform) and lights up while dragged')
  ok(/\.cf-pill-rail \{[^}]*will-change: transform;[^}]*transition: transform 140ms/.test(css) && /\.cf-pill-fill \{[^}]*transition: clip-path/.test(css), 'sliders glide: the pill moves on the GPU with a short ease, the filled track follows')
}


// ---- two fingers: tap (Undo) vs navigation ----
{
  const T = (type: string, id: number, x: number, y: number) => fire(type, id, 'touch', x, y, { width: 10, height: 10 })
  const fresh = () => { reset(); ed.setViewportSize(800, 600); ed.setCamera({ x: 0, y: 0, z: 1 }); ed.setTool('draw'); ed.createShapes([{ id: 'U', type: 'geo', geo: 'rectangle', x: 50, y: 50, w: 40, h: 40, style: st() }] as any); clock += 5000 }
  const cam = () => ({ ...ed.camera })
  // A clean, quick tap of two close fingers: Undo.
  fresh(); T('pointerdown', 91, 400, 300); clock += 15; T('pointerdown', 92, 480, 300); clock += 90; T('pointerup', 92, 480, 300); T('pointerup', 91, 400, 300); clock += 1000
  ok(!ed.store.get('U'), 'two close fingers, a quick still tap: Undo')
  // Wide apart (thumb and finger): navigation, never Undo; the view follows from the first move.
  fresh(); const c0 = cam()
  T('pointerdown', 91, 200, 300); clock += 15; T('pointerdown', 92, 400, 300); clock += 16; T('pointermove', 92, 405, 300)
  const c1 = cam()
  T('pointerup', 92, 405, 300); T('pointerup', 91, 200, 300); clock += 1000
  ok(c1.z !== c0.z, 'fingers landing wide apart (≥150 px) start zooming straight away, even on a 5 px move')
  ok(!!ed.store.get('U'), 'and a quick still tap that wide doesn\'t undo')
  // Close together: a little jiggle (inside the deadzone) leaves the view still…
  fresh(); const d0 = cam()
  T('pointerdown', 91, 400, 300); clock += 15; T('pointerdown', 92, 480, 300); clock += 16; T('pointermove', 92, 488, 303); T('pointermove', 91, 396, 298)
  const d1 = cam()
  ok(d1.x === d0.x && d1.y === d0.y && d1.z === d0.z, 'close fingers moving within the 12 px deadzone: the view doesn\'t budge')
  // …past it the pinch follows the fingers from where they touched down: what was under them stays under them.
  const under = ed.screenToPage({ x: 440, y: 300 })
  clock += 16; T('pointermove', 92, 560, 300)
  const m = ed.pageToScreen(under)
  ok(cam().z > 1.5 && near(m.x, (396 + 560) / 2, 0.5) && near(m.y, (298 + 300) / 2, 0.5), 'past the deadzone it zooms with the fingers, the spot between them staying between them')
  T('pointerup', 92, 560, 300); T('pointerup', 91, 396, 298); clock += 1000
  ok(!!ed.store.get('U'), 'a pinch that started close together never undoes')
  // Moved past the deadzone and back: not a tap.
  fresh(); T('pointerdown', 91, 400, 300); clock += 15; T('pointerdown', 92, 480, 300); clock += 30; T('pointermove', 92, 500, 300); clock += 30; T('pointermove', 92, 480, 300); clock += 30; T('pointerup', 92, 480, 300); T('pointerup', 91, 400, 300); clock += 1000
  ok(!!ed.store.get('U'), 'a finger that slid out and back isn\'t a tap')
  // Too slow: resting fingers aren't a tap.
  fresh(); T('pointerdown', 91, 400, 300); clock += 15; T('pointerdown', 92, 480, 300); clock += 260; T('pointerup', 92, 480, 300); T('pointerup', 91, 400, 300); clock += 1000
  ok(!!ed.store.get('U'), 'fingers left down longer than 250 ms aren\'t a tap')
}


// ---- custom colour: button after the presets, panel beside the menu ----
{
  const cc = await import('../src/lib/colorPanel')
  ok(cc.channelPercent(0) === 0 && cc.channelPercent(128) === 50 && cc.channelPercent(255) === 100, 'each R/G/B slider shows its share (%) right of the track')
  const src = (f: string) => readFileSync(P + f, 'utf8')
  const cp = src('components/rail/ColorPopover.tsx')
  ok(cp.indexOf('PRESETS.map') < cp.indexOf('<ColorControls') && !/<CustomColorButton|<SwatchesWithCustom|createPortal/.test(cp) && /wheelSize=\{170\}/.test(cp), 'toolbar colours: one card, presets on top, the wheel, eyedropper and R/G/B sliders right below (no separate panel)')
  const ccSrc = src('components/CustomColor.tsx')
  const controls = ccSrc.slice(ccSrc.indexOf('export function ColorControls'))
  ok(/<ColorWheel/.test(controls) && /tool-eyedropper/.test(controls) && /\['R', 'G', 'B'\]/.test(controls) && /<ColorControls hex=\{hex\} onChange=\{onChange\} onEyedrop=\{onEyedrop\} \/>/.test(ccSrc), 'the same controls fill the object menus\' separate panel')
  const sc = src('components/ShapeColors.tsx'), ts = src('components/TextSection.tsx')
  const buttons = (sc.match(/<CustomColorButton/g) ?? []).length + (ts.match(/<CustomColorButton/g) ?? []).length
  ok(buttons === 6 && !/<ColorWheel/.test(sc + ts), `object menu: line, fill, colour, text, paper and pin colours all open the same side panel (${buttons})`)
  const c = src('components/CustomColor.tsx')
  ok(/<ColorWheel/.test(c) && (c.match(/<PillSlider/g) ?? []).length === 1 && /\['R', 'G', 'B'\]/.test(c) && /placePanel\(/.test(c) && /cf-flyout-\$\{/.test(c), 'its panel: the wheel and pill R/G/B sliders, sliding out from the menu')
  ok(/flex-wrap[^"]*\$\{gap\}[^<]*\{children\}<\/div>\s*<span aria-hidden className="h-6 w-px/.test(c) && (sc.match(/custom=\{<CustomColorButton/g) ?? []).length === 3 && (ts.match(/custom=\{\s*<CustomColorButton/g) ?? []).length === 3, 'the custom button sits apart, right of the presets past a divider, in every colour row')
  // Centred on the menu: beside it (vertically centred), else below / above (horizontally centred).
  const menu = { left: 100, top: 200, right: 400, bottom: 500 }
  const r = cc.placePanel(menu, 236, 300, 1200, 900)
  ok(r.side === 'right' && r.left === 408 && r.top + 150 === 350, `panel right of the menu, centred on it vertically (${JSON.stringify(r)})`)
  const l = cc.placePanel({ left: 700, top: 200, right: 1000, bottom: 500 }, 236, 300, 1200, 900)
  ok(l.side === 'left' && l.left + 236 === 692 && l.top + 150 === 350, `no room right: left of it, still centred (${JSON.stringify(l)})`)
  const b = cc.placePanel({ left: 50, top: 100, right: 550, bottom: 300 }, 236, 300, 600, 900)
  ok(b.side === 'below' && b.top === 308 && b.left + 118 === 300, `no room beside: beneath it, centred horizontally (${JSON.stringify(b)})`)
  const a = cc.placePanel({ left: 50, top: 500, right: 550, bottom: 800 }, 236, 300, 600, 900)
  ok(a.side === 'above' && a.top + 300 === 492 && a.left + 118 === 300, `no room beneath either: above it (${JSON.stringify(a)})`)
  const tall = cc.placePanel({ left: 100, top: 0, right: 400, bottom: 120 }, 236, 300, 1200, 900)
  ok(tall.top === 8, 'kept on screen when centring would push it off the top')
  ok(/onChange=\{\(h\) => onChange\(h, merge\)\}/.test(c) && /onChange\(rgbToHex\(\.\.\.next\), merge\)/.test(c), 'the wheel and the sliders apply the colour as they move (a drag is one undo step)')
}

// ---- pill segmented controls: one control everywhere, a sliding highlight ----
{
  const ps = await import('../src/components/PillSegmented')
  const toRight = ps.pillTransition(10, 80).split(/, (?=left|right)/), toLeft = ps.pillTransition(80, 10).split(/, (?=left|right)/)
  ok(toRight[0].startsWith('left') && toRight[0].endsWith(' 50ms') && toRight[1].startsWith('right') && !toRight[1].endsWith(' 50ms'), `moving right: the right edge leads, the left one trails (${toRight})`)
  ok(toLeft[0].startsWith('left') && !toLeft[0].endsWith(' 50ms') && toLeft[1].endsWith(' 50ms'), `moving left: the left edge leads (${toLeft})`)
  ok(!/ 50ms/.test(ps.pillTransition(null, 10)), 'no lag when nothing was picked before')
  const src = (f: string) => readFileSync(P + f, 'utf8')
  const ts = src('components/TextSection.tsx'), sc = src('components/ShapeColors.tsx'), sp = src('components/rail/ShapesPopover.tsx')
  ok((ts.match(/<PillSegmented/g) ?? []).length === 2 && /<Segmented\s+label="Texture"/.test(ts) && /<Segmented\s+label="Position"/.test(ts), 'alignment, texture and pin position use the pill control')
  ok(/<PillSegmented\s+label="Line style"/.test(sc) && /<PillSegmented\s+label="Fill"/.test(sp), 'line style and fill style too')
  const pc = src('components/PillSegmented.tsx')
  ok(/cf-seg relative flex min-w-0 rounded-full shadow-\[inset_0_0_0_1px_var\(--color-outline\)\]/.test(pc) && /cf-seg-pill pointer-events-none absolute rounded-full bg-\[var\(--color-selected-container\)\]/.test(pc) && /style=\{\{ padding: SEG_PAD \}\}/.test(pc) && /top: SEG_PAD, bottom: SEG_PAD, left: pill\.left, right: pill\.right/.test(pc) && /role="radio"/.test(pc) && !/gap-0\.5/.test(pc), 'a pill track with the same inset on all four sides, options edge to edge, one sliding highlight pill')
  ok(ps.SEG_PAD === 3 && /items-center justify-center/.test(pc), 'option content dead centre')
  const cc = src('components/CustomColor.tsx')
  ok(/tool-eyedropper/.test(cc) && /startColorPick\(/.test(cc) && /onEyedrop=\{pick\}/.test(src('components/rail/ColorPopover.tsx')), 'the custom colour panel has an eyedropper (the toolbar one keeps the usual pick)')
}

// ---- text-size slider: no flicker at 95 % ↔ Auto ----
{
  const { snapTextScale } = await import('../src/canvas/geometry')
  ok(snapTextScale(1) === undefined && snapTextScale(0.99) === undefined && snapTextScale(0.976) === undefined, 'the top step is Auto (stored as nothing)')
  ok(snapTextScale(0.95) === 0.95 && snapTextScale(0.96) === 0.95 && snapTextScale(0.9500001) === 0.95, '95 % stays 95 % (no in-between values)')
  ok(snapTextScale(0.2) === 0.4 && snapTextScale(0.63) === 0.65, 'snapped to the 5 % steps, never below the minimum')
  const ts = readFileSync(P + 'components/TextSection.tsx', 'utf8')
  ok(/reserveUnit="%"/.test(ts) && /\$\{auto \? 'invisible' : ''\}/.test(ts) && !/scale !== 1 && \(/.test(ts), 'the "%" and the reset button keep their room at Auto: the track never changes length under the finger')
  ok(/if \(\(next \?\? 1\) !== scale\)/.test(ts), 'a drag over the same step stores nothing again')
}

// ---- Material 3: the one theme ----
{
  const css = readFileSync(P + 'index.css', 'utf8'), main = readFileSync(P + 'main.tsx', 'utf8'), vite = readFileSync(P + '../vite.config.ts', 'utf8')
  ok(/--md-sys-color-primary: #0b57d0;/.test(css) && /:root\.dark \{\s*--md-sys-color-primary: #a8c7fa;/.test(css) && /--md-sys-color-secondary: /.test(css) && /--md-sys-color-tertiary: /.test(css) && /--color-panel: var\(--md-sys-color-surface-container\);/.test(css) && /--color-muted-2: var\(--md-sys-state-hover\);/.test(css), 'Google M3 colour roles (light and dark) are the app\'s tokens')
  ok(/--shadow-3: 0 0 0 1px var\(--md-sys-color-outline-variant\), 0 1px 2px rgb\(0 0 0 \/ 0\.3\), 0 2px 6px 2px rgb\(0 0 0 \/ 0\.15\);/.test(css), 'menus: a 1 px outline-variant edge and only M3\'s light level-2 shadow')
  ok(/:hover \{\s*--cf-state: 8%;/.test(css) && /:is\(:focus-visible, :active\) \{\s*--cf-state: 12%;/.test(css) && /color-mix\(in srgb, currentColor var\(--cf-state\), transparent\)/.test(css), 'state layers: hover 8 %, focus and press 12 %, in the content colour')
  ok(/:not\(:disabled\):active \{\s*scale: 0\.96;/.test(css), 'press: compressed to 0.96')
  ok(/--m3-emph-decel: cubic-bezier\(0\.05, 0\.7, 0\.1, 1\);/.test(css) && /--m3-emph-accel: cubic-bezier\(0\.3, 0, 0\.8, 0\.15\);/.test(css) && /--m3-emphasized: cubic-bezier\(0\.2, 0, 0, 1\);/.test(css) && /--default-transition-timing-function: var\(--m3-standard\);/.test(css), 'M3 easing curves, also for Tailwind\'s own transitions')
  ok(/@supports \(transition-timing-function: linear\(0, 1\)\)[^}]*--m3-spring: linear\(0, /.test(css), 'real damped springs (linear()) where supported')
  ok(/\.cf-enter \{\s*animation: cf-pop 280ms var\(--m3-emph-decel\) both;/.test(css) && /\[data-cf-closing\] > \* \{\s*animation: cf-pop-out 170ms var\(--m3-emph-accel\) both !important;/.test(css) && /from \{ opacity: 0; transform: scale\(0\.92\); \}/.test(css), 'menus open with emphasized decelerate (0.92 → 1), close with emphasized accelerate')
  const all = readdirSync(P + 'components', { recursive: true }).filter((f) => String(f).endsWith('.tsx')).map((f) => readFileSync(P + 'components/' + f, 'utf8')).join('\n')
  ok(!/animate-\[cf-pop_|ease-out\]|hover:bg-\[var\(--color-muted-2\)\]/.test(all) && /<Presence open=\{open\}>\{popover\}<\/Presence>/.test(all), 'no generic ease-out pop-ups or ad-hoc hover fills left; rail menus play their exit')
  ok(!/bg-\[var\(--color-selected\)\]\/(12|20)/.test(all) && !/active \? 'bg-\[var\(--color-selected\)\]/.test(all) && (all.match(/bg-\[var\(--color-selected-container\)\] (font-medium )?text-\[var\(--color-on-selected-container\)\]/g) ?? []).length >= 6, 'selected tools, toggles and list items: secondaryContainer, never a flat primary fill')
  ok(/import '@fontsource-variable\/roboto-flex'/.test(main) && !/ui-theme|VITE_UI/.test(main + vite) && !existsSync(P + 'themes') && !existsSync(P + '../scripts/build-debug2.sh') && !/m3/.test(readFileSync(P + '../android/app/build.gradle', 'utf8')), 'no theme split any more: one build, one theme')
  // Morphs: pixel radii only, never a percentage or an "infinite" one.
  const radii = [...css.matchAll(/\.(cf-toggle|cf-radial-item|cf-pill|cf-switch-thumb)[^{]*\{[^}]*border-radius: ([^;]+);/g)].map((m) => m[2])
  ok(radii.length >= 6 && radii.every((r) => /px|var\(--cf-r/.test(r) && !/%|infinity|9999/.test(r)), `every morphing shape goes pixel radius to pixel radius (${radii.join(' | ')})`)
  ok(/\.cf-toggle \{\s*border-radius: 18px;\s*will-change: transform, border-radius;/.test(css) && /\.cf-toggle\[aria-pressed='true'\] \{\s*border-radius: 12px;/.test(css), 'a selected tool: 18 px (a circle at 36 px) → 12 px')
  ok(/className=\{`cf-toggle relative grid size-9/.test(readFileSync(P + 'components/rail/primitives.tsx', 'utf8')) && !/rounded-full/.test(readFileSync(P + 'components/rail/primitives.tsx', 'utf8').split('export function RailButton')[1].split('export function')[0]), 'tool buttons use it (no rounded-full to morph from)')
  ok(/'--cf-r': `\$\{r\}px`/.test(readFileSync(P + 'components/RadialMenu.tsx', 'utf8')) && /border-radius: calc\(var\(--cf-r, 24px\) \* 0\.6\)/.test(css), 'radial items: half their size (px) → 60 % of that (px)')
  // Switches: M3 sizes, one component.
  ok(/\.cf-switch \{[^}]*width: 52px;[^}]*height: 32px;[^}]*margin: 4px;/.test(css) && /scale\(0\.6667\)/.test(css) && /\.cf-switch::after \{[^}]*width: 40px;/.test(css), 'switches: 52 × 32, thumb 16 px off / 24 px on, a 40 px halo inside a 4 px margin')
  const sw = ['components/TopBar.tsx', 'components/rail/StrokePopover.tsx', 'components/TextSection.tsx'].map((f) => readFileSync(P + f, 'utf8'))
  ok(sw.every((t) => /<Switch /.test(t) && !/role="switch"/.test(t)), 'every switch in the app is that one')
  // Sliders: clear of their neighbours.
  const sl = readFileSync(P + 'components/PillSlider.tsx', 'utf8')
  ok(/gap-2/.test(sl) && /absolute inset-y-0 left-1 right-1/.test(sl) && /reserveUnit="100%"/.test(readFileSync(P + 'components/CustomColor.tsx', 'utf8')), 'slider tracks keep 4 px clear each side and 8 px to the unit; units that grow keep their room')
  ok(/\.cf-pill \{[^}]*top: 2px;[^}]*height: 24px;/.test(css) && /\.cf-pill-range \{[^}]*height: 28px;/.test(css) && /scale: 1\.06;/.test(css), 'the pill fits its 28 px row, even held (6 % bigger)')
}

// ---- opacity all the way down to 0 % ----
{
  reset()
  ed.createShapes([
    { id: 'o-rect', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 200, h: 150, style: { ...st(), color: 'black', fill: 'solid', opacity: 0 } },
    { id: 'o-ink', type: 'draw', x: 500, y: 100, points: [0, 0, 100, 0, 200, 10], style: { ...st(), opacity: 0 } },
    { id: 'o-note', type: 'note', x: 100, y: 400, w: 200, h: 200, text: 'hi', noteColor: 'yellow', paperOpacity: 0, pinOpacity: 0, style: st() },
  ] as any)
  ed.setTool('select')
  ftap(200, 175)
  ok(ed.selectedIds.has('o-rect'), 'a shape at 0 % can still be tapped and selected')
  ftap(600, 103)
  ok(ed.selectedIds.has('o-ink'), 'a stroke at 0 % too')
  ftap(200, 500)
  ok(ed.selectedIds.has('o-note'), 'a sticker with no paper and no pin too')
  ed.select(['o-rect']); ed.setSelectionOpacity(0.5); ed.setSelectionOpacity(0)
  ok((ed.store.get('o-rect') as any).style.opacity === 0, 'the object opacity goes to exactly 0 (not back to a default)')
  ed.setSelectionOpacity(-0.2)
  ok((ed.store.get('o-rect') as any).style.opacity === 0, '(and not below)')
  ed.setSelectionPartOpacity('fill', 0); ed.setSelectionPartOpacity('line', 0)
  ok((ed.store.get('o-rect') as any).fillOpacity === 0 && (ed.store.get('o-rect') as any).lineOpacity === 0, 'outline and fill each to exactly 0')
  ed.setStyle({ opacity: 0 })
  ok(ed.style.opacity === 0, 'the pen\'s own opacity can be 0 too')
  const svg = (await import('../src/canvas/export')).exportSvg([ed.store.get('o-note')!])
  if (typeof svg === 'string') ok(!/rx="3" fill="/.test(svg) && !/fill="#e53935"/.test(svg) && />hi</.test(svg), 'exported: a sticker with paper and pin at 0 is just its text')
  ed.selectNone()
  const src = (f: string) => readFileSync(P + f, 'utf8')
  const ts = src('components/TextSection.tsx'), sp = src('components/rail/StrokePopover.tsx'), om = src('components/ObjectMenu.tsx'), html = src('shapes/HtmlShapes.tsx')
  ok(/<PillSlider\s+min=\{0\}\s+max=\{100\}\s+step=\{5\}/.test(sp) && !/min=\{5\}|min=\{10\}/.test(sp + ts), 'pen / marker opacity and sticker sliders start at 0 %')
  ok(/paperOpacity: v >= 1 \? undefined : v/.test(ts) && /pinOpacity: v >= 1 \? undefined : v/.test(ts) && /<OpacityRow \/>/.test(om) && !/single\?\.type === 'note' && !single\.bare\) && <OpacityRow/.test(om), 'stickers: paper and pin opacity of their own, and the whole sticker\'s in the opacity row')
  ok(/'--paper-a': paper/.test(html) && /calc\(0\.38 \* var\(--paper-a\)\)/.test(src('index.css')) && /opacity=\{shape\.pinOpacity \?\? 1\}/.test(html), 'the paper fades with its sheen and shadow, the text doesn\'t; the pin fades on its own')
}

// ---- 5 × 5 grid ----
{
  const bgm = await import('../src/canvas/background')
  ok(bgm.GRID_SUBDIVISIONS === 5 && /const big = step \* GRID_SUBDIVISIONS/.test(readFileSync(P + 'canvas/react/NativeCanvas.tsx', 'utf8')), 'a major line every 5th: 5 × 5 small squares in each big one')
  const steps = [0.05, 0.1, 0.2, 0.25, 0.4, 0.5, 0.8, 1, 1.5, 2, 3, 3.2, 4, 6, 8].map((z) => bgm.patternStepPx('grid', z))
  ok(steps.every((px) => px >= 16 && px <= 96), `the fine squares stay readable at every zoom (${steps.map((x) => x.toFixed(1)).join(', ')})`)
  // At every zoom the fine spacing (page units) is 32 × a power of 5: the same 5 × 5 matrix, so
  // zooming never shifts the lines, and snapping (which uses it) stays on them.
  const pages = [0.05, 0.25, 1, 4, 8].map((z) => bgm.patternStepPage('grid', z))
  ok(pages.every((u) => near(Math.log(u / 32) / Math.log(5), Math.round(Math.log(u / 32) / Math.log(5)), 1e-9)), `fine spacing = 32 × 5ⁿ at every zoom (${pages.join(', ')})`)
  ok(bgm.patternStepPx('dots', 0.25) === 16, 'dots and ruled paper still double / halve')
}

// ---- point snapping (lines, arrows, corners) ----
{
  const ps = await import('../src/canvas/pointSnap')
  const geom = ps.snapGeometry([
    { id: 'r', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 200, h: 100, style: st() },
    { id: 'l', type: 'line', x: 0, y: 150, end: { x: 400, y: 0 }, style: st() },
    { id: 'e', type: 'geo', geo: 'ellipse', x: 500, y: 100, w: 100, h: 60, style: st() },
  ] as any)
  const sp = (x: number, y: number, grid: any = null) => ps.snapPoint({ x, y }, geom, 12, grid)
  ok(sp(305, 96)?.kind === 'vertex' && sp(305, 96)!.p.x === 300 && sp(305, 96)!.p.y === 100, 'near a corner: onto the corner')
  ok(sp(395, 155)?.kind === 'vertex' && sp(395, 155)!.p.x === 400, 'near a line\'s end: onto it')
  ok(sp(200, 153)?.kind === 'vertex' && sp(200, 153)!.p.x === 200, 'the middle of a straight line (also the rectangle\'s centre)')
  const x = sp(104, 147)
  ok(x?.kind === 'intersection' && near(x.p.x, 100, 1e-9) && near(x.p.y, 150, 1e-9), `where the line crosses the outline: onto the crossing (${JSON.stringify(x)})`)
  const ed1 = sp(250, 108)
  ok(ed1?.kind === 'edge' && near(ed1.p.y, 100, 1e-9) && near(ed1.p.x, 250, 1e-9), 'near an outline: onto it, straight across')
  ok(sp(550, 95)?.kind === 'vertex' && sp(550, 95)!.p.y === 100, 'an ellipse: its top, bottom and sides are vertices')
  ok(sp(250, 125) === null, 'nothing near and no grid: stays put')
  const g = sp(250, 125, { x: 32, y: 32 })
  ok(g?.kind === 'grid' && g.p.x === 256 && g.p.y === 128, 'with grid snapping: the nearest grid node')
  ok(sp(305, 96, { x: 32, y: 32 })?.kind === 'vertex', 'what\'s drawn wins over the grid')
  ok(sp(250, 125, { x: null, y: 32 })!.p.x === 250 && sp(250, 125, { x: null, y: 32 })!.p.y === 128, 'ruled paper: rows only')

  // In the editor: drawing a line starts and ends on what's there; the marker shows.
  reset(); ed.setViewportSize(800, 600); ed.setCamera({ x: 0, y: 0, z: 1 }); ed.setBackground('plain')
  ed.createShapes([{ id: 'R', type: 'geo', geo: 'rectangle', x: 100, y: 100, w: 200, h: 100, style: st() }] as any)
  ed.setTool('line')
  fire('pointerdown', 71, 'pen', 296, 104); fire('pointermove', 71, 'pen', 400, 300)
  ok(ed.pointSnap === null || ed.pointSnap.kind !== 'grid', '(plain paper: no grid nodes)')
  fire('pointermove', 71, 'pen', 104, 205)
  ok(ed.pointSnap?.kind === 'vertex', 'the marker shows while the end is on something')
  fire('pointerup', 71, 'pen', 104, 205); clock += 1000
  const L = ed.store.getAll().find((q) => q.type === 'line') as any
  ok(L && L.x === 300 && L.y === 100 && L.x + L.end.x === 100 && L.y + L.end.y === 200, `a line drawn corner to corner connects exactly (${L && [L.x, L.y, L.x + L.end.x, L.y + L.end.y]})`)
  ok(ed.pointSnap === null, 'the marker goes when the pen lifts')
  // Dragging a line's end handle onto another corner.
  ed.setTool('select'); ed.select([L.id])
  const ui = ed.getSelectionUi?.() as any
  // Grid paper: a new line's ends land on grid nodes.
  ed.selectNone(); ed.setBackground('grid'); ed.setGridSnap(true); ed.setTool('arrow')
  fire('pointerdown', 72, 'pen', 500, 410); fire('pointermove', 72, 'pen', 620, 470); fire('pointerup', 72, 'pen', 620, 470); clock += 1000
  const A = ed.store.getAll().find((q) => q.type === 'arrow') as any
  ok(A && A.x === 512 && A.y === 416 && A.x + A.end.x === 608 && A.y + A.end.y === 480, `on squared paper an arrow's ends land on grid nodes (${A && [A.x, A.y, A.x + A.end.x, A.y + A.end.y]})`)
  ed.selectNone(); ed.setTool('arrow')
  fire('pointerdown', 73, 'pen', 500, 410, { altKey: true }); fire('pointermove', 73, 'pen', 620, 470, { altKey: true }); fire('pointerup', 73, 'pen', 620, 470, { altKey: true }); clock += 1000
  const A2 = ed.store.getAll().filter((q) => q.type === 'arrow')[1] as any
  ok(A2 && A2.x === 500 && A2.y === 410 && A2.x + A2.end.x === 620, `Alt places it freely (${A2 && [A2.x, A2.y]})`)
  void ui
  const st2 = readFileSync(P + 'canvas/tools/SelectTool.ts', 'utf8')
  ok(/snapPlacedPoint\(q, \{ exclude: \[s\.id\] \}\)/.test(st2) && /bendThrough\(start, end, place\(e\.page\)\)/.test(st2), 'a line\'s ends and its bend handle snap while dragged')
  ok(/snapPlacedPoint\(at, \{ exclude: \[single\.id\], grid: false \}\)/.test(st2) && /const line = st\.initial\.length === 1 && \(st\.initial\[0\]\.type === 'line'/.test(st2), 'a shape\'s corner, and a whole line moved by its ends, snap too')
  ed.setBackground('plain')
}

// ---- Chalk brush ----
{
  const tools = await import('../src/components/rail/tools')
  ok(tools.BRUSH_TOOLS.map((t) => t.id).join() === 'draw,chalk,highlight,fill,laser', 'Chalk sits right after Pen in the brushes menu')
  ok(tools.BRUSH_TOOLS[1].tool === 'draw' && tools.brushEntry('draw', 'chalk')?.id === 'chalk' && tools.brushEntry('draw', 'pen')?.id === 'draw', 'Chalk is the pen tool itself, with the chalk pen')
  const rd = await import('../src/canvas/radial')
  ok(rd.radialItem('brush')!.children!.map((k) => k.id).slice(0, 2).join() === 'draw,chalk', 'and in the radial menu\'s brushes')
  reset(); ed.setViewportSize(800, 600); ed.setCamera({ x: 0, y: 0, z: 1 })
  ed.chooseBrush('chalk')
  ok(ed.toolId === 'draw' && ed.penKind === 'chalk', 'picking Chalk: the pen tool, chalk pen')
  fire('pointerdown', 81, 'pen', 100, 100, { pressure: 0.4 }); fire('pointermove', 81, 'pen', 160, 120, { pressure: 0.7 }); fire('pointermove', 81, 'pen', 220, 110, { pressure: 0.5 }); fire('pointerup', 81, 'pen', 220, 110); clock += 1000
  const c = ed.store.getAll().find((q) => q.type === 'draw') as any
  ok(c && c.chalk === true && c.points.length >= 6, 'its strokes are pen strokes, marked chalk')
  ed.chooseBrush('draw')
  fire('pointerdown', 82, 'pen', 100, 300); fire('pointermove', 82, 'pen', 200, 320); fire('pointerup', 82, 'pen', 200, 320); clock += 1000
  const p2 = ed.store.getAll().filter((q) => q.type === 'draw')[1] as any
  ok(ed.penKind === 'pen' && p2 && !p2.chalk, 'back to Pen: plain strokes again')
  ok(Object.keys(c).filter((k) => !(k in p2) && k !== 'pressures').join() === 'chalk', `nothing else differs from a pen stroke (${Object.keys(c).filter((k) => !(k in p2)).join()})`)
  // The texture: a porous body and a sparse, crumbly edge.
  const ch = await import('../src/canvas/chalk')
  const body = ch.chalkCoverage(false, 64), edge = ch.chalkCoverage(true, 64)
  const mean = (a: Float32Array) => a.reduce((x, y) => x + y, 0) / a.length
  const pores = [...body].filter((v) => v < 0.7).length / body.length
  ok(mean(body) > 0.7 && mean(body) < 0.98 && pores > 0.03 && pores < 0.45, `body: mostly ink with pores (${mean(body).toFixed(2)}, ${(pores * 100).toFixed(0)} % pores)`)
  ok(mean(edge) > 0.03 && mean(edge) < 0.4, `edge: sparse specks (${mean(edge).toFixed(2)})`)
  ok(ch.chalkCoverage(false, 64).every((v, i) => v === body[i]), 'the same grain every time')
  const ex = await import('../src/canvas/export')
  const svg = ex.exportSvg([c])!
  ok(/<filter id="cf-chalk-[^"]+"[^>]*>.*feTurbulence/.test(svg) && /filter="url\(#cf-chalk-/.test(svg), 'exported as SVG with a chalk grain filter')
  ok(!/cf-chalk/.test(ex.exportSvg([p2])!), '(plain pen strokes without)')
  const dr = readFileSync(P + 'canvas/draw.ts', 'utf8')
  ok(/const chalk = s\.type === 'draw' && !!s\.chalk/.test(dr) && /chalkInk\(ctx, color, true\)/.test(dr), 'drawn with its grain on the canvas (PNG export too)')
}

// ---- theme switch: one smooth M3 transition ----
{
  const th = readFileSync(P + 'hooks/useThemeToggle.ts', 'utf8'), app = readFileSync(P + 'App.tsx', 'utf8'), css = readFileSync(P + 'index.css', 'utf8')
  ok(/doc\.startViewTransition\(run\)/.test(th) && /switchTheme\(next, origin\)/.test(th) && /switchTheme\(e\.matches\)/.test(th), 'switching (by hand or by the system) crossfades the whole window as one')
  ok(/for \(const fn of themeSubscribers\) fn\(isDark\)\s*document\.documentElement\.classList\.toggle\('dark', isDark\)/.test(th) && /onThemeChange\(\(dark\) => editor\.setDarkMode\(dark\)\)/.test(app) && !/useEffect\(\(\) => editor\.setDarkMode\(isDark\)/.test(app), 'the canvas engine switches in the same step as the page (not a frame later)')
  ok(/::view-transition-old\(root\),\s*::view-transition-new\(root\) \{\s*animation-duration: 300ms;\s*animation-timing-function: var\(--m3-emphasized\);/.test(css) && /--m3-emphasized: cubic-bezier\(0\.2, 0, 0, 1\);/.test(css), '300 ms, M3 emphasized easing')
  const fb = css.slice(css.indexOf('.cf-theme-anim body,'))
  const props = /transition-property: ([^!]+)!important/.exec(fb)![1]
  ok(/background-color/.test(props) && /fill/.test(props) && /stroke/.test(props) && !/width|height|padding|margin|transform|box-shadow|all/.test(props), `fallback: colours only, no layout or shadows (${props.trim()})`)
  ok(['--cf-canvas-bg', '--cf-grid', '--cf-grid-line', '--cf-grid-major', '--cf-rule'].every((v) => new RegExp(`@property ${v} \\{\\s*syntax: '<color>'`).test(css)), 'the paper\'s colours (background, grid, dots, rules) interpolate too')
  ok(/snapshotCanvases\(\)/.test(th) && /opacity \$\{THEME_MS\}ms \$\{THEME_EASE\}/.test(th), 'and the canvas crossfades from a snapshot')
}

// ---- circular reveal from the theme button ----
{
  const th = readFileSync(P + 'hooks/useThemeToggle.ts', 'utf8'), tb = readFileSync(P + 'components/TopBar.tsx', 'utf8'), css = readFileSync(P + 'index.css', 'utf8')
  ok(/toggle\(\{ x: r\.left \+ r\.width \/ 2, y: r\.top \+ r\.height \/ 2 \}\)/.test(tb), 'the theme button hands over its centre')
  ok(/Math\.hypot\(Math\.max\(x, w - x\), Math\.max\(y, h - y\)\)/.test(th), 'the circle grows to the farthest corner')
  // The same formula: from the top right of a 1280 × 800 window, the bottom-left corner is the farthest.
  const R = (x: number, y: number, w: number, h: number) => Math.hypot(Math.max(x, w - x), Math.max(y, h - y))
  ok(near(R(1240, 30, 1280, 800), Math.hypot(1240, 770), 1e-9) && near(R(640, 400, 1280, 800), Math.hypot(640, 400), 1e-9), 'reaching every corner from anywhere')
  ok(/clipPath: \[`circle\(0px at \$\{at\}\)`, `circle\(\$\{r\}px at \$\{at\}\)`\]/.test(th) && /duration: REVEAL_MS, easing: THEME_EASE, pseudoElement: '::view-transition-new\(root\)'/.test(th) && /REVEAL_MS = 480/.test(th) && /THEME_EASE = EMPHASIZED/.test(th) && /EMPHASIZED = 'cubic-bezier\(0\.2, 0, 0, 1\)'/.test(readFileSync(P + 'lib/motion.ts', 'utf8')), 'the new look is uncovered by a circle: 480 ms, M3 emphasized')
  ok(/:root\.cf-theme-reveal::view-transition-old\(root\),\s*:root\.cf-theme-reveal::view-transition-new\(root\) \{\s*animation: none;\s*mix-blend-mode: normal;/.test(css), 'the old look stays still underneath, no blending')
  ok(/:root\.cf-theme-switching \*,[^{]*\{\s*transition: none !important;/.test(css) && /root\.classList\.add\('cf-theme-switching'\)\s*if \(origin\)/.test(th), 'no element\'s own transitions while it runs (a sharp edge, nothing fading twice)')
  ok(/flushSync\(\(\) => apply\(\)\)/.test(th) && /this\.renderer\?\.renderNow\(\)/.test(readFileSync(P + 'canvas/editor.ts', 'utf8')), 'the page commits and the canvas draws inside the update, so the new snapshot has it all')
  ok(/typeof doc\.startViewTransition === 'function' && !reducedMotion\(\)/.test(th) && /root\.classList\.add\('cf-theme-anim'\)/.test(th), 'reduced motion or no View Transitions: the 300 ms colour transition')
}

// ---- fonts: manager, handwriting font creator ----
{
  const gs = await import('../src/lib/glyphSet')
  const cyrU = gs.GLYPH_GROUPS[0].chars, cyrL = gs.GLYPH_GROUPS[1].chars
  ok(cyrU.length === 33 && cyrU[6] === 'Ё' && cyrL.length === 33 && cyrL[6] === 'ё' && cyrU.at(-1) === 'Я', 'Cyrillic А–Я and а–я with Ё / ё in their places')
  ok(gs.GLYPH_GROUPS.map((g) => g.chars.length).join() === '33,33,26,26,10,21' && gs.GLYPH_CHARS.includes('«') && gs.GLYPH_CHARS.includes('—') && gs.GLYPH_CHARS.includes('@'), `then Latin, digits, punctuation (${gs.GLYPH_CHARS.length} characters)`)
  const M = gs.METRICS
  ok(M.padTop > M.ascender && M.ascender > M.capHeight && M.capHeight > M.xHeight && M.xHeight > M.baseline && M.baseline > M.descender && M.descender > M.padBottom, 'the pad shows every guide line, in order')

  const fb = await import('../src/lib/fontBuild')
  const ring = { points: [] as number[], widths: [] as number[] }
  for (let i = 0; i <= 48; i++) { const a = (i / 48) * Math.PI * 2; ring.points.push(250 + Math.cos(a) * 200, 240 + Math.sin(a) * 240); ring.widths.push(60) }
  const o = fb.strokesToContours([ring])
  ok(o.length === 2, `an «о» drawn as a ring: an outline and its hole (${o.length} contours)`)
  const area = (r: number[][]) => r.reduce((a, p, i) => a + p[0] * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * p[1], 0) / 2
  ok(Math.sign(area(o[0])) !== Math.sign(area(o[1])), 'outline and hole go opposite ways round (they fill right)')
  const L = fb.strokesToContours([{ points: [100, 0, 300, 700], widths: [50, 50] }, { points: [300, 700, 500, 0], widths: [50, 90] }])
  ok(L.length === 1, 'strokes that touch merge into one outline')
  const m = fb.glyphMetrics(L)
  let lo = Infinity, hi = -Infinity
  for (const r of L) for (const [x] of r) { lo = Math.min(lo, x); hi = Math.max(hi, x) }
  ok(near(m.shift, M.sideBearing - lo, 1e-9) && near(m.advance, Math.round(hi - lo + 2 * M.sideBearing), 1e-9), 'advance width = ink width + a side bearing each side')
  const buf = fb.buildFont('Моя рука', [{ char: 'о', contours: o }, { char: 'Л', contours: L }, { char: 'x', contours: [] }])
  const ot = await import('opentype.js')
  const font = ot.parse(buf)
  ok(font.names.fontFamily.en === 'Моя рука' && font.unitsPerEm === 1000 && font.ascender === M.ascender && font.descender === M.descender, 'compiled into a real font: its name and metrics')
  const go = font.charToGlyph('о'), gl = font.charToGlyph('Л'), sp = font.charToGlyph(' ')
  ok(go.unicode === 0x43e && go.path.commands.length > 10 && gl.advanceWidth === m.advance && sp.advanceWidth === M.spaceWidth, 'its glyphs: the drawn outlines, widths, and a space')
  const bb = gl.getBoundingBox()
  ok(Math.abs(bb.x1 - M.sideBearing) <= 1 && bb.y1 < 0 && bb.y2 > M.capHeight, `placed as drawn on the baseline, one side bearing in (${bb.x1}, ${bb.y1}…${bb.y2})`)
  ok(font.charToGlyph('x').index === 0, 'characters not drawn are left out (the system font shows them)')

  const src = (f: string) => readFileSync(P + f, 'utf8')
  const lib = src('lib/fonts.ts'), idbSrc = src('lib/idb.ts'), pal = src('canvas/palette.ts')
  ok(/fonts: 'fonts'/.test(idbSrc) && /DB_VERSION = 3/.test(idbSrc) && /new FontFace\(cssName\(r\.id\), r\.data\)/.test(lib) && /document\.fonts\.add\(face\)/.test(lib), 'added fonts are kept in IndexedDB and installed with FontFace')
  ok(/export function registerExtraFont/.test(pal) && /extraFonts\.get\(id\)\?\.family/.test(pal) && /useFontEntries\(\)\s*\.filter\(\(f\) => f\.enabled \|\| f\.id === value\)/.test(src('components/TextSection.tsx')), 'and appear in the text and sticker font pickers (hidden ones don\'t)')
  ok(/FONT_FILE_ACCEPT = '\.ttf,\.otf,\.woff,\.woff2/.test(lib) && /editor\.setFont\(id\)/.test(src('components/fonts/HandwritingWizard.tsx')), 'imports .ttf / .otf / .woff / .woff2; a saved handwriting font becomes the font for new text')
  const wz = src('components/fonts/HandwritingWizard.tsx')
  ok(['Ascender', 'Cap height', 'x-height', 'Baseline', 'Descender'].every((g) => wz.includes(`'${g}'`)) && /g\.globalAlpha = 0\.1/.test(wz) && /Undo/.test(wz) && /Clear/.test(wz) && /label="Ink thickness"/.test(wz), 'the pad: guide lines, a faint example letter, undo, clear, ink thickness')
  ok(/<IconButton label="Fonts: manage, import, draw your own" onClick=\{openFontManager\}>/.test(src('components/TopBar.tsx')) && /<FontManager \/>/.test(src('App.tsx')), 'the top bar\'s Aa button opens the Font manager')
}

// ---- font creator pad: input like the main canvas ----
{
  const pg = await import('../src/lib/padGestures')
  const got: string[] = []
  const g = new pg.PadTapGestures((t) => got.push(t))
  const tap2 = (t: number, gap = 60, hold = 120, drift = 0) => {
    g.down(1, 100, 100, 10, t); g.down(2, 100 + gap, 100, 10, t + 20)
    if (drift) g.move(1, 100 + drift, 100, 10)
    g.up(1, t + hold); g.up(2, t + hold + 10)
  }
  const tap1 = (t: number, x = 300, y = 300, hold = 80, drift = 0) => {
    g.down(5, x, y, 10, t)
    if (drift) g.move(5, x + drift, y, 10)
    g.up(5, t + hold)
  }
  tap2(10000)
  ok(got.join() === 'undo', 'a quick two-finger tap: Undo, at once')
  got.length = 0
  tap2(11000); tap2(11200)
  ok(got.join() === 'undo,undo', 'two of them: two Undos (no longer Redo)')
  got.length = 0
  tap1(20000)
  ok(!got.length, 'one finger, one tap: nothing')
  tap1(20200, 306, 304)
  ok(got.join() === 'redo', 'one finger, double tap (close together, quick): Redo')
  got.length = 0
  tap1(21000); tap1(21500)
  ok(!got.length, 'too slow between taps (over 300 ms): nothing')
  tap1(22000); tap1(22150, 330, 300)
  ok(!got.length, 'too far apart (15 px or more): nothing')
  tap1(23000, 300, 300, 300); tap1(23400)
  ok(!got.length, 'a tap held longer than 250 ms isn\'t one')
  tap1(24000, 300, 300, 80, 20); tap1(24150)
  ok(!got.length, 'a finger that slid more than 12 px isn\'t a tap')
  tap1(25000); g.pen(true); g.pen(false); tap1(25150)
  ok(!got.length, 'the stylus between the taps (or just before): no Redo')
  g.down(1, 100, 100, 10, 30000); g.down(2, 160, 100, 10, 30010); g.down(3, 220, 100, 10, 30020); g.up(1, 30150); g.up(2, 30155); g.up(3, 30160)
  ok(got.join() === 'redo', 'a three-finger tap: Redo')
  got.length = 0
  tap2(40000, 60, 120, 20); ok(!got.length, 'fingers that drift past 12 px: not a tap')
  tap2(50000, 60, 300); ok(!got.length, 'held longer than 250 ms: not a tap')
  tap2(60000, 170); ok(!got.length, 'wider apart than 150 px: not a tap')
  g.pen(true); tap2(70000); ok(!got.length, 'while the pen is on the pad: the writing hand, not a tap')
  g.pen(false); tap2(70300); ok(got.join() === 'undo', 'the instant it lifts: Undo works (no cooldown)')
  got.length = 0
  ok(pg.DOUBLE_TAP_MS === 300 && pg.DOUBLE_TAP_DIST === 15, 'double tap: 300 ms, under 15 px')
  const inp = readFileSync(P + 'canvas/input.ts', 'utf8')
  ok(/export const TWO_FINGER_GAP/.test(inp) && /export const TAP_SLOP/.test(inp) && /export const TWO_FINGER_TAP_MS/.test(inp), 'the same thresholds as the main canvas (shared)')

  const wz = readFileSync(P + 'components/InkPad.tsx', 'utf8') + readFileSync(P + 'components/fonts/HandwritingWizard.tsx', 'utf8')
  ok(/if \(e\.pointerType === 'touch'\) \{\s*\/\/ Fingers never draw/.test(wz), 'fingers never draw on the pad (the stylus does)')
  ok(/const r = canvas\.current!\.getBoundingClientRect\(\)\s*const fy = \(\(e\.clientY - r\.top\) \/ \(r\.height \|\| 1\)\) \* height\s*return \{ x: \(\(e\.clientX - r\.left\) \/ \(r\.width \|\| 1\)\) \* width/.test(wz), 'positions go through the canvas\'s box as it is right now (any entrance scale)')
  ok(/el\.clientWidth/.test(wz) && /addEventListener\('animationend', measure\)/.test(wz) && /requestAnimationFrame\(measure\)/.test(wz) && !/setSize\(\{ w: r\.width/.test(wz), 'the bitmap follows the layout size, re-checked after mount and the animation (not the scaled box)')
  ok(/redo: \{ \.\.\.h\.redo, \[char\]: \[\] \}/.test(wz) && /label="Redo"/.test(wz), 'per-letter redo, cleared by a new stroke')
}

// ---- font creator: tracing never fails, and covers exactly the ink ----
{
  const fb = await import('../src/lib/fontBuild')
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const line = (x0: number, y0: number, x1: number, y1: number, n: number, w: number) => {
    const points: number[] = [], widths: number[] = []
    for (let i = 0; i <= n; i++) { const t = i / n; points.push(+(x0 + (x1 - x0) * t + (rnd() - 0.5) * 6).toFixed(1), +(y0 + (y1 - y0) * t + (rnd() - 0.5) * 6).toFixed(1)); widths.push(Math.round(w * (0.6 + rnd() * 0.8))) }
    return { points, widths }
  }
  const winding = (rings: number[][][], x: number, y: number) => {
    let w = 0
    for (const r of rings) for (let i = 0; i < r.length; i++) {
      const [ax, ay] = r[i], [bx, by] = r[(i + 1) % r.length]
      if (ay <= y) { if (by > y && (bx - ax) * (y - ay) - (x - ax) * (by - ay) > 0) w++ }
      else if (by <= y && (bx - ax) * (y - ay) - (x - ax) * (by - ay) < 0) w--
    }
    return w
  }
  // Is (x, y) under the ink: within half the width of a stroke's centre line (widths interpolated)?
  const inked = (strokes: { points: number[]; widths: number[] }[], x: number, y: number) =>
    strokes.some((s) => {
      for (let i = 0; i + 3 < s.points.length; i += 2) {
        const ax = s.points[i], ay = s.points[i + 1], bx = s.points[i + 2], by = s.points[i + 3]
        const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L))
        const r = (s.widths[i / 2] + (s.widths[i / 2 + 1] - s.widths[i / 2]) * t) / 2
        if (Math.hypot(x - ax - dx * t, y - ay - dy * t) < r - 4) return true
      }
      return false
    })
  let threw = 0, wrongFill = 0, holesOut = 0, checked = 0
  for (let k = 0; k < 4; k++) {
    const w = 40 + rnd() * 80
    const hash = [line(200, 650, 150, 0, 40, w), line(450, 650, 400, 0, 40, w), line(50, 450, 600, 460, 40, w), line(40, 200, 590, 210, 40, w)]
    const zh = [line(300, 700, 300, 0, 30, w), line(50, 700, 300, 350, 25, w), line(300, 350, 550, 700, 25, w), line(50, 0, 300, 350, 25, w), line(300, 350, 550, 0, 25, w)]
    for (const g of [hash, zh]) {
      let c: number[][][] = []
      try { c = fb.strokesToContours(g) } catch { threw++; continue }
      for (let x = 0; x <= 650; x += 23) for (let y = -40; y <= 760; y += 23) {
        checked++
        const wn = winding(c, x, y)
        if (wn < 0 || wn > 1) wrongFill++
        if (inked(g, x, y) && wn === 0) holesOut++
      }
    }
  }
  ok(threw === 0, 'crossing multi-stroke glyphs (#, Ж) always trace (no "Unable to complete output ring")')
  ok(holesOut === 0 && wrongFill === 0, `the outline covers all the ink, filled once (nonzero 0 or 1 everywhere: ${checked} points, ${holesOut} gaps, ${wrongFill} bad)`)
  // The fallback when merging can't be done: the pieces as they are, all one way round.
  const sq = (x: number, y: number, s2: number): any => [[[x, y], [x + s2, y], [x + s2, y + s2], [x, y + s2], [x, y]]]
  const kept = fb.mergeOutlines([sq(0, 0, 100), sq(50, 50, 100)])
  ok(kept.length === 1 && winding(kept, 75, 75) === 1 && winding(kept, 140, 140) === 1 && winding(kept, 140, 10) === 0, 'overlapping pieces merge into one outline')
  ok(fb.mergeOutlines([[[[0, 0], [NaN, 5], [10, 10], [0, 0]]] as any]).length === 0 && fb.mergeOutlines([]).length === 0, 'broken input gives no outline instead of an error')
  const skipped: string[] = []
  const buf = fb.buildFont('X', [{ char: 'a', contours: [[[0, 0], [NaN, 1], [5, 5]]] as any }, { char: 'b', contours: kept }], skipped)
  const ot = await import('opentype.js')
  ok(skipped.join() === 'a' && ot.parse(buf).charToGlyph('b').index > 0, 'a glyph that still can\'t be made is left out (and named); the font is made anyway')
}

// ---- personal handwriting profile ----
{
  const hp = await import('../src/lib/handwritingProfile')
  ok(hp.PHRASES.length >= 12 && hp.PHRASES.length <= 15 && hp.PHRASES.some((p) => p.text.startsWith('Съешь же ещё')) && hp.PHRASES.some((p) => p.text.startsWith('Любя, съешь щипцы')) && hp.PHRASES.some((p) => /lazy dog 0123456789/.test(p.text)), `curated phrases: Cyrillic and Latin pangrams, digits (${hp.PHRASES.length})`)
  // Synthetic writing: uprights leaning 15° right (tops to the right; y down).
  const lean = (15 * Math.PI) / 180
  const upright = (x: number, h = 60) => ({ id: `u${x}`, type: 'draw', x: 0, y: 0, points: [x, 200, x + Math.tan(lean) * h, 200 - h], style: st() }) as any
  const ink = Array.from({ length: 12 }, (_, i) => upright(40 + i * 30))
  const sl = hp.measureSlant(ink)
  ok(near(sl, lean, 0.01), `slant measured from the uprights (${((sl * 180) / Math.PI).toFixed(1)}°)`)
  const straight = hp.deslanted(ink, sl)
  ok(Math.abs(hp.measureSlant(straight)) < 0.01, 'straightened: upright')
  const back = [...ink].reverse().map((s: any) => ({ ...s, points: [s.points[2], s.points[3], s.points[0], s.points[1]] }))
  ok(near(hp.measureSlant(back), lean, 0.01), 'whichever way the strokes were drawn (up or down)')
  const m = hp.measureInk(ink, 12)
  ok(m.xHeight > 0 && m.strokesPerLetter === 1 && m.strokeGap >= 0, 'and the rest of the geometry (x-height, spacing, joining)')

  // Misreadings: what was read vs what was written.
  ok(JSON.stringify(hp.confusionsIn('малина', 'мамна')) === JSON.stringify([{ read: 'м', meant: 'ли' }]), 'connected «ли» read as «м»: one pair')
  ok(JSON.stringify(hp.confusionsIn('rumour', 'rnmour')) === JSON.stringify([{ read: 'n', meant: 'u' }]), '«u» read as «n»')
  ok(hp.confusionsIn('один два', 'один  два').length === 0 && hp.errorRate('один два', 'один  два') === 0, 'spacing differences aren\'t misreadings')
  ok(near(hp.errorRate('малина', 'мамна'), 2 / 6, 1e-9) && hp.errorRate('abc', 'abc') === 0, 'error rate: wrong characters ÷ length')
  const table = hp.addConfusions(hp.addConfusions([], [{ read: 'м', meant: 'ли' }]), [{ read: 'м', meant: 'ли' }, { read: 'n', meant: 'u' }])
  ok(table[0].read === 'м' && table[0].count === 2 && table[1].count === 1, 'counted, most frequent first')

  // Choosing among the recogniser's own readings.
  const prof = { confusions: table, lexicon: [] as string[] }
  ok(hp.rerank(['мамна', 'малина', 'манна'], prof) === 'малина', 'a candidate that differs exactly by a known misreading wins')
  ok(hp.rerank(['мамна', 'малина'], null) === 'мамна' && hp.rerank(['мамна', 'малина'], { confusions: [], lexicon: [] }) === 'мамна', 'no profile: the recogniser\'s first choice')
  ok(hp.rerank(['кот', 'код'], prof) === 'кот', 'an unrelated difference: the first choice stays')
  ok(hp.rerank(['the quick brawn', 'the quick brown'], { confusions: [], lexicon: ['quick', 'brown'] }) === 'the quick brown', 'your words help too')
  ok(['мамна', 'малина', 'манна'].includes(hp.rerank(['мамна', 'малина', 'манна'], prof)), 'only ever one of its own readings')

  // Analysis without a recogniser (here): geometry only, kept honest.
  const cd = await import('../src/components/handwriting/CalibrationDialog')
  const sample = { phraseId: 'ru-5', text: 'Милый лимон', lang: 'ru' as const, strokes: ink.map((s: any) => ({ points: s.points, widths: [6, 6] })), written: 1 }
  const out = await cd.analyse({ ...hp.emptyProfile(), samples: { 'ru-5': sample } }, st() as any, () => {})
  ok(!!out.metrics && near(out.metrics.slant, lean, 0.01) && out.accuracy === null && out.lexicon.includes('лимон'), 'saving measures your writing; recognition testing only where it runs')

  const hw = readFileSync(P + 'lib/handwriting.ts', 'utf8')
  ok(/personal\?\.deslant && personal\.metrics \? deslanted\(/.test(hw) && /rerank\(r\.candidates\?\.length \? r\.candidates : \[r\.text\], profile\)/.test(hw), 'converting handwriting uses the profile: straightens the slant (if it helped), picks among the candidates')
  const an = readFileSync(P + 'components/handwriting/CalibrationDialog.tsx', 'utf8')
  ok(/const deslant = errSlant < errRaw - 0\.01/.test(an), 'straightening is kept only if it read your phrases better')
  ok(/fonts: 'fonts', handwriting: 'handwriting'/.test(readFileSync(P + 'lib/idb.ts', 'utf8')) && /<IconButton label="Train handwriting recognition" onClick=\{openCalibration\}>/.test(readFileSync(P + 'components/TopBar.tsx', 'utf8')), 'kept in IndexedDB; the button sits beside Fonts')
}

// ---- hardware stylus shortcuts (tap / squeeze) ----
{
  const sy = await import('../src/canvas/stylus')
  const pd = (extra: any) => ({ type: 'pointerdown', pointerType: 'pen', button: 0, buttons: 1, ...extra })
  ok(sy.pointerSignal(pd({ button: 2, buttons: 2 }))?.id === 'pointer:button2' && sy.pointerSignal(pd({ button: 5, buttons: 32, pressure: 0 }))?.id === 'pointer:button5', 'barrel (2) and eraser (5) buttons read from a press')
  ok(sy.pointerSignal({ type: 'pointermove', pointerType: 'pen', button: -1, buttons: 2 }, 0)?.id === 'pointer:button2' && sy.pointerSignal({ type: 'pointermove', pointerType: 'pen', button: -1, buttons: 2 }, 2) === null, 'a hovering button counts once, as it goes down')
  ok(sy.pointerSignal({ type: 'pointermove', pointerType: 'pen', button: 2, buttons: 0 }, 2) === null, 'letting go of the button is not a press')
  ok(sy.pointerSignal({ type: 'pointermove', pointerType: 'pen', button: -1, buttons: 32 }, 0)?.id === 'pointer:buttons32', 'the eraser button clicked hovering (buttons & 32)')
  ok(sy.pointerSignal(pd({ button: 5, buttons: 33 })) === null && sy.pointerSignal(pd({ pointerType: 'eraser' })) === null, 'the eraser end touching is no signal (it erases)')
  ok(sy.pointerSignal({ type: 'pointermove', pointerType: 'pen', button: -1, buttons: 8 }, 0)?.id === 'pointer:buttons8' && sy.pointerSignal(pd({ pressure: 0 }))?.id === 'pointer:zero-pressure' && sy.gestureOf('pointer:zero-pressure') === null, 'other pen buttons and pressureless presses are reported, unbound')
  ok(sy.pointerSignal(pd({})) === null && sy.pointerSignal(pd({ pointerType: 'mouse', button: 2 })) === null, 'a plain pen press or a right click is no stylus signal')
  ok(sy.keySignal({ key: 'StylusButtonSecondary', code: '', repeat: false })?.id === 'webkey:StylusButtonSecondary' && sy.keySignal({ key: 'a', code: 'KeyA', repeat: false }) === null, 'stylus keys from the page')
  ok(sy.nativeSignal({ action: 'squeeze', rawCode: 211, source: 'key' })?.label.includes('STYLUS_BUTTON_PRIMARY') && sy.nativeSignal({ action: 'tap', rawCode: 64, source: 'motion' })?.id === 'motion:64', 'signals from the Android shell')
  ok(sy.gestureOf('key:212') === 'tap' && sy.gestureOf('key:214') === 'tap' && sy.gestureOf('key:211') === 'squeeze' && sy.gestureOf('motion:32') === 'squeeze' && sy.gestureOf('key:213') === null, 'defaults: secondary and tail = tap, primary = squeeze, others unbound')
  ok(sy.nativeSignal({ type: 'key', source: 'key', code: 0, scanCode: 0x2f5 })?.id === 'scan:757' && sy.nativeSignal({ type: 'squeeze', source: 'touch', code: 32, device: 'sec_e-pen' })?.id === 'motion:32' && sy.nativeSignal({ type: 'tap', keyCode: 212 } as any)?.id === 'key:212', 'unnamed keys by scan code; a button while touching; the gesture event\'s detail')
  ok(sy.getStylusSettings().tap === 'eraser' && sy.getStylusSettings().squeeze === 'palette', 'default actions: tap toggles the eraser, squeeze opens the palette')

  // Through the canvas: tap toggles the eraser and back, without a dot.
  reset(); clock += 1000
  winListeners['native-stylus-action'].forEach((fn) => fn({ detail: { action: 'tap', rawCode: 212, source: 'key' } }))
  ok(ed.toolId === 'eraser', 'stylus tap: eraser')
  winListeners['native-stylus-action'].forEach((fn) => fn({ detail: { action: 'tap', rawCode: 64, source: 'motion' } }))
  ok(ed.toolId === 'eraser', 'the same press reported twice (shell + WebView) counts once')
  clock += 400
  fire('pointermove', 31, 'pen', 300, 300, { buttons: 0 }); fire('pointermove', 31, 'pen', 300, 300, { button: 5, buttons: 32 }); fire('pointermove', 31, 'pen', 300, 300, { buttons: 0 })
  ok(ed.toolId === 'draw' && shapes().length === 0, 'the eraser button clicked hovering: back to the pen, no stray dot')
  clock += 400
  fire('pointerdown', 35, 'pen', 100, 100); fire('pointermove', 35, 'pen', 300, 100); fire('pointerup', 35, 'pen', 300, 100); clock += 1000
  ok(shapes().length === 1, '(a line to erase)')
  fire('pointerdown', 36, 'pen', 200, 60, { button: 5, buttons: 32 }); for (let y = 70; y <= 140; y += 10) fire('pointermove', 36, 'pen', 200, y, { buttons: 32 })
  ok(ed.toolId === 'eraser', 'the eraser end touching: erasing for this stroke')
  fire('pointerup', 36, 'pen', 200, 140); clock += 1000
  ok(ed.toolId === 'draw' && shapes().length === 0, '…it erased, and the pen is back as it lifts')
  clock += 400
  clock += 400
  ed.setTool('highlight'); winListeners['native-stylus-action'].forEach((fn) => fn({ detail: { action: 'tap', rawCode: 212, source: 'key' } })); clock += 400
  winListeners['native-stylus-action'].forEach((fn) => fn({ detail: { action: 'tap', rawCode: 212, source: 'key' } }))
  ok(ed.toolId === 'highlight', 'the eraser toggles back to the brush that was in use')
  clock += 400

  // Squeeze: the palette beside the pen (hovering), else mid-screen; a second squeeze closes it.
  fire('pointermove', 32, 'pen', 500, 200, { buttons: 0 }); fire('pointermove', 32, 'pen', 500, 200, { button: 2, buttons: 2 })
  ok(ed.quickPalette?.anchored === true && ed.quickPalette.at.x === 500 && ed.quickPalette.at.y === 200, 'squeeze while hovering: the palette opens at the pen')
  fire('pointermove', 32, 'pen', 500, 200, { buttons: 0 }); clock += 400
  winListeners['native-stylus-action'].forEach((fn) => fn({ detail: { action: 'squeeze', rawCode: 211, source: 'key' } }))
  ok(ed.quickPalette === null, 'squeezing again closes it')
  clock += 3000
  winListeners['native-stylus-action'].forEach((fn) => fn({ detail: { action: 'squeeze', rawCode: 211, source: 'key' } }))
  ok(ed.quickPalette?.anchored === false && ed.quickPalette.at.x === 400 && ed.quickPalette.at.y === 300, 'pen out of range: mid-screen')
  ed.closeQuickPalette(); clock += 400
  fire('pointerdown', 33, 'pen', 200, 200, { button: 2, buttons: 3 }); fire('pointermove', 33, 'pen', 260, 260, { buttons: 3 }); fire('pointerup', 33, 'pen', 260, 260)
  ok(ed.quickPalette !== null && shapes().length === 0 && ed.camera.x === 0, 'squeezed while touching: the palette, no stroke, no pan')
  ed.closeQuickPalette(); clock += 400

  // Rebinding a vendor code; other actions.
  sy.setStylusSettings({ tap: 'undo', squeeze: 'color' }); sy.bindSignals(['key:213'], 'tap')
  ed.setStyle({ color: 'blue' }); ed.setStyle({ color: 'red' })
  fire('pointerdown', 34, 'pen', 100, 100); fire('pointermove', 34, 'pen', 150, 120); fire('pointerup', 34, 'pen', 150, 120); clock += 1000
  const n = shapes().length
  winListeners['native-stylus-action'].forEach((fn) => fn({ detail: { action: 'tertiary', rawCode: 213, source: 'key' } })); clock += 400
  ok(n === 1 && shapes().length === 0, 'a vendor code bound to tap runs its action (Undo)')
  winListeners['native-stylus-action'].forEach((fn) => fn({ detail: { action: 'squeeze', rawCode: 211, source: 'key' } })); clock += 400
  ok(ed.style.color === 'blue', 'color switcher: back to the previous colour')
  winListeners['native-stylus-action'].forEach((fn) => fn({ detail: { action: 'squeeze', rawCode: 211, source: 'key' } })); clock += 400
  ok(ed.style.color === 'red', '…and forth')

  // The detector shows signals and runs nothing.
  sy.setStylusDetecting(true)
  winListeners['native-stylus-action'].forEach((fn) => fn({ detail: { action: 'key', rawCode: 600, source: 'key' } }))
  winListeners['native-stylus-action'].forEach((fn) => fn({ detail: { action: 'button', rawCode: 128, source: 'motion' } }))
  const det = sy.getStylusDetection()
  ok(det?.signals.map((x) => x.id).join() === 'key:600,motion:128' && ed.style.color === 'red' && shapes().length === 0, 'detecting: one press shows every raw code it came as; nothing runs')
  sy.bindSignals(det!.signals.map((x) => x.id), 'squeeze'); sy.setStylusDetecting(false); clock += 400
  winListeners['native-stylus-action'].forEach((fn) => fn({ detail: { action: 'key', rawCode: 600, source: 'key' } }))
  ok(ed.style.color === 'blue', 'the detected code now runs the squeeze action')
  sy.bindSignals(['key:213', 'key:600', 'motion:128'], null); sy.setStylusSettings({ tap: 'eraser', squeeze: 'palette' })
  ok(sy.gestureOf('key:600') === null && Object.keys(sy.getStylusSettings().bindings).length === 0, 'bindings reset to the defaults')
  clock += 1000; reset()

  // The universal bridge event; the S Pen's one button clicked while drawing (shell first, then the WebView).
  winListeners['universal-stylus-signal'].forEach((fn) => fn({ detail: { type: 'tap', source: 'key', code: 214, scanCode: 0, event: 'KeyEvent.ACTION_DOWN', device: 'pen' } }))
  ok(ed.toolId === 'eraser', 'universal-stylus-signal: the tail button toggles the eraser')
  clock += 400; ed.toggleEraser(); clock += 400
  winListeners['universal-stylus-signal'].forEach((fn) => fn({ detail: { type: 'squeeze', source: 'touch', code: 32, event: 'ACTION_DOWN', device: 'sec_e-pen' } }))
  fire('pointerdown', 37, 'pen', 420, 260, { button: 2, buttons: 3 }); fire('pointermove', 37, 'pen', 470, 290, { buttons: 3 }); fire('pointerup', 37, 'pen', 470, 290)
  ok(ed.quickPalette !== null && shapes().length === 0, 'S Pen button pressed as it touches: the palette once, no stroke')
  ed.closeQuickPalette(); clock += 1000
  const log = sy.getStylusLog()
  ok(log[0].outcome === 'same-press' && log[1].outcome === 'ran' && log[1].signal.source === 'native-touch', 'the log: what ran, and the same press again from the WebView')

  // Which pen this is.
  const none = new Set<string>()
  ok(sy.detectProfile({ manufacturer: 'samsung', model: 'SM-S938B', styluses: [{ name: 'sec_e-pen', bluetooth: false }] }, none, false).profile === 'emr', 'Galaxy S25 Ultra (sec_e-pen, no Bluetooth): Wacom EMR S Pen')
  ok(sy.detectProfile({ manufacturer: 'vivo', model: 'PA2473', styluses: [{ name: 'vivo-pencil', bluetooth: true }] }, none, false).profile === 'active', 'Vivo Pencil (Bluetooth): active pencil')
  ok(sy.detectProfile({ manufacturer: 'Xiaomi', model: 'Pad 6', styluses: [{ name: 'xiaomi-touch' }] }, none, false).profile === 'active', 'a Xiaomi pad with a stylus: active pencil')
  ok(sy.detectProfile({ manufacturer: 'samsung', model: 'SM-S938B', styluses: [{ name: 'sec_e-pen' }] }, new Set(['key:212']), true).profile === 'active', 'a second button seen: active, whatever the maker')
  ok(sy.detectProfile({ manufacturer: 'Google', model: 'Pixel', styluses: [] }, none, false).label === 'No stylus yet' && sy.detectProfile(null, none, true, '').profile === 'standard', 'nothing found: plain stylus / none')
  sy.setStylusSettings({ profile: 'emr' }); ok(sy.activeProfile() === 'emr', 'the pen type can be chosen'); sy.setStylusSettings({ profile: 'auto' })

  // Fallback: the pen tip tapped twice = Stylus tap, the first dot taken back.
  sy.setStylusSettings({ tipDoubleTap: true }); reset(); clock += 1000
  fire('pointerdown', 38, 'pen', 300, 300); clock += 60; fire('pointerup', 38, 'pen', 300, 300); clock += 120
  const dots = shapes().length
  fire('pointerdown', 39, 'pen', 304, 302); clock += 60; fire('pointerup', 39, 'pen', 304, 302)
  ok(dots === 1 && shapes().length === 0 && ed.toolId === 'eraser', 'pen-tip double tap (when on): eraser, no dots')
  clock += 1000; ed.toggleEraser(); clock += 1000
  fire('pointerdown', 40, 'pen', 300, 300); clock += 60; fire('pointerup', 40, 'pen', 300, 300); clock += 500
  fire('pointerdown', 41, 'pen', 300, 300); clock += 60; fire('pointerup', 41, 'pen', 300, 300)
  ok(shapes().length === 2 && ed.toolId === 'draw', 'two slow taps are two dots')
  sy.setStylusSettings({ tipDoubleTap: false }); reset(); clock += 1000

  const ma = readFileSync('android/app/src/main/java/app/conceptflow/MainActivity.java', 'utf8')
  ok(/public boolean dispatchTouchEvent\(MotionEvent ev\)/.test(ma) && /raw-hardware-signal/.test(ma) && /native-stylus-gesture/.test(ma) && /stylus-device-info/.test(ma) && /ev\.getScanCode\(\)/.test(ma), 'the shell: keys, touch and hover buttons, the device, all to raw-hardware-signal')
  ok(/webView\.setOnKeyListener/.test(ma) && /webView\.setOnGenericMotionListener/.test(ma) && /public boolean onKeyDown/.test(ma) && /if \(ev == null \|\| ev == lastKey\) return/.test(ma), 'keys from the Activity, the WebView and the fallbacks, each sent once')
  const sb = readFileSync('android/app/src/main/java/app/conceptflow/StylusBridgePlugin.java', 'utf8')
  ok(/Intent\.ACTION_MEDIA_BUTTON/.test(sb) && /registerInputDeviceListener/.test(sb) && /RECEIVER_EXPORTED/.test(sb) && /setBroadcastActions/.test(sb), 'broadcasts (standard + the user\'s own) and input devices')

  // Raw signals: every key, by key code or scan code; down acts, its up doesn't; an up alone does.
  const rk = (x: any) => sy.readNative({ source: 'key', ...x }, clock)
  ok(rk({ keyCode: 134, scanCode: 190, action: 'down', deviceName: 'vivo Pencil', event: 'KEYCODE_F4' })?.signal.fields?.map((f) => f.join(': ')).join(' | ') === 'KeyCode: 134 F4 | ScanCode: 190 | Device: vivo Pencil', 'the monitor shows KeyCode | ScanCode | Device')
  ok(rk({ keyCode: 134, scanCode: 190, action: 'up' }) === null && rk({ keyCode: 135, scanCode: 191, action: 'up' })?.act === true && rk({ keyCode: 0, scanCode: 600, action: 'down' })?.signal.id === 'scan:600', 'a down acts and its up is quiet; a key that only reports up acts; unnamed keys by scan code')
  ok(sy.readNative({ source: 'broadcast', intentAction: 'com.vendor.pen.SQUEEZE', extras: 'x=1' })?.signal.id === 'broadcast:com.vendor.pen.SQUEEZE' && sy.readNative({ source: 'device', action: 'added', code: 7, deviceName: 'vivo Pencil' })?.act === false, 'broadcasts act once bound; a device connecting is only shown')
  ok(sy.domKeySignal({ key: 'F4', code: 'F4', keyCode: 115, repeat: false })?.id === 'webkey:F4' && sy.domKeySignal({ key: 'Shift', code: 'ShiftLeft', keyCode: 16, repeat: false }) === null, 'DOM keys (a HID pen typing F-keys), not modifiers')
  ok(/public boolean dispatchKeyEvent\(KeyEvent ev\)/.test(ma) && /code >= KEY_STYLUS_PRIMARY && code <= KEY_STYLUS_TAIL/.test(ma) && /BUTTON_STYLUS_PRIMARY/.test(ma), 'the Android shell takes the stylus keys 211–214 and pen buttons')
  ok(/<StylusSettings \/>/.test(readFileSync(P + 'components/TopBar.tsx', 'utf8')) && /Stylus hardware diagnostics/.test(readFileSync(P + 'components/StylusSettings.tsx', 'utf8')) && /Auto-bind/.test(readFileSync(P + 'components/StylusDiagnostics.tsx', 'utf8')), 'settings: Stylus shortcuts, diagnostics with auto-bind')
}

// ---- big selections move / resize / turn as one picture until release ----
{
  reset()
  const hatch = Array.from({ length: 60 }, (_, i) => ({ id: 'h' + i, type: 'draw', x: 100 + (i % 10) * 20, y: 100 + Math.floor(i / 10) * 20, points: [0, 0, 6, 4, 12, 8, 18, 12], style: st() }))
  ed.createShapes(hatch as any)
  ed.setTool('select'); ed.select(hatch.map((h) => h.id))
  const before = ed.getSelectionBounds()!
  const undoDepth = () => (ed.store as any).undoStack.length as number
  const steps0 = undoDepth()
  let puts = 0
  const off = ed.store.subscribe(() => puts++)
  fire('pointerdown', 5, 'mouse', 109, 106)
  for (let i = 1; i <= 8; i++) fire('pointermove', 5, 'mouse', 109 + i * 10, 106 + i * 5)
  ok(puts === 0 && ed.store.get('h0')!.x === 100, `dragging a 60-stroke hatch doesn't touch the strokes while it moves (${puts} store changes)`)
  ok(!!ed.liveTransform && ed.liveTransform.m[4] === 80 && ed.liveTransform.m[5] === 40, 'it moves as one picture through a transform')
  const live = ed.getSelectionBounds()!
  ok(near(live.x, before.x + 80, 0.01) && near(live.y, before.y + 40, 0.01), 'the selection box follows it live')
  fire('pointerup', 5, 'mouse', 189, 146); clock += 1000
  off()
  ok(!ed.liveTransform && ed.store.get('h0')!.x === 180 && ed.store.get("h59")!.y === 240, 'on release the strokes take their place, once')
  ok(undoDepth() === steps0 + 1, 'the whole move is one undo step')

  // Resize from the bottom-right corner.
  const ui2 = getSelectionUi(ed) as any
  const se = ui2.handles.find((h: any) => h.id === 'se')
  const b0 = ed.getSelectionBounds()!
  puts = 0
  const off2 = ed.store.subscribe(() => puts++)
  fire('pointerdown', 5, 'mouse', se.p.x, se.p.y)
  for (let i = 1; i <= 6; i++) fire('pointermove', 5, 'mouse', se.p.x + i * 20, se.p.y + i * 10, { altKey: true })
  const shown = ed.getSelectionBounds()!
  ok(puts === 0 && near(shown.x, b0.x, 0.01) && shown.w > b0.w + 100, `resizing it changes no stroke until release (${puts}), the box grows live`)
  fire('pointerup', 5, 'mouse', se.p.x + 120, se.p.y + 60, { altKey: true }); clock += 1000
  off2()
  const b1 = ed.getSelectionBounds()!
  ok(!ed.liveTransform && near(b1.x, shown.x, 2) && near(b1.w, shown.w, 4) && near(b1.h, shown.h, 4), `released, the strokes land where the picture was (${b1.w.toFixed(1)}×${b1.h.toFixed(1)} vs ${shown.w.toFixed(1)}×${shown.h.toFixed(1)})`)
  ok(ed.store.get('h0')!.type === 'draw' && (ed.store.get('h0') as any).points[2] > 6, 'and are really scaled')

  // Escape / interruption mid-gesture: nothing changes.
  const sx0 = ed.store.get('h5')!.x
  fire('pointerdown', 5, 'mouse', b1.x + 20, b1.y + 20)
  ed.select(ed.getSelectedShapes().map((s) => s.id))
  ed.setTool('draw'); ed.setTool('select')
  ok(!ed.liveTransform && ed.store.get('h5')!.x === sx0, 'an interrupted picture gesture leaves the strokes as they were')
  fire('pointerup', 5, 'mouse', b1.x + 20, b1.y + 20); clock += 1000

  // A few strokes: still edited live, as before.
  reset()
  ed.createShapes(hatch.slice(0, 3) as any)
  ed.setTool('select'); ed.select(['h0', 'h1', 'h2'])
  fire('pointerdown', 5, 'mouse', 109, 106)
  fire('pointermove', 5, 'mouse', 139, 106)
  ok(!ed.liveTransform && ed.store.get('h0')!.x === 130, 'a small selection still moves live')
  fire('pointerup', 5, 'mouse', 139, 106); clock += 1000
  const rs = readFileSync(P + 'canvas/renderer.ts', 'utf8')
  ok(/new OffscreenCanvas\(w, h\)/.test(rs) && /ctx\.transform\(\.\.\.live\.m\)/.test(rs) && /drawImage\(proxy\.image/.test(rs), 'the renderer draws the moving group from one cached bitmap')
}

// ---- canvas drawer: drag to reorder ----
{
  const lib = readFileSync(P + 'lib/library.ts', 'utf8')
  const hook = readFileSync(P + 'components/menu/useListReorder.ts', 'utf8')
  const drawer = readFileSync(P + 'components/menu/CanvasDrawer.tsx', 'utf8')
  ok(/reorder\(ids: readonly string\[\]\)/.test(lib) && /order: i/.test(lib) && /idb\.put\(STORES\.canvases, next\)/.test(lib) && /metas\.sort\(byOrder\)/.test(lib), 'canvases keep a saved order, loaded in that order')
  ok(/LONG_PRESS_MS = 380/.test(hook) && /TOUCH_SLOP/.test(hook) && /!p\.mouse && far > TOUCH_SLOP\) cancelPress\(\)/.test(hook), 'touch / pen lift on a long press held still; moving first scrolls')
  ok(/passive: false/.test(hook) && /'click', swallow/.test(hook) && /flushSync/.test(hook), 'a lifted card stops the list scrolling, the click after a drag is swallowed, the drop lands without a jump')
  ok(/import \{ EMPHASIZED \} from '\.\.\/\.\.\/lib\/motion'/.test(hook) && /md-sys-color-surface-container-highest/.test(drawer) && /shadow-\[var\(--shadow-4\)\]/.test(drawer) && /scale-\[1\.03\]/.test(drawer) && /GripIcon/.test(drawer), 'M3: emphasized easing, lifted card raised and a little bigger, a grip handle')
}

console.log(fails ? `\n${fails} FAILED` : '\nALL PASS')
