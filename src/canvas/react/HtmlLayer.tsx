import { memo, type ComponentType, type CSSProperties } from 'react'
import { shapeClipD } from '../mask'
import type { HtmlShape, ShapeType } from '../types'
import { useEditorValue } from './hooks'

export interface HtmlShapeProps<S extends HtmlShape = HtmlShape> {
  shape: S
  /** Being typed into / interacted with. */
  editing: boolean
  dark: boolean
}

/** Components for each HTML shape type, supplied by the app (notes need Markdown, etc.). */
export type HtmlShapeRenderers = { [T in HtmlShape['type']]?: ComponentType<HtmlShapeProps<Extract<HtmlShape, { type: T }>>> }

/**
 * HTML shapes (notes, images, video, embeds, link cards), positioned in page space by one CSS
 * transform for the camera. There are two of these layers, one under the canvas and one over
 * it; layers.ts decides where each shape goes so new things land on top while ink drawn over
 * a note still shows. The layers never take pointer input, except for the shape being edited
 * (see NativeCanvas).
 */
export function HtmlLayer({ renderers, layer }: { renderers: HtmlShapeRenderers; layer: 'under' | 'over' }) {
  const { x, y, z, r = 0 } = useEditorValue((e) => e.camera)
  const shapes = useEditorValue((e) => e.getHtmlLayers()[layer])
  const editingId = useEditorValue((e) => e.editingId)
  const erasing = useEditorValue((e) => e.erasingIds)
  const dark = useEditorValue((e) => e.isDark)

  return (
    <div
      className="pointer-events-none absolute top-0 left-0 origin-top-left"
      style={{ transform: `translate(${x}px, ${y}px)${r ? ` rotate(${r}rad)` : ''} scale(${z})` }}
    >
      {shapes.map((s) => (
        <HtmlShapeView
          key={s.id}
          shape={s}
          editing={s.id === editingId}
          erasing={erasing.has(s.id)}
          dark={dark}
          Component={renderers[s.type] as ComponentType<HtmlShapeProps> | undefined}
        />
      ))}
    </div>
  )
}

const HtmlShapeView = memo(function HtmlShapeView({
  shape,
  editing,
  erasing,
  dark,
  Component,
}: {
  shape: HtmlShape
  editing: boolean
  erasing: boolean
  dark: boolean
  Component: ComponentType<HtmlShapeProps> | undefined
}) {
  if (!Component) return null
  return (
    <div
      data-shape-id={shape.id}
      className="absolute"
      style={{
        left: shape.x,
        top: shape.y,
        width: shape.w,
        height: shape.h,
        opacity: (shape.style.opacity ?? 1) * (erasing ? 0.25 : 1),
        // Turned, then mirrored in its own frame (notes, images, videos and cards flip too).
        transform:
          [shape.rotation && `rotate(${shape.rotation}rad)`, (shape.flipX || shape.flipY) && `scale(${shape.flipX ? -1 : 1}, ${shape.flipY ? -1 : 1})`]
            .filter(Boolean)
            .join(' ') || undefined,
        pointerEvents: editing ? 'auto' : 'none',
        zIndex: editing ? 1 : undefined,
        // Brush-erased areas cut out, in its own frame (before turning / mirroring).
        ...erasedClip(shape),
      }}
    >
      <Component shape={shape} editing={editing} dark={dark} />
    </div>
  )
})

function erasedClip(shape: HtmlShape): CSSProperties {
  const d = shapeClipD(shape)
  if (!d) return {}
  const clip = `path(evenodd, '${d}')`
  return { clipPath: clip, WebkitClipPath: clip } as CSSProperties
}

export const HTML_TYPES: readonly ShapeType[] = ['note', 'image', 'video', 'embed', 'bookmark']
