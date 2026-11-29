import { useLayoutEffect, useState, type RefObject } from 'react'
import { useEditor, useEditorValue } from '../canvas'
import { placeBeside, type Rect } from './menuPlacement'

/**
 * Screen position for a floating menu tied to the selection, never covering it: above it,
 * else below, else to its right or left (see `placeBeside`); always fully on screen. When no
 * side has room for all of it, it takes the roomiest side and `maxHeight` limits it there (it
 * scrolls). Follows the view as it pans and zooms. `active` = the menu is shown; `layoutKey` =
 * anything else that changes the menu's size (re-measured when it changes).
 */
export function useSelectionAnchor(ref: RefObject<HTMLElement | null>, active: boolean, layoutKey: unknown) {
  const editor = useEditor()
  // Re-place when the view moves.
  useEditorValue((e) => e.camera)
  const viewport = useEditorValue((e) => e.viewportSize)
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight?: number } | null>(null)

  const bounds = active ? editor.getSelectionBounds() : null
  // Its box on screen: all four corners (the view may be turned).
  const corners = bounds
    ? [
        { x: bounds.x, y: bounds.y },
        { x: bounds.x + bounds.w, y: bounds.y },
        { x: bounds.x + bounds.w, y: bounds.y + bounds.h },
        { x: bounds.x, y: bounds.y + bounds.h },
      ].map((q) => editor.pageToScreen(q))
    : null
  const target: Rect | null = corners
    ? {
        left: Math.min(...corners.map((q) => q.x)),
        top: Math.min(...corners.map((q) => q.y)),
        right: Math.max(...corners.map((q) => q.x)),
        bottom: Math.max(...corners.map((q) => q.y)),
      }
    : null
  const anchorKey = target ? `${target.left}|${target.top}|${target.right}|${target.bottom}` : ''

  useLayoutEffect(() => {
    const el = ref.current
    if (!target || !el) return setPos(null)
    // Natural size: measured without any height limit from a previous placement.
    const prevMax = el.style.maxHeight
    el.style.maxHeight = ''
    const w = el.offsetWidth
    const h = el.scrollHeight
    el.style.maxHeight = prevMax
    const next = placeBeside(target, { w, h }, viewport)
    setPos((p) => (p && p.left === next.left && p.top === next.top && p.maxHeight === next.maxHeight ? p : next))
    // anchorKey captures the target's position.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorKey, viewport, layoutKey])

  return pos
}
