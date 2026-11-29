import { useEditor, useEditorValue } from '../../canvas'
import { Icon, MenuRow, Popover, Section } from './primitives'
import { BRUSH_TOOLS, brushEntry } from './tools'

export function BrushPopover({ toolId, onPicked }: { toolId: string; onPicked: (id: string) => void }) {
  const editor = useEditor()
  const penKind = useEditorValue((e) => e.penKind)
  const current = brushEntry(toolId, penKind)?.id
  return (
    <Popover className="w-52">
      <Section title="Brushes">
        {BRUSH_TOOLS.map((t) => (
          <MenuRow
            key={t.id}
            icon={<Icon icon={t.icon} label={t.label} />}
            label={t.label}
            // Keyboard shortcuts stay in the tooltip: on a tablet a lone letter is just clutter.
            title={`${t.label} (${t.kbd})`}
            active={current === t.id}
            onClick={() => {
              editor.chooseBrush(t.id)
              onPicked(t.tool)
            }}
          />
        ))}
      </Section>
    </Popover>
  )
}
