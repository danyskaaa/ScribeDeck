import type { ReactNode } from 'react'
import { getGeoOutline, GEO_KINDS, polylineD, type GeoKind } from '../canvas'

/*
 * The app's icon set (18 × 18, stroke = currentColor). Geo icons are generated from the same
 * outlines the canvas draws, so the icon always matches the shape you get.
 */

const P = (d: string) => <path d={d} />

const ICONS: Record<string, ReactNode> = {
  'tool-pencil': P('M4 20l1.2-4.4L16 4.8a2.1 2.1 0 013 3L8.4 18.6zM14 7l3 3'),
  // A stick of chalk, slanted, with a grainy mark under it.
  'tool-chalk': (
    <>
      {P('M6.5 16.5l9.8-9.8a2 2 0 012.8 0l.2.2a2 2 0 010 2.8l-9.8 9.8-3.6.6z')}
      {P('M14 9l2.6 2.6')}
      <g fill="currentColor" stroke="none" opacity={0.55}>
        <circle cx="3.6" cy="21" r="0.8" />
        <circle cx="6.2" cy="21.4" r="0.6" />
        <circle cx="8.6" cy="20.9" r="0.8" />
        <circle cx="11.2" cy="21.3" r="0.6" />
        <circle cx="13.6" cy="20.9" r="0.7" />
      </g>
    </>
  ),
  'tool-highlight': (
    <>
      {P('M9 15l-3-3 8.5-8.5a2 2 0 013 0l0 0a2 2 0 010 3z')}
      {P('M6 12l-2 6 4 0 1-3')}
      <path d="M3 21h18" strokeWidth={3} opacity={0.45} />
    </>
  ),
  // A pipette: rubber bulb (top right), collar, glass tube with colour in it, and a drop at the tip.
  'tool-eyedropper': (
    <>
      {P('M14.8 4.1a3 3 0 014.2 0l.9.9a3 3 0 010 4.2l-2.3 2.3-5.1-5.1z')}
      {P('M11.3 5.2l7.5 7.5')}
      {P('M16.2 10.1l-7.7 7.7a2.2 2.2 0 01-1.1.6l-2.3.5.5-2.3a2.2 2.2 0 01.6-1.1l7.7-7.7')}
      <path d="M8.3 14.9l2.8 2.8-2.6 2.6a2.2 2.2 0 01-1.1.6l-2.3.5.5-2.3a2.2 2.2 0 01.6-1.1z" fill="currentColor" stroke="none" opacity={0.45} />
      <path d="M3.4 19.2c.7.9 1.1 1.6 1.1 2.1a1.1 1.1 0 01-2.2 0c0-.5.4-1.2 1.1-2.1z" fill="currentColor" stroke="none" />
    </>
  ),
  'tool-fill': (
    <>
      {P('M11.5 3.5l7.5 7.5-6.8 6.8a2 2 0 01-2.8 0L4.2 12.6a2 2 0 010-2.8z')}
      {P('M4.6 11.6h13.8M11.5 3.5L9 1')}
      {P('M20.5 14c1 1.4 1.6 2.5 1.6 3.3a1.6 1.6 0 01-3.2 0c0-.8.6-1.9 1.6-3.3z')}
    </>
  ),
  'select-all': (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" strokeDasharray="3 2.5" />
      {P('M8.5 12.5l2.5 2.5 4.5-5')}
    </>
  ),
  duplicate: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      {P('M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3M14 11v6M11 14h6')}
    </>
  ),
  rotate: (
    <>
      {P('M20 11a8 8 0 10-2.3 5.7')}
      {P('M20 4v7h-7')}
    </>
  ),
  'align-left': P('M4 3v18M8 7h12M8 14h7'),
  'align-hcenter': P('M12 3v18M5 7h14M8 14h8'),
  'align-right': P('M20 3v18M4 7h12M9 14h7'),
  'align-top': P('M3 4h18M7 8v12M14 8v7'),
  'align-vcenter': P('M3 12h18M7 5v14M14 8v8'),
  'align-bottom': P('M3 20h18M7 4v12M14 9v7'),
  'flip-h': (
    <>
      {P('M12 3v18')}
      {P('M9 7L3 17h6zM15 7l6 10h-6z')}
    </>
  ),
  'flip-v': (
    <>
      {P('M3 12h18')}
      {P('M7 9L17 3v6zM7 15l10 6v-6z')}
    </>
  ),
  group: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" strokeDasharray="3 2.5" />
      <rect x="6.5" y="6.5" width="6" height="6" rx="1" />
      <circle cx="14.5" cy="14.5" r="3" />
    </>
  ),
  ungroup: (
    <>
      <rect x="3" y="3" width="8" height="8" rx="1.5" />
      <circle cx="16.5" cy="16.5" r="4" />
      {P('M14 4h6v6M10 20H4v-6')}
    </>
  ),
  'tool-laser': (
    <>
      {P('M4 20L14 10')}
      <circle cx="17" cy="7" r="3" />
      {P('M17 1.5v1.5M22.5 7H21M21 3l-1 1M13 3l1 1')}
    </>
  ),
  'tool-select': P('M5 3.5l13 6.2-5.6 1.7-2.4 5.6zM12.6 11.6l5 5'),
  mic: (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      {P('M5.5 11a6.5 6.5 0 0013 0M12 17.5V21M8.5 21h7')}
    </>
  ),
  keyboard: (
    <>
      <rect x="2.5" y="6" width="19" height="12" rx="2.5" />
      {P('M6 10h.01M9.3 10h.01M12.6 10h.01M15.9 10h.01M18 10h.01M6 13.5h.01M18 13.5h.01M9 14.2h6')}
    </>
  ),
  'tool-eraser': P('M8.5 20H20M4.6 15.4l9.9-9.9a2 2 0 012.8 0l2.2 2.2a2 2 0 010 2.8L12 18.1a4 4 0 01-5.7 0l-1.7-1.6a.8.8 0 010-1.1zM9 11l5 5'),
  'tool-arrow': P('M5 19L19 5M10 5h9v9'),
  'tool-line': P('M5 19L19 5'),
  'tool-note': P('M5 4h14v10l-6 6H5zM13 20v-6h6'),
  'tool-text': P('M5 6V4h14v2M12 4v16M9 20h6'),
  'tool-media': (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      {P('M21 16l-5-5-9 9')}
    </>
  ),
  'dash-draw': P('M3 13c2-3 3.5-3.5 5-1.5s3 2.5 5 0 3.5-3 5-1 2 1.5 3 1'),
  'dash-solid': P('M3 12h18'),
  'dash-dashed': P('M3 12h4M10 12h4M17 12h4'),
  'dash-dotted': (
    <g strokeWidth={3}>
      {P('M4 12h.01M9.3 12h.01M14.6 12h.01M20 12h.01')}
    </g>
  ),
  'fill-none': <rect x="4" y="4" width="16" height="16" rx="2" />,
  'fill-semi': <rect x="4" y="4" width="16" height="16" rx="2" fill="currentColor" fillOpacity={0.3} />,
  'fill-solid': <rect x="4" y="4" width="16" height="16" rx="2" fill="currentColor" />,
  'fill-pattern': (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      {P('M4 12l8-8M4 20L20 4M12 20l8-8')}
    </>
  ),
  cut: (
    <>
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      {P('M8.6 7.6L20 18M8.6 16.4L20 6')}
    </>
  ),
  copy: (
    <>
      <rect x="8" y="8" width="12" height="12" rx="2" />
      {P('M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2')}
    </>
  ),
  paste: (
    <>
      <rect x="5" y="4" width="14" height="17" rx="2" />
      <rect x="9" y="2.5" width="6" height="3.5" rx="1" />
    </>
  ),
  undo: P('M9 14L4 9l5-5M4 9h10.5a5.5 5.5 0 010 11H11'),
  redo: P('M15 14l5-5-5-5M20 9H9.5a5.5 5.5 0 000 11H13'),
  'cross-2': P('M6 6l12 12M18 6L6 18'),
  plus: P('M12 5v14M5 12h14'),
  edit: P('M4 20h4L19 9a2.8 2.8 0 00-4-4L4 16zM13.5 6.5l4 4'),
  // Layers: the filled square moves up / down through the stack.
  'layer-forward': (
    <>
      <rect x="4" y="9" width="11" height="11" rx="2" strokeDasharray="2.5 2.5" />
      <rect x="9" y="4" width="11" height="11" rx="2" fill="currentColor" fillOpacity={0.35} />
    </>
  ),
  'layer-backward': (
    <>
      <rect x="9" y="4" width="11" height="11" rx="2" fill="currentColor" fillOpacity={0.35} />
      <rect x="4" y="9" width="11" height="11" rx="2" fill="var(--color-panel)" />
    </>
  ),
  'layer-front': (
    <>
      {P('M12 3v8M8.5 6.5L12 3l3.5 3.5')}
      <rect x="5" y="13" width="14" height="8" rx="2" fill="currentColor" fillOpacity={0.35} />
    </>
  ),
  'layer-back': (
    <>
      <rect x="5" y="3" width="14" height="8" rx="2" />
      {P('M12 21v-8M8.5 17.5L12 21l3.5-3.5')}
    </>
  ),
  trash: P('M4 7h16M10 11v6M14 11v6M5 7l1 12a2 2 0 002 2h8a2 2 0 002-2l1-12M9 7V4h6v3'),
  // Boolean operations: a back square (4,4–15,15) and a front one (9,9–20,20); the result filled.
  'bool-weld': <path d="M4 4h11v5h5v11H9v-5H4z" fill="currentColor" fillOpacity={0.35} />,
  'bool-back-minus-front': (
    <>
      <path d="M4 4h11v5H9v6H4z" fill="currentColor" fillOpacity={0.35} />
      <path d="M9 9h11v11H9z" strokeDasharray="2 2" strokeWidth={1.2} />
    </>
  ),
  'bool-front-minus-back': (
    <>
      <path d="M4 4h11v11H4z" strokeDasharray="2 2" strokeWidth={1.2} />
      <path d="M15 9h5v11H9v-5h6z" fill="currentColor" fillOpacity={0.35} />
    </>
  ),
  'bool-intersect': (
    <>
      <path d="M4 4h11v11H4zM9 9h11v11H9z" strokeDasharray="2 2" strokeWidth={1.2} />
      <path d="M9 9h6v6H9z" fill="currentColor" fillOpacity={0.55} />
    </>
  ),
  'bool-exclude': <path d="M4 4h11v11H4zM9 9h11v11H9z" fill="currentColor" fillOpacity={0.35} fillRule="evenodd" />,
}

for (const geo of GEO_KINDS) ICONS[`geo-${geo}`] = <GeoGlyph geo={geo} />

function GeoGlyph({ geo }: { geo: GeoKind }) {
  const tall = geo === 'arrow-up' || geo === 'arrow-down'
  const wide = geo === 'oval' || geo === 'arrow-left' || geo === 'arrow-right' || geo.startsWith('rhombus') || geo === 'trapezoid'
  const w = wide ? 18 : tall ? 12 : 16
  const h = tall ? 18 : wide ? 12 : 16
  const ox = (24 - w) / 2
  const oy = (24 - h) / 2
  const { outline, extras } = getGeoOutline(geo, w, h)
  return <path d={polylineD(outline, true, ox, oy) + extras.map((e) => polylineD(e, false, ox, oy)).join('')} />
}

export function Icon({ icon, label, size = 18 }: { icon: string; label: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      role="img"
      aria-label={label}
    >
      {ICONS[icon] ?? <circle cx="12" cy="12" r="3" />}
    </svg>
  )
}
