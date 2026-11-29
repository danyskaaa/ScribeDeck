import { useEffect, useState } from 'react'
import { useCanvasExport } from '../hooks/useCanvasExport'
import { onOpenedFiles } from '../lib/files'

/*
 * Project files opened with the app from elsewhere (a file manager, a messenger, Drive…): each
 * opens as a new canvas, with a short notice saying so (or why it couldn't).
 */
export function OpenedFiles({ ready }: { ready: boolean }) {
  const { importProject } = useCanvasExport()
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    // Only once the saved canvases are loaded: the import adds one to them.
    if (!ready) return
    return onOpenedFiles((f) => {
      if ('error' in f) return setNotice(f.error)
      importProject(f)
        .then((r) => r && setNotice(`Opened “${r.name}”`))
        .catch((e: unknown) => setNotice(e instanceof Error ? e.message : 'Couldn’t open that file.'))
    })
  }, [ready, importProject])

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 4000)
    return () => clearTimeout(t)
  }, [notice])

  if (!notice) return null
  return (
    <div
      data-cf-ui
      role="status"
      className="pointer-events-none absolute top-16 left-1/2 z-40 max-w-[min(24rem,calc(100%-2rem))] -translate-x-1/2 rounded-lg px-3 py-1.5 text-xs
        bg-[var(--color-text-1)] text-[var(--color-panel)] shadow-[var(--shadow-2)]"
    >
      {notice}
    </div>
  )
}
