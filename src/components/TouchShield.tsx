import { useEffect, useState } from 'react'

/**
 * Transparent full-screen layer placed under an open popup and above the canvas.
 * A tap outside the popup lands here: it closes the popup and nothing else. The whole
 * gesture (down → up) is swallowed, so the canvas never sees a stroke, shape or selection change.
 */
export function TouchShield({ active, onDismiss }: { active: boolean; onDismiss: () => void }) {
  // Stay mounted until the dismissing pointer lifts, so its move/up events can't reach the canvas either.
  const [swallowing, setSwallowing] = useState(false)

  useEffect(() => {
    if (!swallowing) return
    const end = () => setSwallowing(false)
    window.addEventListener('pointerup', end, true)
    window.addEventListener('pointercancel', end, true)
    return () => {
      window.removeEventListener('pointerup', end, true)
      window.removeEventListener('pointercancel', end, true)
    }
  }, [swallowing])

  if (!active && !swallowing) return null

  return (
    <div
      aria-hidden
      data-cf-shield
      className="pointer-events-auto fixed inset-0 touch-none"
      onPointerDown={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setSwallowing(true)
        onDismiss()
      }}
      onContextMenu={(e) => e.preventDefault()}
      onWheel={(e) => e.stopPropagation()}
    />
  )
}
