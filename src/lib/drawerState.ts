import { useSyncExternalStore } from 'react'

/**
 * Whether the Canvases drawer is open. Shared because the drawer and the tool rail occupy the
 * same left column: while the drawer is open, the rail steps aside instead of overlapping it.
 */
let open = false
const listeners = new Set<() => void>()

function set(next: boolean) {
  if (next === open) return
  open = next
  for (const l of listeners) l()
}

export const drawer = {
  open: () => set(true),
  close: () => set(false),
  toggle: () => set(!open),
}

export function useDrawerOpen() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => open,
  )
}
