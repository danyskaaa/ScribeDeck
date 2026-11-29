import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
// The UI typeface (Material 3): Roboto Flex, bundled for offline use.
import '@fontsource-variable/roboto-flex'
// Handwritten fonts for text and sticky notes, bundled for offline use. Only the Latin and
// Cyrillic subsets are imported (each file declares its unicode-range).
import '@fontsource/caveat/latin-400.css'
import '@fontsource/caveat/cyrillic-400.css'
import '@fontsource/caveat/latin-700.css'
import '@fontsource/caveat/cyrillic-700.css'
import '@fontsource/marck-script/latin-400.css'
import '@fontsource/marck-script/cyrillic-400.css'
import '@fontsource/bad-script/latin-400.css'
import '@fontsource/bad-script/cyrillic-400.css'
import '@fontsource/neucha/latin-400.css'
import '@fontsource/neucha/cyrillic-400.css'
import '@fontsource/amatic-sc/latin-400.css'
import '@fontsource/amatic-sc/cyrillic-400.css'
import '@fontsource/amatic-sc/latin-700.css'
import '@fontsource/amatic-sc/cyrillic-700.css'
import '@fontsource/great-vibes/latin-400.css'
import '@fontsource/great-vibes/cyrillic-400.css'
import '@fontsource/pacifico/latin-400.css'
import '@fontsource/pacifico/cyrillic-400.css'
import '@fontsource/comforter-brush/latin-400.css'
import '@fontsource/comforter-brush/cyrillic-400.css'
import App from './App.tsx'
import { FONTS } from './canvas'
import { preventBrowserGestures } from './lib/preventBrowserGestures'

preventBrowserGestures()


// Load the handwritten fonts up front: the canvas can't draw with a font the page hasn't loaded.
// When they arrive, the editor re-measures and redraws text (see Editor.mount).
for (const f of FONTS) void document.fonts?.load(`24px ${f.family}`, 'AaЯя').catch(() => {})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
