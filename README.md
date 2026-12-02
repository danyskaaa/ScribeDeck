<div align="center">

<img src="docs/icon.svg" alt="ScribeDeck icon" width="96" height="96" />

# ScribeDeck

**An infinite canvas for your handwriting, sketches and notes. Built for the pen, on Android tablets and the web.**

[**▶ Live interactive demo**](https://danyskaaa.github.io/ScribeDeck/) · [Features](#features) · [Getting started](#getting-started) · [Android](#android)

![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)
![Capacitor](https://img.shields.io/badge/Capacitor-7-119EFF?logo=capacitor&logoColor=white)
![Android](https://img.shields.io/badge/Android-API%2023%2B-3DDC84?logo=android&logoColor=white)
![Material 3 Expressive](https://img.shields.io/badge/Material%203-Expressive-0B57D0?logo=materialdesign&logoColor=white)

<a href="https://danyskaaa.github.io/ScribeDeck/"><img src="docs/screenshots/hero-tablet.png" alt="ScribeDeck on an Android tablet with a stylus: rough shapes snapped to the grid and handwriting set as type" width="100%" /></a>

</div>

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/canvas-grid.png" alt="Rough boxes and an arrow snapped onto the 5 × 5 grid, with a magnified corner" />
      <h3>Infinite canvas, 5 × 5 snap</h3>
      Pan, pinch and twist without limits. Pressure-true ink from Pointer Events. Rough boxes and arrows are recognised, straightened and snapped onto squared paper's 5 × 5 grid, with a subtle guide as they land.
    </td>
    <td width="50%" valign="top">
      <img src="docs/screenshots/handwriting-ocr.png" alt="Handwritten 'hello' turned into typed text in a handwriting font" />
      <h3>Handwriting → type</h3>
      Ink is recognised on-device (ML Kit on Android) and set as text in any font, including one built from your own glyphs with the handwriting font creator.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/screenshots/dual-theme.png" alt="The same canvas in the light and dark Material 3 themes" />
      <h3>Light &amp; dark, one circular wave</h3>
      Material 3 palettes for both themes. Switching uses the View Transitions API: the new theme spreads from the button in a 480 ms circular reveal, with canvas, grid and toolbars switching in the same frame.
    </td>
    <td width="50%" valign="top">
      <h3>Gestures that never wait</h3>
      <ul>
        <li>Two-finger tap → Undo, instantly</li>
        <li>Palm rejection while you write</li>
        <li>Stylus barrel button → Selection mode (lasso, move, resize)</li>
        <li>Barrel taps and squeezes mappable to Redo, eraser, colour swap or a quick palette</li>
      </ul>
      <h3>And more</h3>
      Sticky notes with Markdown · frames &amp; saved views · shape booleans · fill bucket &amp; chalk · voice input · multiple canvases · PNG / SVG / PDF and <code>.conceptflow</code> project export
    </td>
  </tr>
</table>

> The [live demo](https://danyskaaa.github.io/ScribeDeck/) is an animated walkthrough of these features on a simulated tablet with a stylus.

## Under the hood

| | |
|---|---|
| **Render loop outside React** | Strokes, pan and pinch live in refs and `requestAnimationFrame` on a hand-written Canvas 2D engine (`src/canvas/`), so drawing never re-renders the component tree. |
| **Pen-true input** | Unified Pointer Events with `pressure`, `pointerType` and `getCoalescedEvents()`, palm rejection, and a native Capacitor plugin that bridges stylus barrel buttons. |
| **Material 3 Expressive** | Every colour is an `--md-sys-color-*` role. Motion uses M3 emphasized easing and spatial springs, with shape morphs on active tools, and `prefers-reduced-motion` is respected. |
| **Theme wave** | `document.startViewTransition` with a circular `clip-path` reveal, and a colour crossfade where it's unsupported. |

**Stack:** React 19, TypeScript, Vite 6, Tailwind CSS 4 and Capacitor 7 (Android). The canvas engine has no runtime dependencies.

## Getting started

Requires **Node 20+**.

```sh
git clone https://github.com/danyskaaa/ScribeDeck.git
cd ScribeDeck
npm install
npm run dev        # dev server at http://localhost:5173
npm run build      # type-check + production build to dist/
```

## Android

Requires **JDK 21** and the **Android SDK (API 35)**. Check your setup with `npm run android:doctor`.

```sh
npm run android:apk       # debug APK → builds/scribedeck-debug.apk
npm run android:install   # build and install on a connected device
npm run android:open      # open the native project in Android Studio
```

Release signing reads `android/keystore.properties`, which git ignores (see the comment at the top of `android/app/build.gradle`).

## Tests

These are headless checks of the canvas engine (no browser needed). See [tests/README.md](tests/README.md).

```sh
npx esbuild tests/editor.test.ts --bundle --platform=node --format=esm --outfile=/tmp/editor.test.mjs
node /tmp/editor.test.mjs
```

## Project layout

```
src/canvas/        canvas engine: rendering, input, tools, store (no React)
src/components/    React UI: tool rail, menus, popovers, dialogs
src/hooks/ src/lib/   theme, persistence, files, fonts, handwriting
android/           Capacitor Android project (native stylus, files, speech, handwriting plugins)
docs/              GitHub Pages: the interactive showcase (index.html), app icon and screenshots
public/            favicon and touch icon (copied into the web build)
scripts/           cross-platform Android build helper
```

The design rules and tokens are in [CLAUDE.md](CLAUDE.md).
