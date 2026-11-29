import { useCallback, useState } from 'react'

/**
 * useState backed by localStorage, for per-browser UI memory. `isValid` guards against stale
 * or tampered values. If storage is unavailable, it behaves like plain state.
 */
export function usePersistentState<T>(key: string, initial: T, isValid: (v: unknown) => v is T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      if (raw !== null) {
        const parsed: unknown = JSON.parse(raw)
        if (isValid(parsed)) return parsed
      }
    } catch {
      // ignore
    }
    return initial
  })

  const set = useCallback(
    (next: T) => {
      setValue((prev) => {
        if (Object.is(prev, next)) return prev
        try {
          localStorage.setItem(key, JSON.stringify(next))
        } catch {
          // ignore
        }
        return next
      })
    },
    [key],
  )

  return [value, set] as const
}
