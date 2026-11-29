import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { flushSync } from 'react-dom'

/** M3 emphasized easing (lib/motion), for the cards making room and the dropped card settling. */
import { EMPHASIZED } from '../../lib/motion'
const SHIFT_MS = 250
const SETTLE_MS = 300
/** A finger or pen held this long without moving lifts the card (moving sooner scrolls). */
export const LONG_PRESS_MS = 380
/** Movement (px) that makes a touch a scroll, before the card lifts. */
const TOUCH_SLOP = 8
/** A mouse drags the card at once, after this much movement. */
const MOUSE_SLOP = 5
/** Near the list's top or bottom edge (px), a lifted card scrolls the list. */
const EDGE = 56
const MAX_SCROLL = 14 // px per frame

interface Slot {
  id: string
  el: HTMLElement
  top: number
  h: number
}

interface Press {
  id: string
  pointerId: number
  x0: number
  y0: number
  mouse: boolean
  timer: number
}

interface Drag {
  pointerId: number
  slots: Slot[]
  from: number
  to: number
  /** The pointer's y at lift, and the list's scroll then. */
  y0: number
  scroll0: number
  y: number
  /** How far the others move to make room: the lifted card's height plus the gap. */
  step: number
  frame: number
}

/**
 * Drag to reorder a vertical list (the canvas drawer): the card lifts, follows the pointer, and
 * the others slide out of its way; on release the new order is handed to `onReorder` at once
 * and the card settles into its slot with no jump.
 *
 * Touch and pen: a long press (`LONG_PRESS_MS`, held still) lifts it, so a swipe still scrolls
 * the list and a tap still opens the canvas. Mouse: dragging a card moves it. The grip handle
 * (`handleProps`) lifts it at once with any pointer, and moves it with ↑ / ↓ from the keyboard.
 *
 * The cards move by direct style changes, once per frame: React renders only when a card is
 * lifted and dropped.
 */
export function useListReorder(ids: readonly string[], onReorder: (ids: string[]) => void) {
  const listRef = useRef<HTMLUListElement>(null)
  const [liftedId, setLiftedId] = useState<string | null>(null)
  const press = useRef<Press | null>(null)
  const drag = useRef<Drag | null>(null)
  const idsRef = useRef(ids)
  idsRef.current = ids
  const onReorderRef = useRef(onReorder)
  onReorderRef.current = onReorder

  const layout = useCallback((d: Drag) => {
    const list = listRef.current!
    const dy = d.y - d.y0 + (list.scrollTop - d.scroll0)
    const me = d.slots[d.from]
    me.el.style.translate = `0 ${dy}px`
    // The slot: where the lifted card's middle is among the others' middles.
    const mid = me.top + me.h / 2 + dy
    let to = d.from
    while (to < d.slots.length - 1 && mid > d.slots[to + 1].top + d.slots[to + 1].h / 2) to++
    while (to > 0 && mid < d.slots[to - 1].top + d.slots[to - 1].h / 2) to--
    if (to === d.to) return
    d.to = to
    d.slots.forEach((s, i) => {
      if (i === d.from) return
      const shift = i > d.from && i <= to ? -d.step : i < d.from && i >= to ? d.step : 0
      s.el.style.translate = shift ? `0 ${shift}px` : ''
    })
    navigator.vibrate?.(4) // a slight tick each time the slot changes
  }, [])

  /** One frame of a lifted card: follow the pointer, scroll near the edges. */
  const tick = useCallback(() => {
    const d = drag.current
    const list = listRef.current
    if (!d || !list) return
    d.frame = 0
    const r = list.getBoundingClientRect()
    const speed = d.y < r.top + EDGE ? -(r.top + EDGE - d.y) / EDGE : d.y > r.bottom - EDGE ? (d.y - (r.bottom - EDGE)) / EDGE : 0
    if (speed) {
      const before = list.scrollTop
      list.scrollTop += Math.max(-1, Math.min(1, speed)) * MAX_SCROLL
      if (list.scrollTop !== before) d.frame = requestAnimationFrame(tick)
    }
    layout(d)
  }, [layout])

  const lift = useCallback((id: string, pointerId: number, y: number) => {
    const list = listRef.current
    if (!list) return
    const slots: Slot[] = []
    for (const el of list.querySelectorAll<HTMLElement>(':scope > [data-reorder-id]')) {
      slots.push({ id: el.dataset.reorderId!, el, top: el.offsetTop, h: el.offsetHeight })
    }
    const from = slots.findIndex((s) => s.id === id)
    if (from < 0) return
    const next = slots[from + 1] ?? slots[from - 1]
    const gap = next ? Math.abs(next.top - slots[from].top) - (next.top > slots[from].top ? slots[from].h : next.h) : 0
    for (const s of slots) s.el.style.transition = s.id === id ? '' : `translate ${SHIFT_MS}ms ${EMPHASIZED}`
    drag.current = { pointerId, slots, from, to: from, y0: y, scroll0: list.scrollTop, y, step: slots[from].h + gap, frame: 0 }
    setLiftedId(id)
    navigator.vibrate?.(12)
  }, [])

  const drop = useCallback((commit: boolean) => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.frame) cancelAnimationFrame(d.frame)
    const me = d.slots[d.from]
    const before = me.el.getBoundingClientRect().top
    // Everything back to its natural place, unanimated: the others are already drawn where
    // the new order puts them, so only the lifted card moves (from under the pointer to its slot).
    for (const s of d.slots) {
      s.el.style.transition = 'none'
      s.el.style.translate = ''
    }
    const order = d.slots.map((s) => s.id)
    const moved = commit && d.to !== d.from
    if (moved) order.splice(d.to, 0, ...order.splice(d.from, 1))
    flushSync(() => {
      if (moved) onReorderRef.current(order)
      setLiftedId(null)
    })
    const after = me.el.getBoundingClientRect().top
    me.el.style.translate = `0 ${before - after}px`
    void me.el.offsetHeight // apply that before animating from it
    me.el.style.transition = `translate ${SETTLE_MS}ms ${EMPHASIZED}, scale ${SETTLE_MS}ms ${EMPHASIZED}, box-shadow ${SETTLE_MS}ms ${EMPHASIZED}, background-color ${SETTLE_MS}ms ${EMPHASIZED}`
    me.el.style.translate = ''
    for (const s of d.slots) if (s !== me) s.el.style.transition = ''
    // The click that follows a drag must not open the canvas.
    const swallow = (e: Event) => {
      e.stopPropagation()
      e.preventDefault()
    }
    window.addEventListener('click', swallow, { capture: true, once: true })
    setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 400)
  }, [])

  const cancelPress = () => {
    if (press.current) clearTimeout(press.current.timer)
    press.current = null
  }

  // Pointer tracking (window-wide, so leaving the card or the list doesn't lose it).
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = drag.current
      if (d && e.pointerId === d.pointerId) {
        d.y = e.clientY
        d.frame ||= requestAnimationFrame(tick)
        return
      }
      const p = press.current
      if (!p || e.pointerId !== p.pointerId) return
      const far = Math.hypot(e.clientX - p.x0, e.clientY - p.y0)
      if (p.mouse && far > MOUSE_SLOP) {
        cancelPress()
        lift(p.id, p.pointerId, p.y0)
        const d2 = drag.current as Drag | null
        if (d2) {
          d2.y = e.clientY
          d2.frame ||= requestAnimationFrame(tick)
        }
      } else if (!p.mouse && far > TOUCH_SLOP) cancelPress() // a scroll, not a lift
    }
    const onUp = (e: PointerEvent) => {
      if (press.current?.pointerId === e.pointerId) cancelPress()
      if (drag.current?.pointerId === e.pointerId) drop(e.type === 'pointerup')
    }
    // While a card is lifted by touch, the list must not scroll under the finger.
    const onTouchMove = (e: TouchEvent) => {
      if (drag.current && e.cancelable) e.preventDefault()
    }
    const list = listRef.current
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    list?.addEventListener('touchmove', onTouchMove, { passive: false })
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      list?.removeEventListener('touchmove', onTouchMove)
      cancelPress()
      if (drag.current) drop(false)
    }
  }, [lift, drop, tick])

  /** On a card: long press (touch, pen) or drag (mouse) lifts it. */
  const onItemPointerDown = (id: string, e: ReactPointerEvent) => {
    if (e.button !== 0 || drag.current || (e.target as HTMLElement).closest('input, textarea, [data-no-reorder]')) return
    cancelPress()
    const mouse = e.pointerType === 'mouse'
    const pointerId = e.pointerId
    const y = e.clientY
    const timer = mouse ? 0 : window.setTimeout(() => {
      press.current = null
      lift(id, pointerId, y)
    }, LONG_PRESS_MS)
    press.current = { id, pointerId, x0: e.clientX, y0: y, mouse, timer }
  }

  const itemProps = (id: string) => ({
    'data-reorder-id': id,
    onPointerDown: (e: ReactPointerEvent) => onItemPointerDown(id, e),
    // A long press must lift the card, not open the system's menu (image, link).
    onContextMenu: (e: { preventDefault(): void; nativeEvent: Event }) => {
      if (press.current || drag.current) e.preventDefault()
    },
  })

  /** The grip: lifts the card at once with any pointer; ↑ / ↓ move it from the keyboard. */
  const handleProps = (id: string, label: string) => ({
    'data-no-reorder': true,
    'aria-label': `Move ${label} (drag, or arrow keys)`,
    title: 'Drag to reorder',
    onPointerDown: (e: ReactPointerEvent) => {
      if (e.button !== 0 || drag.current) return
      e.preventDefault()
      e.stopPropagation()
      cancelPress()
      lift(id, e.pointerId, e.clientY)
    },
    onKeyDown: (e: ReactKeyboardEvent) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
      e.preventDefault()
      const order = [...idsRef.current]
      const i = order.indexOf(id)
      const j = e.key === 'ArrowUp' ? i - 1 : i + 1
      if (i < 0 || j < 0 || j >= order.length) return
      order.splice(j, 0, ...order.splice(i, 1))
      onReorderRef.current(order)
      const btn = e.currentTarget as HTMLElement
      requestAnimationFrame(() => btn.focus())
    },
  })

  return { listRef, liftedId, itemProps, handleProps }
}
