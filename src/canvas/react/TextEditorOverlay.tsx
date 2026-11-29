import { useLayoutEffect, useRef, type CSSProperties } from 'react'
import { fillColorsFor, geoTextColor } from '../draw'
import { fitGeoText, getTextLayout } from '../geometry'
import { fontFamilyFor, LINE_HEIGHT, resolveColor } from '../palette'
import { useEditor, useEditorValue } from './hooks'

const HIDDEN: CSSProperties = { left: -10000, top: 0, width: 10, height: 10, opacity: 0, pointerEvents: 'none' }

/**
 * A <textarea> laid exactly over the text shape being edited, with the same font, width,
 * line height and zoom, so typing looks like editing the canvas text in place. Free-form text
 * grows with what's typed (its width comes from the text) and breaks lines only at Enter. (The renderer
 * skips that shape while it's being edited.)
 *
 * It stays mounted while idle, so the editor can focus it synchronously from the tap that
 * starts editing. Mobile browsers only open the keyboard for a focus inside a user gesture.
 */
export function TextEditorOverlay() {
  const editor = useEditor()
  const ref = useRef<HTMLTextAreaElement>(null)
  const editingId = useEditorValue((e) => e.editingId)
  const shape = useEditorValue((e) => (e.editingId ? e.store.get(e.editingId) : undefined))
  const camera = useEditorValue((e) => e.camera)
  const dark = useEditorValue((e) => e.isDark)
  const custom = useEditorValue((e) => e.customColors)

  useLayoutEffect(() => {
    editor.textInput = ref.current
    return () => {
      editor.textInput = null
    }
  }, [editor])

  // Caret at the end when an edit starts.
  useLayoutEffect(() => {
    const el = ref.current
    if (editingId && el) el.setSelectionRange(el.value.length, el.value.length)
  }, [editingId])

  const text = shape?.type === 'text' ? shape : null
  const geo = shape?.type === 'geo' ? shape : null
  // Laid out in the view's own (scaled, unturned) space; the wrapper moves and turns it.
  const { x, y, z, r = 0 } = camera
  const layout = text ? getTextLayout(text) : null
  let style: CSSProperties = text && layout
    ? {
        // Checklist text: the boxes stay on the canvas, in the gutter left of the field.
        left: (text.x + layout.gutter) * z,
        top: text.y * z,
        // Free-form text: a little slack so the caret after the last letter never forces a wrap.
        width: (layout.width - layout.gutter) * z + (text.autoWidth ? 4 : 0),
        height: layout.height * z,
        whiteSpace: text.autoWidth ? 'pre' : undefined,
        transformOrigin: `${(layout.width / 2 - layout.gutter) * z}px ${(layout.height / 2) * z}px`,
        fontSize: text.fontSize * z,
        lineHeight: LINE_HEIGHT,
        fontFamily: fontFamilyFor(text.font),
        fontWeight: text.bold ? 700 : undefined,
        fontStyle: text.italic ? 'italic' : undefined,
        textDecoration: [text.underline && 'underline', text.strike && 'line-through'].filter(Boolean).join(' ') || undefined,
        textAlign: text.align ?? 'left',
        transform: text.rotation ? `rotate(${text.rotation}rad)` : undefined,
        color: resolveColor(text.style.color, dark, custom).solid,
      }
    : HIDDEN

  if (geo) {
    // Label inside a shape: the field covers the shape's text area, centred and auto-sized
    // exactly like the drawn label, and rotates with the shape.
    // While empty, size the caret as a short word would be.
    const fit = fitGeoText({ ...geo, text: geo.text?.trim() ? geo.text : 'Text' })
    const { box } = fit
    style = {
      left: (geo.x + box.x) * z,
      top: (geo.y + box.y) * z,
      width: box.w * z,
      height: box.h * z,
      paddingTop: Math.max(0, (fit.top - box.y) * z),
      fontSize: fit.fontSize * z,
      lineHeight: LINE_HEIGHT,
      textAlign: 'center',
      fontFamily: fontFamilyFor(geo.font),
      fontWeight: geo.bold ? 700 : undefined,
      fontStyle: geo.italic ? 'italic' : undefined,
      textDecoration: [geo.underline && 'underline', geo.strike && 'line-through'].filter(Boolean).join(' ') || undefined,
      transform: geo.rotation ? `rotate(${geo.rotation}rad)` : undefined,
      transformOrigin: `${(geo.w / 2 - box.x) * z}px ${(geo.h / 2 - box.y) * z}px`,
      color: geoTextColor(geo, resolveColor(geo.style.color, dark, custom), fillColorsFor(geo, { dark, customColors: custom })),
    }
  }

  return (
    <div className="absolute top-0 left-0 origin-top-left" style={{ transform: `translate(${x}px, ${y}px)${r ? ` rotate(${r}rad)` : ''}` }}>
    <textarea
      ref={ref}
      value={text?.text ?? geo?.text ?? ''}
      tabIndex={-1}
      aria-label="Edit text"
      spellCheck={false}
      onChange={(e) => editor.updateText(e.target.value)}
      onBlur={() => editor.stopEditing()}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          editor.stopEditing()
        }
      }}
      style={style}
      className="absolute m-0 resize-none overflow-hidden whitespace-pre-wrap break-words border-0 bg-transparent p-0 outline-none"
    />
    </div>
  )
}
