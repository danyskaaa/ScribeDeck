import { useLayoutEffect, useRef, type RefObject } from 'react'
import { EMPHASIZED, EMPHASIZED_DECELERATE, prefersReducedMotion } from '../lib/motion'

/**
 * FLIP animation for a list whose items are re-ordered. Children marked `data-flip="<key>"`
 * that changed position glide from their old spot to the new one; new keys scale in.
 *
 * Positions are measured from the container's BOTTOM edge, which suits a stack that grows
 * upward from an anchor at the bottom (the current-color indicator). Respects reduced motion.
 */
export function useFlip(container: RefObject<HTMLElement | null>, key: string) {
  const prev = useRef<Map<string, number> | null>(null)

  useLayoutEffect(() => {
    const root = container.current
    if (!root) return
    const rootBottom = root.getBoundingClientRect().bottom
    const reduce = prefersReducedMotion()
    const next = new Map<string, number>()

    root.querySelectorAll<HTMLElement>('[data-flip]').forEach((el) => {
      const k = el.dataset.flip!
      const offset = rootBottom - el.getBoundingClientRect().bottom
      next.set(k, offset)
      if (reduce || !prev.current) return // no animation on first paint

      const before = prev.current.get(k)
      if (before === undefined) {
        el.animate(
          [
            { opacity: 0, transform: 'scale(0.5)' },
            { opacity: 1, transform: 'none' },
          ],
          { duration: 260, easing: EMPHASIZED_DECELERATE },
        )
      } else if (before !== offset) {
        // Positive delta = it used to be lower (closer to the bottom), so it slides up.
        el.animate(
          [{ transform: `translateY(${offset - before}px)` }, { transform: 'none' }],
          { duration: 320, easing: EMPHASIZED },
        )
      }
    })
    prev.current = next
    // `key` encodes the list order; the container ref is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
}
