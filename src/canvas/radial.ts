import type { Vec } from './math'

/*
 * The radial quick menu: hold a finger still on empty canvas and the main tools appear in a
 * ring around it. Without lifting, slide towards one: what's picked is decided by direction
 * alone (the angle from the menu's centre to the finger), each item owning a wedge of the
 * circle, so the finger can be anywhere along that direction, on the button or far beyond it.
 * One with kinds of its own (brushes, shapes, eraser modes) opens them on an outer arc in the
 * same direction; slide on outwards and the kinds are picked by direction the same way. Let go
 * on a tool and it's chosen (on a group itself: the one of that group used last); let go in the
 * middle and nothing changes.
 *
 * This module is the geometry (where everything sits, what's under the finger); the editor
 * holds the state and does what was picked; RadialMenu.tsx draws it.
 */

export interface RadialItem {
  id: string
  label: string
  icon: string
  /** Kinds of this tool, on the outer arc. */
  children?: RadialItem[]
}

/** The ring, clockwise from the top. */
export const RADIAL_ITEMS: RadialItem[] = [
  { id: 'select', label: 'Select', icon: 'tool-select' },
  {
    id: 'brush',
    label: 'Brushes',
    icon: 'tool-pencil',
    children: [
      { id: 'draw', label: 'Pen', icon: 'tool-pencil' },
      { id: 'chalk', label: 'Chalk', icon: 'tool-chalk' },
      { id: 'highlight', label: 'Highlighter', icon: 'tool-highlight' },
      { id: 'fill', label: 'Fill bucket', icon: 'tool-fill' },
      { id: 'laser', label: 'Laser pointer', icon: 'tool-laser' },
    ],
  },
  {
    id: 'eraser',
    label: 'Eraser',
    icon: 'tool-eraser',
    children: [
      { id: 'eraser:stroke', label: 'Erase like a brush', icon: 'tool-eraser' },
      { id: 'eraser:object', label: 'Erase whole objects', icon: 'trash' },
    ],
  },
  {
    id: 'shapes',
    label: 'Shapes',
    icon: 'geo-rectangle',
    children: [
      { id: 'geo:rectangle', label: 'Rectangle', icon: 'geo-rectangle' },
      { id: 'geo:ellipse', label: 'Ellipse', icon: 'geo-ellipse' },
      { id: 'geo:triangle', label: 'Triangle', icon: 'geo-triangle' },
      { id: 'geo:star', label: 'Star', icon: 'geo-star' },
      { id: 'line', label: 'Line', icon: 'tool-line' },
      { id: 'arrow', label: 'Arrow', icon: 'tool-arrow' },
    ],
  },
  { id: 'text', label: 'Text', icon: 'tool-text' },
  { id: 'note', label: 'Sticker', icon: 'tool-note' },
  { id: 'eyedropper', label: 'Eyedropper', icon: 'tool-eyedropper' },
  { id: 'more', label: 'More (paste, select all)', icon: 'select-all' },
]

/** Sizes (screen px). */
export const RADIAL = {
  /** Ring radius (to the buttons' centres) and button radius. */
  ring: 86,
  button: 27,
  /** The outer arc's radius and its buttons'. */
  sub: 160,
  subButton: 23,
  /** Angle between neighbouring buttons on the outer arc (radians). */
  subStep: (30 * Math.PI) / 180,
  /** Closer than this to the middle: nothing is pointed at. */
  dead: 30,
  /** Kept between the menu and the screen edges. */
  edge: 8,
}

/** Where the finger points: an item of the ring, maybe one of its kinds, and which arc is open. */
export interface RadialPick {
  item: string | null
  child: string | null
  open: string | null
}

const ringAngle = (i: number, n: number) => -Math.PI / 2 + (i * 2 * Math.PI) / n

/** The angles of an item's kinds on the outer arc: centred on the item's direction. */
export function childAngles(index: number, count: number, n = RADIAL_ITEMS.length): number[] {
  const a = ringAngle(index, n)
  return Array.from({ length: count }, (_, k) => a + (k - (count - 1) / 2) * RADIAL.subStep)
}

/** Positions (relative to the menu's centre) of the ring's buttons and of the open arc's. */
export function radialLayout(open: string | null, items = RADIAL_ITEMS) {
  const n = items.length
  const ring = items.map((it, i) => {
    const a = ringAngle(i, n)
    return { item: it, angle: a, x: Math.cos(a) * RADIAL.ring, y: Math.sin(a) * RADIAL.ring }
  })
  const parentIndex = open ? items.findIndex((it) => it.id === open) : -1
  const parent = parentIndex >= 0 ? items[parentIndex] : null
  const sub = parent?.children
    ? childAngles(parentIndex, parent.children.length, n).map((a, k) => ({
        item: parent.children![k],
        angle: a,
        x: Math.cos(a) * RADIAL.sub,
        y: Math.sin(a) * RADIAL.sub,
      }))
    : []
  return { ring, sub }
}

/**
 * Hysteresis at the edges of a wedge (radians): the item the finger is in keeps it until the
 * finger is this far into the next one, so it doesn't flicker on a boundary.
 */
export const SECTOR_STICKY = (5 * Math.PI) / 180

/** The angle `a` relative to `centre`, in (-π, π]. */
const angleFrom = (a: number, centre: number) => {
  let d = (a - centre) % (2 * Math.PI)
  if (d > Math.PI) d -= 2 * Math.PI
  if (d <= -Math.PI) d += 2 * Math.PI
  return d
}

/** How far out (from the centre, px) the outer arc takes over from the ring: halfway between. */
export const RADIAL_ARC_FROM = (RADIAL.ring + RADIAL.sub) / 2

/**
 * What the finger at `finger` points at, with the menu centred at `center` (`prev`: what it
 * pointed at until now). Angular: every ring item owns an equal wedge of the circle round the
 * centre (centred on its direction), so only the direction counts, however far out the finger
 * is (a little hysteresis at the wedges' edges). Near the middle (within RADIAL.dead): nothing,
 * and the arc closes.
 *  - Up to RADIAL_ARC_FROM out: the ring item in that direction (one with kinds opens them).
 *  - Further out, inside the open arc's span: the kind whose wedge (RADIAL.subStep wide, centred
 *    on it) holds the direction; its group stays lit. Outside the open arc's span: the ring item
 *    in that direction again (opening its own kinds, and picking one at once if pointed at).
 */
export function radialPick(center: Vec, finger: Vec, prev: RadialPick = { item: null, child: null, open: null }, items = RADIAL_ITEMS): RadialPick {
  const fx = finger.x - center.x
  const fy = finger.y - center.y
  const dist = Math.hypot(fx, fy)
  if (dist < RADIAL.dead) return { item: null, child: null, open: null }
  const theta = Math.atan2(fy, fx)
  const n = items.length
  const half = Math.PI / n

  // The ring item in this direction (the previous one holds a little past its wedge's edges).
  const prevIndex = prev.item ? items.findIndex((it) => it.id === prev.item) : -1
  let index = -1
  if (prevIndex >= 0 && Math.abs(angleFrom(theta, ringAngle(prevIndex, n))) <= half + SECTOR_STICKY) index = prevIndex
  else {
    let best = Infinity
    items.forEach((_, i) => {
      const d = Math.abs(angleFrom(theta, ringAngle(i, n)))
      if (d < best) {
        best = d
        index = i
      }
    })
  }
  const ringItem = items[index]
  const ringPick: RadialPick = { item: ringItem.id, child: null, open: ringItem.children ? ringItem.id : null }
  if (dist < RADIAL_ARC_FROM) return ringPick

  // Out on the arc: a kind of the open group (or of the group in this direction).
  const kindIn = (groupId: string | null): RadialPick | null => {
    const gi = groupId ? items.findIndex((it) => it.id === groupId) : -1
    const kids = gi >= 0 ? items[gi].children : undefined
    if (!kids?.length) return null
    const angles = childAngles(gi, kids.length, n)
    const step = RADIAL.subStep / 2
    const prevK = prev.open === groupId && prev.child ? kids.findIndex((k) => k.id === prev.child) : -1
    if (prevK >= 0 && Math.abs(angleFrom(theta, angles[prevK])) <= step + SECTOR_STICKY) return { item: groupId, child: kids[prevK].id, open: groupId }
    let k = -1
    let best = Infinity
    angles.forEach((a, j) => {
      const d = Math.abs(angleFrom(theta, a))
      if (d < best) {
        best = d
        k = j
      }
    })
    return best <= step ? { item: groupId, child: kids[k].id, open: groupId } : null
  }
  return kindIn(prev.open) ?? kindIn(ringPick.open) ?? ringPick
}

/**
 * Where to centre the menu for a press at `p` on a screen `w` × `h`: at the finger, moved in
 * just enough that the ring stays on screen near the edges.
 */
export function radialCenter(p: Vec, w: number, h: number): Vec {
  const m = RADIAL.ring + RADIAL.button + RADIAL.edge
  const cx = w > m * 2 ? Math.min(Math.max(p.x, m), w - m) : w / 2
  const cy = h > m * 2 ? Math.min(Math.max(p.y, m), h - m) : h / 2
  return { x: cx, y: cy }
}

/** Find an item (ring or arc) by id. */
export function radialItem(id: string, items = RADIAL_ITEMS): RadialItem | undefined {
  for (const it of items) {
    if (it.id === id) return it
    const c = it.children?.find((k) => k.id === id)
    if (c) return c
  }
  return undefined
}
