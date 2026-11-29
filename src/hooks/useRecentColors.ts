import { useCallback, useRef, useState } from 'react'
import { COLOR_IDS, HEX_RE, useEditorValue } from '../canvas'

const KEY = 'conceptflow:recent-colors'
const MAX_STORED = 5
const TOKENS = new Set<string>(COLOR_IDS)
const isColor = (c: unknown): c is string => typeof c === 'string' && (TOKENS.has(c) || HEX_RE.test(c))

function load(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter(isColor) : []
  } catch {
    return []
  }
}

function save(colors: string[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(colors))
  } catch {
    // Storage unavailable (private mode, quota): history is just not persisted.
  }
}

/**
 * Most-recently-used colors, shown in the tray above the current-colour swatch.
 *
 * Colours are added only by explicit `record(color)` calls: when the colour mixer closes, or
 * when a recent colour is tapped. Live adjustments in the mixer never touch the history.
 *
 * The tray excludes the current colour. While `frozen` (the mixer is open), it keeps excluding
 * the colour that was current when it froze, so the tray doesn't change at all while you drag
 * across the wheel, even past a colour that is in the history.
 */
export function useRecentColors(limit: number, frozen: boolean) {
  const current = useEditorValue((e) => e.style.color)
  const [history, setHistory] = useState<string[]>(load)
  const excluded = useRef(current)
  if (!frozen) excluded.current = current

  const record = useCallback((color: string) => {
    if (!isColor(color)) return
    setHistory((prev) => {
      if (prev[0] === color) return prev
      const next = [color, ...prev.filter((c) => c !== color)].slice(0, MAX_STORED)
      save(next)
      return next
    })
  }, [])

  const recent = history.filter((c) => c !== excluded.current).slice(0, limit)
  return { recent, record }
}
