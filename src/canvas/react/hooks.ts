import { createContext, useContext, useSyncExternalStore } from 'react'
import type { Editor } from '../editor'

export const EditorContext = createContext<Editor | null>(null)

export function useEditor(): Editor {
  const editor = useContext(EditorContext)
  if (!editor) throw new Error('useEditor must be used inside <NativeCanvas>')
  return editor
}

/**
 * Subscribe a component to one value derived from the editor. It re-renders only when that
 * value changes (by ===), so selectors must return primitives or references the editor keeps
 * stable (camera, style, selectedIds and shapes are replaced, never mutated).
 */
export function useEditorValue<T>(select: (editor: Editor) => T): T {
  const editor = useEditor()
  return useSyncExternalStore(editor.subscribe, () => select(editor))
}
