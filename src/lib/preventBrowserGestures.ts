/**
 * Belt-and-braces for browser gestures CSS can't fully stop:
 *  - Safari/iPadOS pinch "gesture*" events (page zoom)
 *  - Ctrl/⌘ + wheel page zoom on desktop. The canvas zooms itself, and its keyboard zoom
 *    shortcuts are left alone.
 *  - multi-touch touchmove outside the canvas (page pinch-zoom on the UI chrome)
 */
export function preventBrowserGestures() {
  const prevent = (e: Event) => e.preventDefault()
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(type, prevent, { passive: false })
  }
  document.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || e.metaKey) e.preventDefault()
    },
    { passive: false },
  )
  document.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length > 1) e.preventDefault()
    },
    { passive: false },
  )
}
