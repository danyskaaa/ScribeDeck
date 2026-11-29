import { useCallback } from 'react'
import { exportSvg, renderToCanvas, useEditor } from '../canvas'
import { timestampedName } from '../lib/download'
import { deliverFile, pickTextFile, type Delivery } from '../lib/files'
import { library } from '../lib/library'
import { jpegToPdf } from '../lib/pdf'
import { parseProject, PROJECT_EXT, PROJECT_MIME, projectFileName, serializeProject } from '../lib/project'

export type ImageFormat = 'png' | 'svg' | 'pdf'

/** Pixels per page unit in PNG and PDF exports (sharp on high-density screens and in print). */
const RASTER_SCALE = 2

const canvasBlob = (c: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob | null>((resolve) => c.toBlob(resolve, type, quality))

/**
 * Exports (pictures of the canvas, and the whole canvas as a project file) and project import.
 * Every export is handed over with `how`: 'share' (share sheet) or 'save' (choose where).
 */
export function useCanvasExport() {
  const editor = useEditor()

  /**
   * The selection, or the whole canvas when nothing is selected, as a PNG, SVG or PDF. False when
   * there's nothing to export; null when the share sheet / picker was closed without choosing.
   */
  const exportImage = useCallback(
    async (format: ImageFormat, how: Delivery): Promise<boolean | null> => {
      const selected = editor.getSelectedShapes()
      const shapes = selected.length ? selected : editor.store.getAll()
      if (shapes.length === 0) return false
      const opts = { dark: editor.isDark, customColors: editor.customColors, padding: 32 }
      let blob: Blob | null = null
      if (format === 'svg') {
        const svg = exportSvg(shapes, opts)
        blob = svg ? new Blob([svg], { type: 'image/svg+xml' }) : null
      } else {
        const canvas = await renderToCanvas(shapes, { ...opts, scale: RASTER_SCALE })
        if (canvas && format === 'png') blob = await canvasBlob(canvas, 'image/png')
        else if (canvas) {
          // PDF: one page the size of the picture, with the picture (JPEG) on it.
          const jpeg = await canvasBlob(canvas, 'image/jpeg', 0.92)
          if (jpeg) blob = new Blob([jpegToPdf(new Uint8Array(await jpeg.arrayBuffer()), canvas.width, canvas.height, RASTER_SCALE / 0.75)], { type: 'application/pdf' })
        }
      }
      if (!blob) return false
      const name = `${timestampedName(slug(library.currentName()))}.${format}`
      return (await deliverFile(blob, name, how, library.currentName())) || null
    },
    [editor],
  )

  /** The open canvas as a project file (.conceptflow), to open on another device. */
  const exportProject = useCallback(
    async (how: Delivery): Promise<boolean | null> => {
      await library.flush()
      const name = library.currentName()
      const blob = new Blob([serializeProject(name, editor.getSnapshot())], { type: PROJECT_MIME })
      return (await deliverFile(blob, projectFileName(name), how, name)) || null
    },
    [editor],
  )

  /**
   * Open a project file (picked now, or `file` handed over by another app) as a new canvas.
   * Resolves to what was opened (null: nothing was picked); throws a readable error.
   */
  const importProject = useCallback(async (file?: { name: string; text: string }) => {
    const picked = file ?? (await pickTextFile(`.${PROJECT_EXT},.json,${PROJECT_MIME},application/json`))
    if (!picked) return null
    const fallback = picked.name.replace(/\.(conceptflow|canvas\.json|json)$/i, '') || 'Imported canvas'
    const { name, doc, skipped } = parseProject(picked.text, fallback)
    await library.importProject(name, doc)
    return { name, skipped }
  }, [])

  return { exportImage, exportProject, importProject }
}

/** A canvas name as a short file-name prefix ("Trip plan" → "trip-plan"). */
function slug(name: string) {
  return name.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'scribedeck'
}
