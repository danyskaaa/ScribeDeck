import { useEditor, type FillStyle, type GeoKind } from '../../canvas'
import { Icon, Popover, RailButton, Section } from './primitives'
import { FILLS, GEO_SHAPES } from './tools'
import { PillSegmented } from '../PillSegmented'

/** Every geometric shape, plus the line tool and fill styles. Columns have a fixed width. */
export function ShapesPopover({
  toolId,
  geo,
  fill,
  onPicked,
}: {
  toolId: string
  geo: GeoKind
  fill: FillStyle | null
  onPicked: () => void
}) {
  const editor = useEditor()
  return (
    <Popover>
      <Section title="Shapes">
        <div className="grid grid-cols-[repeat(5,2.25rem)] gap-1.5">
          {GEO_SHAPES.map((s) => (
            <RailButton
              key={s.geo}
              label={s.label}
              active={toolId === 'geo' && geo === s.geo}
              onClick={() => {
                editor.setGeo(s.geo)
                editor.setTool('geo')
                onPicked()
              }}
            >
              <Icon icon={`geo-${s.geo}`} label={s.label} />
            </RailButton>
          ))}
        </div>
      </Section>

      <div className="mt-3 flex flex-wrap items-start gap-4">
        <Section title="Line">
          <RailButton
            label="Line — L"
            active={toolId === 'line'}
            onClick={() => {
              editor.setTool('line')
              onPicked()
            }}
          >
            <Icon icon="tool-line" label="Line" />
          </RailButton>
        </Section>
        {/* Same row as "Line": no stacked-section margin, so both line up. */}
        <Section title="Fill" className="mt-0!">
          <PillSegmented
            label="Fill"
            className="w-[10.5rem]"
            height="h-8"
            value={fill}
            onPick={(v) => editor.setStyle({ fill: v })}
            options={FILLS.map((f) => ({ value: f.value, label: f.label, icon: <Icon icon={f.icon} label="" /> }))}
          />
        </Section>
      </div>
    </Popover>
  )
}
