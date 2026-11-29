import { useEffect, useRef, type CSSProperties } from 'react'
import { RADIAL, radialItem, radialLayout, useEditor, useEditorValue } from '../canvas'
import { Icon } from './icons'

/*
 * The radial quick menu (see canvas/radial.ts): the main tools in a ring around a finger held on
 * empty canvas, floating straight over the canvas (no backdrop). Nothing follows the finger: the
 * item in its direction from the centre lights up (M3 tone, a small scale up), and a group's
 * kinds open on the outer arc in the same direction. Letting go chooses. Purely a picture: the
 * canvas tracks the finger.
 */
export function RadialMenu() {
  const editor = useEditor()
  const radial = useEditorValue((e) => e.radial)
  const toolId = useEditorValue((e) => e.toolId)
  const pickKey = radial ? `${radial.pick.item}|${radial.pick.child}` : ''
  const opened = useRef(false)

  // A small buzz when it opens and each time the finger reaches another item.
  useEffect(() => {
    if (!radial) {
      opened.current = false
      return
    }
    vibrate(opened.current ? 6 : 14)
    opened.current = true
  }, [pickKey, radial !== null]) // eslint-disable-line react-hooks/exhaustive-deps

  // Escape closes it without choosing.
  useEffect(() => {
    if (!radial) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      editor.closeRadial()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [radial !== null, editor]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!radial) return null
  const { center, pick } = radial
  const { ring, sub } = radialLayout(pick.open)
  const lit = pick.child ?? pick.item
  const label = lit ? radialItem(lit)?.label : 'Slide towards a tool'
  const outer = RADIAL.ring + RADIAL.button + 14

  return (
    <div
      data-cf-ui
      aria-hidden
      className="pointer-events-none absolute z-40"
      style={{ left: center.x, top: center.y, width: 0, height: 0 }}
    >
      {/* What the finger points at. */}
      <div
        className="absolute left-0 whitespace-nowrap rounded-full bg-[var(--color-text-1)] px-3 py-1 text-xs font-medium text-[var(--color-panel)] shadow-[var(--shadow-2)]"
        style={{ top: -(pick.open && sub.length ? RADIAL.sub + RADIAL.subButton + 36 : outer + 30), transform: 'translateX(-50%)' }}
      >
        {label}
      </div>

      {ring.map(({ item, x, y }, i) => {
        const on = pick.item === item.id
        const current = isCurrent(item.id, toolId)
        return (
          <Bubble
            key={item.id}
            x={x}
            y={y}
            r={RADIAL.button}
            on={on && !pick.child}
            parent={on && !!pick.child}
            current={current}
            delay={i * 14}
            hasKinds={!!item.children}
          >
            <Icon icon={item.icon} label="" size={22} />
          </Bubble>
        )
      })}

      {sub.map(({ item, x, y }, k) => (
        <Bubble key={`${pick.open}:${item.id}`} x={x} y={y} r={RADIAL.subButton} on={pick.child === item.id} delay={k * 18}>
          <Icon icon={item.icon} label="" size={19} />
        </Bubble>
      ))}
    </div>
  )
}

/** One round button of the menu (fades and scales in where it sits). */
function Bubble({
  x,
  y,
  r,
  on,
  parent = false,
  current = false,
  hasKinds = false,
  delay,
  children,
}: {
  x: number
  y: number
  r: number
  on: boolean
  parent?: boolean
  current?: boolean
  hasKinds?: boolean
  delay: number
  children: React.ReactNode
}) {
  return (
    <div
      data-on={on || undefined}
      className={`cf-radial-item absolute grid place-items-center
        animate-[cf-radial-in_250ms_var(--m3-emph-decel)_both]
        ${on ? '' : parent ? 'bg-[var(--color-selected-container)] text-[var(--color-on-selected-container)] shadow-[var(--shadow-2)]' : 'bg-[var(--color-panel)] text-[var(--color-text-1)] shadow-[var(--shadow-2)]'}`}
      style={
        {
          left: x - r,
          top: y - r,
          width: r * 2,
          height: r * 2,
          transform: on ? 'scale(1.15)' : 'scale(1)',
          '--cf-r': `${r}px`,
          animationDelay: `${delay}ms`,
        } as CSSProperties
      }
    >
      {children}
      {/* The tool in use now. */}
      {current && !on && <span className="absolute -bottom-0.5 size-1.5 rounded-full bg-[var(--color-selected)]" />}
      {/* Has kinds of its own (they open on the outer arc). */}
      {hasKinds && !on && !parent && <span className="absolute top-1 right-1.5 size-1 rounded-full bg-current opacity-50" />}
    </div>
  )
}

/** Is this ring item the tool in use (a group: one of its kinds)? */
function isCurrent(id: string, toolId: string) {
  if (id === 'brush') return ['draw', 'highlight', 'fill', 'laser'].includes(toolId)
  if (id === 'shapes') return toolId === 'geo' || toolId === 'line' || toolId === 'arrow'
  return id === toolId
}

function vibrate(ms: number) {
  try {
    navigator.vibrate?.(ms)
  } catch {
    /* not allowed here */
  }
}
