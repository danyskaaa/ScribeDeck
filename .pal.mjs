import { DefaultColorThemePalette, STROKE_SIZES, FONT_SIZES } from 'tldraw'
for (const mode of ['lightMode','darkMode']) {
  const p = DefaultColorThemePalette[mode]
  console.log(mode, 'bg', p.background, 'text', p.text, 'solid', p.solid)
  for (const [k,v] of Object.entries(p)) if (v && typeof v === 'object' && v.solid) console.log(' ', k, v.solid, 'semi', v.semi, 'hl', v.highlight.srgb)
}
console.log('STROKE', STROKE_SIZES, 'FONT', FONT_SIZES)
