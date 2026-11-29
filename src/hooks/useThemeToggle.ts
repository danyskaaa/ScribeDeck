import { useCallback, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { EMPHASIZED, prefersReducedMotion } from '../lib/motion'

/**
 * Light/dark theme. The choice is saved per device; until the user picks one, it follows the
 * system setting. Applied as the `dark` class on <html>, which switches the CSS variables the
 * whole UI and canvas background use, and handed straight to the canvas engine (onThemeChange),
 * in the same step, so nothing switches a frame later than the rest.
 *
 * Switching animates, the whole window at once, where the WebView has View Transitions:
 *  - from the theme button: a circular reveal (as in Telegram / Android): the new look spreads
 *    out from the button's centre over the old one in a growing circle (480 ms, M3 emphasized
 *    easing), the old look staying still underneath;
 *  - otherwise (the system switched): the two crossfade (300 ms);
 *  in both, UI, canvas, stickers and text and the paper's grid switch inside the transition's
 *  update, together (the canvas draws synchronously, React commits synchronously), and every
 *  element's own colour transition is off meanwhile, so nothing fades twice or lags;
 *  - elsewhere, colours alone transition (index.css: .cf-theme-anim; the paper's colour tokens
 *    are registered so they interpolate too) and the canvas crossfades from a snapshot of
 *    itself.
 * With reduced motion asked for: that colour transition, no wave.
 */
const KEY = 'conceptflow:theme'
const listeners = new Set<() => void>()
const media = window.matchMedia?.('(prefers-color-scheme: dark)')

function readChoice(): 'light' | 'dark' | null {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : null
  } catch {
    return null
  }
}

let isDark = (readChoice() ?? (media?.matches ? 'dark' : 'light')) === 'dark'

/** The canvas engine (and anything else drawing with JS colours): told in the same step. */
const themeSubscribers = new Set<(dark: boolean) => void>()
export function onThemeChange(fn: (dark: boolean) => void): () => void {
  themeSubscribers.add(fn)
  fn(isDark)
  return () => themeSubscribers.delete(fn)
}

/** The theme transition's length (ms) and easing: M3 emphasized. The circular reveal's length. */
export const THEME_MS = 300
export const REVEAL_MS = 480
export const THEME_EASE = EMPHASIZED

function apply() {
  for (const fn of themeSubscribers) fn(isDark)
  document.documentElement.classList.toggle('dark', isDark)
  document.documentElement.style.colorScheme = isDark ? 'dark' : 'light'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', isDark ? '#101011' : '#f9fafb')
  for (const l of listeners) l()
}
apply()

const reducedMotion = prefersReducedMotion

/** The radius (px) a circle at (x, y) needs to cover the whole window. */
export const revealRadius = (x: number, y: number, w: number, h: number) => Math.hypot(Math.max(x, w - x), Math.max(y, h - y))

type ViewTransition = { ready: Promise<void>; finished: Promise<void> }

/** Switch to `dark`, animated (see the top); `origin`: where the reveal starts (the button's centre). */
function switchTheme(dark: boolean, origin?: { x: number; y: number }) {
  if (dark === isDark) return
  const root = document.documentElement
  const run = () => {
    isDark = dark
    // Everything in the new look before the new snapshot: React's updates committed now.
    flushSync(() => apply())
  }
  const doc = document as Document & { startViewTransition?: (update: () => void) => ViewTransition }
  // Reduced motion: no wave, the plain colour transition below.
  if (typeof doc.startViewTransition === 'function' && !reducedMotion()) {
    try {
      // Per-element transitions off for the whole switch: the new look is captured settled.
      root.classList.add('cf-theme-switching')
      if (origin) root.classList.add('cf-theme-reveal')
      const vt = doc.startViewTransition(run)
      if (origin) {
        const r = revealRadius(origin.x, origin.y, window.innerWidth, window.innerHeight)
        const at = `${origin.x}px ${origin.y}px`
        vt.ready
          .then(() =>
            root.animate(
              { clipPath: [`circle(0px at ${at})`, `circle(${r}px at ${at})`] },
              { duration: REVEAL_MS, easing: THEME_EASE, pseudoElement: '::view-transition-new(root)' },
            ),
          )
          .catch(() => {})
      }
      void vt.finished.finally(() => root.classList.remove('cf-theme-switching', 'cf-theme-reveal'))
      return
    } catch {
      root.classList.remove('cf-theme-switching', 'cf-theme-reveal')
      /* fall through to the fallback */
    }
  }
  // Fallback (no View Transitions, or reduced motion): colour transitions, and the canvas
  // crossfading from a snapshot of itself, 300 ms.
  const snapshots = snapshotCanvases()
  root.classList.add('cf-theme-anim')
  run()
  clearTimeout(animTimer)
  animTimer = setTimeout(() => root.classList.remove('cf-theme-anim'), THEME_MS + 40)
  requestAnimationFrame(() => {
    for (const c of snapshots) {
      c.style.transition = `opacity ${THEME_MS}ms ${THEME_EASE}`
      c.style.opacity = '0'
      setTimeout(() => c.remove(), THEME_MS + 40)
    }
  })
}
let animTimer: ReturnType<typeof setTimeout> | undefined

/** Copies of the canvas's bitmaps laid exactly over them, to fade out over the new theme. */
function snapshotCanvases(): HTMLCanvasElement[] {
  const out: HTMLCanvasElement[] = []
  for (const src of document.querySelectorAll<HTMLCanvasElement>('canvas')) {
    const r = src.getBoundingClientRect()
    if (!r.width || !r.height || !src.width || !src.height) continue
    const c = document.createElement('canvas')
    c.width = src.width
    c.height = src.height
    const g = c.getContext('2d')
    if (!g) continue
    try {
      g.drawImage(src, 0, 0)
    } catch {
      continue
    }
    Object.assign(c.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, pointerEvents: 'none', zIndex: '5', willChange: 'opacity' })
    src.parentElement?.appendChild(c)
    out.push(c)
  }
  return out
}

media?.addEventListener('change', (e) => {
  if (readChoice() !== null) return
  switchTheme(e.matches)
})

export function useThemeToggle() {
  const dark = useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => isDark,
  )
  /** Switch theme; `origin` (screen px, e.g. the theme button's centre): the reveal starts there. */
  const toggle = useCallback((origin?: { x: number; y: number }) => {
    const next = !isDark
    try {
      localStorage.setItem(KEY, next ? 'dark' : 'light')
    } catch {
      // ignore
    }
    switchTheme(next, origin)
  }, [])
  return { isDark: dark, toggle }
}
