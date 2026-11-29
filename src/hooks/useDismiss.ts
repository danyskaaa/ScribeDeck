import { useEffect, useRef, type RefObject } from 'react'

/**
 * Calls `onDismiss` on a pointerdown outside `ref`, or on Escape, while `active` is true.
 * Uses the capture phase, so it sees the press before the canvas handles it.
 */
export function useDismiss(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
  onDismiss: () => void,
) {
  const cb = useRef(onDismiss)
  cb.current = onDismiss

  useEffect(() => {
    if (!active) return
    const onPointerDown = (e: PointerEvent) => {
      // Taps on a TouchShield are handled by the shield itself; it has to stay mounted for the whole gesture.
      if ((e.target as Element | null)?.closest?.('[data-cf-shield]')) return
      if (!ref.current?.contains(e.target as Node)) cb.current()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cb.current()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKey)
    }
  }, [active, ref])
}
