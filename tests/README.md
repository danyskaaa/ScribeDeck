# Editor tests

Headless checks of the canvas engine (no browser: DOM, timers and pointer events are stubbed).

```sh
npx esbuild tests/editor.test.ts --bundle --platform=node --format=esm --outfile=/tmp/editor.test.mjs
node /tmp/editor.test.mjs
```

Each line prints PASS or FAIL; the last line is `ALL PASS` or the number of failures.
- Pressure curve and frames: `pressure.ts` (usual pressure → chosen thickness) and editor frames (add / go / step / rename / reorder / delete / undo / saved).
- Line/fill opacity, paper (background) and grid / row snapping for moves and resizes.
- Small-shape recognition (and the size-scaled hold), and turning the view (two-finger twist, magnet, reset, frames).
- Sticker text size capped at 100 %, and pen pressure sensitivity.
- Cut shapes: line/fill colours, compound until Ungroup / Split.
- Smart checklists: writing only, strict ticks, per-line strikes, item areas.
- True cut-through eraser, text boxes.
- Brush eraser masks on text, stickers, text boxes and media.
- Project files (.conceptflow), PDF export.
- Erasing inside filled shapes (selected or not), fill styles kept, clean outlines.
- Erasing from inside every kind of shape; finger erasing; eraser menu closes on mode pick.
- Dense strokes from inside keep every cut; eraser is pen-only; batched per move.
- Radial quick menu (long press on empty canvas).
- Magnetic touch in every panel.
- Two-finger gestures keep the selection; deliberate two-finger Undo; recognition ignores neighbours, rounded boxes; descenders and writing area.
- Over-run rectangles; «Т» bar+stem correction; tight print lines.
- Vector boolean operations; sticker menu sections (alignment, texture, pin).
- Thickness presets.
- Pill sliders.
- Two-finger tap vs navigation (distance, deadzone, duration).
- Custom colour button and side panel.
