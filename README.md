# ScribeDeck

An infinite canvas for handwriting, sketches and notes, for the web and Android. It's designed with Google's Material 3 Expressive style.

- **Infinite canvas:** pan, pinch-zoom and twist to rotate, with a grid or ruled paper and snapping.
- **Pen-first ink:** Pointer Events with pressure and coalesced events, palm-safe touch, stylus shortcuts and a calibration tool.
- **Objects:** shapes (with recognition and boolean cuts), sticky notes with Markdown, text boxes, checklists, images and embeds.
- **Handwriting:** recognition (ML Kit on Android) and your own handwriting font.
- **Organise:** multiple canvases, frames, and export to PNG, SVG, PDF or a `.conceptflow` project file.
- **Look:** light and dark themes with a circular View Transition reveal; it respects `prefers-reduced-motion`.

## Stack

React 19, TypeScript, Vite and Tailwind CSS 4. The canvas engine in `src/canvas/` is plain Canvas 2D, kept apart from React state. The Android shell uses Capacitor 7 with a few native plugins (stylus, files, speech, handwriting).

## Getting started

Requires Node 20+.

```sh
npm install
npm run dev        # dev server
npm run build      # type-check + production build to dist/
```

## Android

Requires JDK 21 and the Android SDK (API 35). Run `npm run android:doctor` to check your setup.

```sh
npm run android:apk       # debug APK → builds/scribedeck-debug.apk
npm run android:install   # build and install on a connected device
npm run android:open      # open in Android Studio
```

Release signing reads `android/keystore.properties`, which git ignores (see the comment in `android/app/build.gradle`).

## Tests

These are headless checks of the canvas engine. See [tests/README.md](tests/README.md).

```sh
npx esbuild tests/editor.test.ts --bundle --platform=node --format=esm --outfile=/tmp/editor.test.mjs
node /tmp/editor.test.mjs
```

## Project layout

```
src/canvas/       canvas engine: rendering, input, tools, store
src/components/   React UI: tool rail, menus, popovers, dialogs
src/hooks/, src/lib/   theme, persistence, files, fonts, handwriting
android/          Capacitor Android project
scripts/          cross-platform Android build helper
```

Design rules and tokens are in [CLAUDE.md](CLAUDE.md).
