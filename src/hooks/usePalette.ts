import { useCallback } from 'react'
import { resolveColor, useEditorValue } from '../canvas'

/** Custom slot colors of the open document. */
export function useCustomColors() {
  return useEditorValue((e) => e.customColors)
}

/** A function from palette token to the hex it currently draws with (theme + custom slots). */
export function usePaletteHex() {
  const dark = useEditorValue((e) => e.isDark)
  const custom = useCustomColors()
  return useCallback((c: string) => resolveColor(c, dark, custom).solid, [dark, custom])
}
