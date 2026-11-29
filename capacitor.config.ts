import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.danyskaaa.scribedeck',
  appName: 'ScribeDeck',
  webDir: 'dist',
  android: {
    // Shown behind the WebView before the first paint and in the cutout margins.
    backgroundColor: '#101011',
    allowMixedContent: false,
    // The app runs immersive and edge-to-edge. MainActivity hides the system bars and injects
    // cutout insets as CSS variables, so Capacitor must not add its own margins.
    adjustMarginsForEdgeToEdge: 'disable',
  },
}

export default config
