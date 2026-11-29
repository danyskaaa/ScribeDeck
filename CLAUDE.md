# Project Context & Design System: Infinite Canvas App (Google & Material 3 Expressive)

## Product Domain
- **ScribeDeck** (formerly ConceptFlow; Android `applicationId` `com.danyskaaa.scribedeck`, Java `namespace` still `app.conceptflow`). Storage keys (`conceptflow:*`, IndexedDB `conceptflow`) and the `.conceptflow` project-file format keep the old name on purpose so saved data and files still open.
- This project is a collaborative/personal **infinite canvas whiteboard & handwriting note-taking web app** (inspired by Apple Freeform), designed with **Google Design Language** and **Material 3 Expressive** aesthetics.
- Core capabilities include an infinite pannable/zoomable canvas, responsive stylus/pen drawing, snap-to-grid alignment, movable/resizable cards or sticky notes, shapes, and crisp theme transitions.

## Core Aesthetic: Google & Material 3 Expressive
- Build energetic, tactile, human-centered UIs inspired by modern Google apps (Google Keep, NotebookLM, Material 3 Expressive)—never flat, boxy, or generic boilerplate templates.
- Keep the canvas itself clean, calm, and distraction-free; focus expressive styling on floating toolbars, active tool states, selection handles, and primary actions.
- Prioritize clarity, low visual clutter, and effortless touch/stylus ergonomics on tablets, phones, and desktops.

## Color, Surface & Theme System
- Define all colors via semantic CSS custom properties (`--md-sys-color-primary`, `--md-sys-color-secondary`, `--md-sys-color-tertiary`, tonal surface levels `surface-container-lowest` to `surface-container-highest`, and outline tokens).
- Use tonal surface layering and soft elevation for floating toolbars, inspector pills, and canvas cards instead of heavy dark drop shadows.
- Support smooth, cohesive light and dark themes using the **View Transitions API** (`document.startViewTransition` with radial/circular wave reveal where appropriate, plus graceful fallback).
- Ensure canvas grid dots/lines stay subtle and legible in both light and dark modes without competing with user strokes or cards.

## Motion, Physics & Micro-Interactions
- Use spring-like physics and expressive easing curves for UI controls, tool switching, toolbar expansion/collapse, and card snapping—avoid stiff linear jumps.
- Morph shapes/radii purposefully on active states (e.g., pill-to-rounded-square transitions on selected tools, tactile press scale feedback).
- Keep canvas pan, pinch-zoom, and stroke rendering hardware-accelerated (`transform: translate3d(...) scale(...)`, `requestAnimationFrame`) with zero UI-induced frame drops.
- Respect `prefers-reduced-motion: reduce` for decorative transitions while preserving essential spatial feedback.

## Canvas, Stylus & Spatial UI Rules
- **Pointer & Stylus Input:** Use unified **Pointer Events** (`pointerdown`, `pointermove`, `pointerup`, `pointercancel`), honoring `pointerType` (`pen`, `touch`, `mouse`), `pressure`, and `getCoalescedEvents()` for smooth, low-latency ink strokes. Prevent accidental palm/browser scroll (`touch-action: none` on the canvas surface).
- **Floating Chrome:** Place toolbars as floating, pill-shaped or segmented Material 3 containers (bottom/top floating dock) that leave maximum viewport space for the canvas.
- **Grid & Snapping:** Keep grid rendering crisp across zoom levels and provide clear, subtle visual snapping cues when aligning cards or objects.
- **Responsive & Mobile/Tablet Ready:** Account for `env(safe-area-inset-*)`, tablet stylus workflows, and compact mobile viewports so toolbars never overlap or clip off-screen.

## Where the Tokens Live (keep new UI on these)
- **Colour:** `src/index.css` defines the M3 roles as `--md-sys-color-*` (light in `:root`, dark in `:root.dark`). Components use the app aliases built on them (`--color-panel`, `--color-text-1/3`, `--color-selected*`, `--color-warn` / `--color-on-warn`, `--color-inverse` / `--color-on-inverse`, `--color-scrim`). No raw hex/`text-white`/`bg-black/NN` for UI chrome; swatches, hue wheels and user content are exempt.
- **Elevation:** `--shadow-1` (chips/handles), `--shadow-2` (floating controls), `--shadow-3` (menus, bars, dialogs), `--shadow-4` (only an item lifted while dragging).
- **Motion:** CSS uses `--m3-emphasized`, `--m3-emph-decel` (enter), `--m3-emph-accel` (exit), `--m3-standard` (colour), `--m3-spring` / `--m3-spring-fast` (+ `-ms`). JS/WAAPI uses the same curves from `src/lib/motion.ts`, plus `prefersReducedMotion()`. No ad-hoc `cubic-bezier(...)` or `transition-all`.
- **Reduced motion:** the global `@media (prefers-reduced-motion: reduce)` block at the end of `index.css` turns entrances into fades and drops press-scale, overshoot and shape morphs; new animations should be covered by it or check `prefersReducedMotion()`.
- The canvas engine (`src/canvas/*.ts`) does not read these CSS variables; UI token changes never touch the render loop.

## Engineering & Code Quality (HTML / CSS / JS / React)
- Separate **high-frequency canvas rendering/input state** (refs, `requestAnimationFrame`, Canvas 2D / SVG layers) from **React UI state** so drawing or panning never triggers full-tree React re-renders.
- Keep components modular, clean, and well-typed; manage event listeners, observers, and animation frames cleanly on unmount.
- Avoid adding external dependencies when native Web APIs (Pointer Events, Canvas 2D, View Transitions API, CSS custom properties) solve the problem cleanly; ask before introducing new npm packages.