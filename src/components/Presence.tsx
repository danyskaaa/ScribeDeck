import { useEffect, useRef, useState, type ReactNode } from 'react'

/** How long a closing pop-up stays up for its exit (M3 emphasized accelerate, index.css). */
export const EXIT_MS = 170

/**
 * Keeps a pop-up up for a moment after it's closed, so it can play its exit animation
 * (`[data-cf-closing] > *` in index.css: fade and shrink to 0.92, emphasized accelerate). While
 * closing it shows what it showed last and takes no touches. Opening again mid-exit just
 * brings it back.
 */
export function Presence({ open, children }: { open: boolean; children: ReactNode }) {
  const last = useRef<ReactNode>(null)
  if (open) last.current = children
  const [closing, setClosing] = useState(false)
  const wasOpen = useRef(open)

  useEffect(() => {
    if (open) {
      wasOpen.current = true
      setClosing(false)
      return
    }
    if (!wasOpen.current) return
    wasOpen.current = false
    setClosing(true)
    const t = setTimeout(() => setClosing(false), EXIT_MS)
    return () => clearTimeout(t)
  }, [open])

  // Just closed (the effect hasn't run yet) counts as closing too, so nothing unmounts in between.
  const exiting = !open && (closing || wasOpen.current)
  if (!open && !exiting) return null
  // The same wrapper open or closing, so the pop-up isn't remounted when it starts to leave.
  return (
    <div data-cf-closing={exiting || undefined} className="contents">
      {open ? children : last.current}
    </div>
  )
}
