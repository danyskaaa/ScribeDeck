import { useEffect, useState } from 'react'
import { Editor, NativeCanvas } from './canvas'
import { ContextMenu } from './components/ContextMenu'
import { MenuPanel } from './components/menu/MenuPanel'
import { ToolRail } from './components/rail/ToolRail'
import { ObjectMenu } from './components/ObjectMenu'
import { OverlapPicker } from './components/OverlapPicker'
import { TextPrompt } from './components/TextPrompt'
import { FramesBar } from './components/FramesBar'
import { OpenedFiles } from './components/OpenedFiles'
import { RadialMenu } from './components/RadialMenu'
import { QuickPalette } from './components/QuickPalette'
import { StylusDiagnostics, StylusSignalMonitor } from './components/StylusDiagnostics'
import { RotationReset } from './components/RotationReset'
import { TopBar } from './components/TopBar'
import { VoiceInput } from './components/VoiceInput'
import { onThemeChange } from './hooks/useThemeToggle'
import { FontManager } from './components/fonts/FontManager'
import { initFonts, onFontsChanged } from './lib/fonts'
import { CalibrationDialog } from './components/handwriting/CalibrationDialog'
import { loadProfile } from './lib/handwritingProfile'
import { library } from './lib/library'
import { voiceAvailable } from './lib/voice'
import { HTML_SHAPES } from './shapes/HtmlShapes'

/*
 * One editor for the app's lifetime. The canvas library loads the last-opened canvas into it
 * (from IndexedDB) and saves changes back automatically.
 */
const editor = new Editor()
// Where voice input works, a pen tap with the text tool offers Keyboard or Voice.
editor.offerVoiceForText = voiceAvailable()
// Fonts added on this device (imported, drawn): installed, and text re-measured as they arrive.
onFontsChanged(() => editor.fontsChanged())
void initFonts()
// The personal handwriting profile (Train handwriting recognition), used by every conversion.
void loadProfile()
const loaded = library.init(editor).catch((err) => console.error('ScribeDeck: could not load canvases', err))

export default function App() {
  const [ready, setReady] = useState(false)

  // The canvas engine switches theme in the same step as the page (not an effect later).
  useEffect(() => onThemeChange((dark) => editor.setDarkMode(dark)), [])
  useEffect(() => {
    void loaded.then(() => setReady(true))
  }, [])

  return (
    <div className="cf-app fixed inset-0">
      <div className="relative size-full">
        <NativeCanvas editor={editor} htmlShapes={HTML_SHAPES}>
          {/* One top row: the menu pill on the left, the top bar on the right. Being in the same
              flex row, they can never overlap, at any width. The rail starts below this row. */}
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-3">
            <MenuPanel />
            {/* Frames (saved views): ‹ list › + */}
            <FramesBar />
            <TopBar />
          </div>
          {/* The canvas is turned: a compass to turn it upright again. */}
          <RotationReset />
          <ToolRail />
          {/* The one floating context menu for a selection (actions, styling, opacity). */}
          <ObjectMenu />
          <ContextMenu />
          {/* A stylus shortcut (squeeze / side button): tools and colours beside the pen. */}
          <QuickPalette />
          <TextPrompt />
          {/* Several objects stacked where you tapped: choose which one (right edge). */}
          <OverlapPicker />
          {/* Every panel and menu: the blue dot that follows a finger and snaps into controls. */}
          {/* Hold a finger on empty canvas: the tools in a ring around it. */}
          <RadialMenu />
          {/* Project files opened with the app from elsewhere: opened as new canvases. */}
          <OpenedFiles ready={ready} />
          {/* The Font manager and the handwriting font creator (the top bar's "Aa"). */}
          <FontManager />
          <CalibrationDialog />
          {/* Stylus hardware diagnostics (settings), and the always-on live signal monitor. */}
          <StylusDiagnostics />
          <StylusSignalMonitor />
          {/* Voice input's listening sheet, above everything. */}
          <VoiceInput />
          {/* Until the saved canvas is loaded, input would edit a document about to be replaced. */}
          {!ready && <div className="absolute inset-0 bg-[var(--cf-canvas-bg)]" aria-busy="true" />}
        </NativeCanvas>
      </div>
    </div>
  )
}
