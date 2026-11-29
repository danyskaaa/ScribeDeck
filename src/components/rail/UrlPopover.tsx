import { useEffect, useRef, useState } from 'react'
import { insertUrl, normalizeUrl, useEditor } from '../../canvas'
import { Popover, Section } from './primitives'

/**
 * Add content from a link, in the spirit of Freeform's "insert link". Supported sites
 * (YouTube, Vimeo, Loom, Figma, Google Maps, CodePen, Spotify) become live embeds and anything
 * else a link card, placed in the centre of the view. Double-tap an embed to use it.
 */
export function UrlPopover({ onDone }: { onDone: () => void }) {
  const editor = useEditor()
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const insert = (text = value) => {
    const url = normalizeUrl(text)
    if (!url) return setError('That doesn’t look like a web link.')
    insertUrl(editor, url)
    onDone()
  }

  const pasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText()
      setValue(text.trim())
      setError(null)
      if (normalizeUrl(text)) insert(text)
    } catch {
      setError('Clipboard access was blocked. Paste into the field instead.')
      inputRef.current?.focus()
    }
  }

  return (
    <Popover className="w-72">
      <Section title="Add from link">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            insert()
          }}
          className="flex gap-1.5"
        >
          <input
            ref={inputRef}
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://…"
            value={value}
            onChange={(e) => {
              setValue(e.target.value)
              setError(null)
            }}
            onKeyDown={(e) => {
              // Keep keys away from canvas shortcuts, but let Esc close the popover.
              if (e.key !== 'Escape') e.stopPropagation()
            }}
            className="h-9 min-w-0 flex-1 rounded-lg bg-[var(--color-muted-1)] px-2.5 text-sm outline-none
              focus:ring-2 focus:ring-[var(--color-selected)]"
          />
          <button
            type="submit"
            disabled={!value.trim()}
            className="h-9 rounded-lg px-3 text-sm font-semibold transition-opacity
              bg-[var(--color-selected)] text-[var(--color-selected-contrast)] disabled:opacity-40"
          >
            Add
          </button>
        </form>
        <button
          type="button"
          onClick={pasteFromClipboard}
          className="mt-1.5 w-full rounded-lg py-1.5 text-xs font-medium transition-colors
            bg-[var(--color-muted-1)]"
        >
          Paste link from clipboard
        </button>
        {error && <p className="mt-1.5 text-xs text-[var(--color-warn)]">{error}</p>}
        <p className="mt-2 text-[11px] leading-snug text-[var(--color-text-3)]">
          YouTube, Vimeo, Figma, Maps, CodePen and Spotify become live embeds (double-tap to use); other links become cards.
        </p>
      </Section>
    </Popover>
  )
}

export function LinkIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  )
}
