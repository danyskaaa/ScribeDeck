import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { applyShrink, DEFAULT_PIN_COLOR, fontFamilyFor, noteAlign, noteFontCap, paperMarks, TEXT_BOX_PADDING, textBoxColor, mix, notePin, noteSwatchOf, useEditor, type HtmlShapeProps, type HtmlShapeRenderers, type LinkShape, type MediaShape, type NoteShape } from '../canvas'
import { NoteMarkdown } from './NoteMarkdown'

/*
 * How each HTML shape looks. The engine positions them; these only fill their box. While not
 * being edited they receive no pointer input (the canvas above handles select/move/resize);
 * double-tap one to type in it or interact with it.
 */

/** Per-note text formatting (the size is automatic, see fitFont). */
const noteTextStyle = (shape: NoteShape): CSSProperties => ({
  // A text box has only a hairline of padding (see TEXT_BOX_PADDING).
  ...(shape.bare ? { padding: TEXT_BOX_PADDING } : {}),
  fontFamily: fontFamilyFor(shape.font),
  fontWeight: shape.bold ? 700 : undefined,
  fontStyle: shape.italic ? 'italic' : undefined,
  textDecoration: [shape.underline && 'underline', shape.strike && 'line-through'].filter(Boolean).join(' ') || undefined,
})

const MIN_FONT = 8

/**
 * Auto-size: the largest font size (up to `max`) at which `el`'s content fits `box` (binary
 * search on real layout, so Markdown headings, lists and the chosen font are all accounted
 * for), then shrunk by the user's proportion `scale` when it's below 1 (see fittedCap).
 */
function fitFont(el: HTMLElement, box: HTMLElement, max: number, scale = 1) {
  const cs = getComputedStyle(box)
  const availH = box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
  const availW = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
  const fits = (px: number) => {
    el.style.fontSize = `${px}px`
    const h = el === box ? el.scrollHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) : el.scrollHeight
    const w = el === box ? el.scrollWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) : el.scrollWidth
    return h <= availH + 0.5 && w <= availW + 0.5
  }
  let lo = MIN_FONT
  let hi = Math.max(MIN_FONT, max)
  if (fits(hi)) lo = hi
  else if (fits(lo))
    for (let i = 0; i < 12 && hi - lo > 0.5; i++) {
      const mid = (lo + hi) / 2
      if (fits(mid)) lo = mid
      else hi = mid
    }
  const size = applyShrink(lo, scale)
  el.style.fontSize = `${size}px`
  return size
}

/** Re-run when web fonts finish loading (a handwritten font changes the text's size). */
function useFontsVersion() {
  const [v, setV] = useState(0)
  useEffect(() => {
    const fonts = document.fonts
    if (!fonts) return
    const bump = () => setV((x) => x + 1)
    fonts.addEventListener('loadingdone', bump)
    return () => fonts.removeEventListener('loadingdone', bump)
  }, [])
  return v
}

/** Size cap for a note's text: follows the note's size and the "text size" proportion. */
const maxFontFor = (shape: NoteShape) => noteFontCap(shape)

/**
 * Sticky note. Text is always centred, and its size follows the note: it grows to fill the
 * note and shrinks as more text is added (no manual size).
 */
function NoteView({ shape, editing, dark }: HtmlShapeProps<NoteShape>) {
  if (shape.bare) return <TextBoxView shape={shape} editing={editing} dark={dark} />
  return <StickerView shape={shape} editing={editing} dark={dark} />
}

/**
 * Text box: a sticker's text without the sticker (no paper, pin or shadow). Its text starts at
 * the top left, wraps to the frame and is sized to fill it, following the frame when it's resized.
 */
function TextBoxView({ shape, editing, dark }: HtmlShapeProps<NoteShape>) {
  const editor = useEditor()
  const bodyRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const fontsVersion = useFontsVersion()
  useLayoutEffect(() => {
    if (editing || !bodyRef.current || !textRef.current || !shape.text.trim()) return
    fitFont(textRef.current, bodyRef.current, maxFontFor(shape), shape.textScale)
  }, [editing, shape, fontsVersion])
  return (
    <div className="cf-note cf-note--bare size-full" style={{ color: textBoxColor(shape, dark, editor.customColors) }}>
      {editing ? (
        <NoteEditor shape={shape} />
      ) : (
        <div ref={bodyRef} className="cf-note__body" style={{ ...noteTextStyle(shape), textAlign: noteAlign(shape) }}>
          {shape.text.trim() ? (
            <div ref={textRef} className="cf-note__fit">
              <NoteMarkdown text={shape.text} />
            </div>
          ) : (
            <p className="cf-note__placeholder">Text</p>
          )}
        </div>
      )}
    </div>
  )
}

/** Text lined up left, centred or right (the sticker's body is a centring flex box). */
const alignStyle = (shape: NoteShape): CSSProperties => {
  const a = noteAlign(shape)
  return { textAlign: a, justifyContent: a === 'left' ? 'flex-start' : a === 'right' ? 'flex-end' : 'center' }
}

/** The sticker's paper texture (ruled, squared or dotted), faint, in its text colour. */
function PaperTexture({ shape, color }: { shape: NoteShape; color: string }) {
  if (!shape.paperPattern) return null
  const { lines, dots } = paperMarks(shape.paperPattern, shape.w, shape.h)
  return (
    <svg aria-hidden className="pointer-events-none absolute inset-0" width={shape.w} height={shape.h} style={{ opacity: 0.16 * (shape.paperOpacity ?? 1) }}>
      {lines.map(([x0, y0, x1, y1], i) => (
        <line key={`l${i}`} x1={x0} y1={y0} x2={x1} y2={y1} stroke={color} strokeWidth={1} />
      ))}
      {dots.map(([x, y], i) => (
        <circle key={`d${i}`} cx={x} cy={y} r={1.4} fill={color} />
      ))}
    </svg>
  )
}

function StickerView({ shape, editing }: HtmlShapeProps<NoteShape>) {
  const swatch = noteSwatchOf(shape)
  const paper = Math.min(1, Math.max(0, shape.paperOpacity ?? 1))
  const bodyRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLDivElement>(null)
  const fontsVersion = useFontsVersion()

  useLayoutEffect(() => {
    if (editing || !bodyRef.current || !textRef.current || !shape.text.trim()) return
    fitFont(textRef.current, bodyRef.current, maxFontFor(shape), shape.textScale)
  }, [editing, shape, fontsVersion])

  return (
    <div
      className="cf-note size-full"
      // The paper (colour, sheen, shadow, texture) at its own opacity; the text keeps its own.
      style={
        {
          '--paper-a': paper,
          backgroundColor: paper >= 1 ? swatch.fill : `color-mix(in srgb, ${swatch.fill} ${paper * 100}%, transparent)`,
          color: shape.textColor ?? swatch.text,
        } as CSSProperties
      }
    >
      <PaperTexture shape={shape} color={shape.textColor ?? swatch.text} />
      {!shape.noPin && (shape.pinOpacity ?? 1) > 0 && (
        <PushPin w={shape.w} h={shape.h} color={shape.pinColor ?? DEFAULT_PIN_COLOR} at={shape.pinAt} opacity={shape.pinOpacity ?? 1} />
      )}
      {editing ? (
        <NoteEditor shape={shape} />
      ) : (
        <div ref={bodyRef} className="cf-note__body cf-note__body--centered" style={{ ...noteTextStyle(shape), ...alignStyle(shape) }}>
          {shape.text.trim() ? (
            <div ref={textRef} className="cf-note__fit">
              <NoteMarkdown text={shape.text} />
            </div>
          ) : (
            <p className="cf-note__placeholder">Double-tap to write…</p>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * The push-pin holding a sticker to the board: a glossy round head (lit from the top left),
 * the shadow it casts on the paper, and the small dent the paper makes around it.
 */
function PushPin({ w, h, color, at, opacity = 1 }: { w: number; h: number; color: string; at?: 'left' | 'right'; opacity?: number }) {
  const { cx, cy, r } = notePin(w, h, at)
  const id = `pin-${color.replace('#', '')}`
  const size = r * 3.2
  return (
    <svg
      aria-hidden
      className="cf-note__pin"
      width={size}
      height={size}
      viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`}
      style={{ left: cx - size / 2, top: cy - size / 2, opacity }}
    >
      <defs>
        <radialGradient id={id} cx="35%" cy="30%" r="75%">
          <stop offset="0%" stopColor={mix(color, '#ffffff', 0.5)} />
          <stop offset="55%" stopColor={color} />
          <stop offset="100%" stopColor={mix(color, '#000000', 0.38)} />
        </radialGradient>
        <filter id={`${id}-blur`} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation={r * 0.22} />
        </filter>
      </defs>
      {/* Paper puckered around the needle, and the pin's shadow on it. */}
      <circle r={r * 1.35} fill="#000" opacity={0.05} />
      <ellipse cx={r * 0.38} cy={r * 0.5} rx={r} ry={r * 0.9} fill="#000" opacity={0.28} filter={`url(#${id}-blur)`} />
      <circle r={r} fill={`url(#${id})`} />
      <circle r={r - r * 0.06} fill="none" stroke="#000" strokeOpacity={0.22} strokeWidth={r * 0.12} />
      <ellipse cx={-r * 0.32} cy={-r * 0.36} rx={r * 0.38} ry={r * 0.24} fill="#fff" opacity={0.6} transform={`rotate(-28 ${-r * 0.32} ${-r * 0.36})`} />
    </svg>
  )
}

function NoteEditor({ shape }: { shape: NoteShape }) {
  const editor = useEditor()
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])

  // Same auto-size while typing; a sticker's text stays vertically centred (a text box's at the top).
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.paddingTop = ''
    fitFont(el, el, maxFontFor(shape), shape.textScale)
    if (shape.bare) return
    const base = parseFloat(getComputedStyle(el).paddingTop)
    const spare = el.clientHeight - el.scrollHeight
    if (spare > 0) el.style.paddingTop = `${base + spare / 2}px`
  }, [shape])

  return (
    <textarea
      ref={ref}
      className="cf-note__body cf-note__editor"
      // (Lined up as chosen; see alignStyle.)
      style={{ ...noteTextStyle(shape), textAlign: noteAlign(shape) }}
      value={shape.text}
      spellCheck
      placeholder={shape.bare ? 'Text' : 'Type here…'}
      onChange={(e) => editor.updateText(e.target.value)}
      onKeyDown={(e) => {
        // Escape or Ctrl/⌘+Enter finishes editing; every other key stays in the textarea.
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
          e.preventDefault()
          editor.stopEditing()
        }
      }}
      onWheel={(e) => {
        if (e.currentTarget.scrollHeight > e.currentTarget.clientHeight) e.stopPropagation()
      }}
    />
  )
}

function ImageView({ shape }: HtmlShapeProps<MediaShape>) {
  return <img src={shape.src} alt="" draggable={false} className="size-full select-none object-fill" />
}

function VideoView({ shape, editing }: HtmlShapeProps<MediaShape>) {
  const ref = useRef<HTMLVideoElement>(null)
  // Leaving the video (tap elsewhere) pauses it.
  useEffect(() => {
    if (!editing) ref.current?.pause()
  }, [editing])
  return (
    <video
      ref={ref}
      src={shape.src}
      controls={editing}
      playsInline
      preload="metadata"
      className="size-full rounded-lg bg-black object-contain"
    />
  )
}

function EmbedView({ shape, editing }: HtmlShapeProps<LinkShape>) {
  return (
    <div className="relative size-full overflow-hidden rounded-lg bg-black shadow-[var(--shadow-2)]">
      <iframe
        src={shape.embedUrl}
        title={shape.url}
        className="size-full border-0"
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-popups allow-presentation allow-forms"
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write"
        allowFullScreen
      />
      {!editing && <div className="absolute inset-0" aria-hidden />}
    </div>
  )
}

function BookmarkView({ shape, editing }: HtmlShapeProps<LinkShape>) {
  let host = shape.url
  try {
    host = new URL(shape.url).hostname.replace(/^www\./, '')
  } catch {
    // keep the raw URL
  }
  return (
    <div className="flex size-full flex-col justify-center gap-0.5 overflow-hidden rounded-lg border border-[var(--color-divider)] bg-[var(--color-panel)] px-3.5 text-[var(--color-text-1)] shadow-[var(--shadow-1)]">
      <div className="truncate text-sm font-semibold">{host}</div>
      <div className="truncate text-xs text-[var(--color-text-3)]">{shape.url}</div>
      {editing && (
        <a
          href={shape.url}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1 self-start rounded-md bg-[var(--color-selected)] px-2 py-0.5 text-xs font-semibold text-[var(--color-selected-contrast)]"
        >
          Open link
        </a>
      )}
    </div>
  )
}

export const HTML_SHAPES: HtmlShapeRenderers = {
  note: NoteView,
  image: ImageView,
  video: VideoView,
  embed: EmbedView,
  bookmark: BookmarkView,
}
