import { useEditor, useEditorValue } from '../canvas'
import { PillSlider } from './PillSlider'

/**
 * Transparency of the selected object(s), 0–100 %: the whole object, and for shapes the
 * outline (Line) and the fill (Fill) each on their own, e.g. a solid border with a see-through
 * fill. Applies to the selection only (not to new shapes); a whole slider drag is one undo step.
 */
export function OpacityRow() {
  const editor = useEditor()
  // The selection's shared opacity; mixed selections show the first one's.
  const opacity = useEditorValue((e) => e.getSelectedShapes()[0]?.style.opacity ?? 1)
  const line = useEditorValue((e) => {
    const t = e.partOpacityTargets('line')
    return t.length ? (t[0].lineOpacity ?? 1) : null
  })
  const fill = useEditorValue((e) => {
    const t = e.partOpacityTargets('fill')
    return t.length ? (t[0].fillOpacity ?? 1) : null
  })
  const parts = line !== null || fill !== null
  return (
    <div className="flex flex-col gap-1">
      <Slider label={parts ? 'Object' : 'Opacity'} title="Opacity" value={opacity} onChange={(v) => editor.setSelectionOpacity(v, 'selection-opacity')} />
      {line !== null && (
        <Slider label="Line" title="Outline opacity" value={line} onChange={(v) => editor.setSelectionPartOpacity('line', v, 'line-opacity')} />
      )}
      {fill !== null && (
        <Slider label="Fill" title="Fill opacity" value={fill} onChange={(v) => editor.setSelectionPartOpacity('fill', v, 'fill-opacity')} />
      )}
    </div>
  )
}

function Slider({ label, title, value, onChange }: { label: string; title: string; value: number; onChange: (v: number) => void }) {
  const pct = Math.round(value * 100)
  return (
    <label className="flex items-center gap-1.5 text-xs" title={title}>
      <span className="w-12 shrink-0 text-[10px] font-medium uppercase tracking-wide text-[var(--color-text-3)]">{label}</span>
      <PillSlider className="flex-1" min={0} max={100} value={pct} display={String(pct)} widest="100" unit="%" label={title} onChange={(v) => onChange(v / 100)} />
    </label>
  )
}
