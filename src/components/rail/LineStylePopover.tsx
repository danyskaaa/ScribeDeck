import { useEditor, type DashStyle } from '../../canvas'
import { Icon, MenuRow, Popover, Section } from './primitives'
import { DASHES } from './tools'

export function LineStylePopover({ dash, onPicked }: { dash: DashStyle | null; onPicked: () => void }) {
  const editor = useEditor()
  return (
    <Popover className="w-48">
      <Section title="Line style">
        {DASHES.map((d) => (
          <MenuRow
            key={d.value}
            icon={<Icon icon={d.icon} label={d.label} />}
            label={d.label}
            active={dash === d.value}
            onClick={() => {
              editor.setStyle({ dash: d.value })
              onPicked()
            }}
          />
        ))}
      </Section>
    </Popover>
  )
}
