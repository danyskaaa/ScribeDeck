import { memo } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

const remarkPlugins = [remarkGfm]

// Links open in a new tab. Raw HTML is never rendered (react-markdown escapes it),
// and unsafe URLs such as javascript: are removed by the default urlTransform.
const components: Components = {
  a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noopener noreferrer" />,
}

/**
 * Renders GitHub-flavoured Markdown: **bold**, *italic*, ~~strike~~, `code`, headings,
 * bullet/numbered lists, - [ ] checklists, > quotes, tables and links.
 */
export const NoteMarkdown = memo(function NoteMarkdown({ text }: { text: string }) {
  return (
    <div className="cf-md">
      <Markdown remarkPlugins={remarkPlugins} components={components}>
        {text}
      </Markdown>
    </div>
  )
})
