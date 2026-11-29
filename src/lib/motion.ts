/**
 * M3 motion tokens for JS-driven animation (Web Animations API, inline transitions), where
 * CSS custom properties can't be used as an `easing`. Keep these in step with the --m3-*
 * motion tokens in index.css.
 */

/** Emphasized: containers, things that move across the screen, shape morphs. */
export const EMPHASIZED = 'cubic-bezier(0.2, 0, 0, 1)'
/** Emphasized decelerate: something entering (it arrives and settles). */
export const EMPHASIZED_DECELERATE = 'cubic-bezier(0.05, 0.7, 0.1, 1)'
/** Emphasized accelerate: something leaving. */
export const EMPHASIZED_ACCELERATE = 'cubic-bezier(0.3, 0, 0.8, 0.15)'
/** Standard: colours and small, utilitarian changes. */
export const STANDARD = 'cubic-bezier(0.2, 0, 0, 1)'

/** Whether the user asked for reduced motion (checked live, so a settings change applies at once). */
export const prefersReducedMotion = (): boolean => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
