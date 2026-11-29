import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { useSyncExternalStore } from 'react'

/*
 * Voice input (speech to text):
 *  - in the Android app, the system speech recogniser through the native plugin "Speech"
 *    (android/.../SpeechPlugin.java): live partial text and loudness for the animation;
 *  - in a browser that has it, the Web Speech API (loudness from the microphone if allowed).
 *
 * One dictation at a time, shown by <VoiceInput /> (the listening sheet). Start one with
 * `voice.start({ onText })`: `onText` gets the final text when the person is done.
 */

interface NativeSpeech {
  available(): Promise<{ available: boolean }>
  start(options: { language: string }): Promise<void>
  stop(): Promise<void>
  cancel(): Promise<void>
  addListener(event: 'level', fn: (d: { value: number }) => void): Promise<PluginListenerHandle>
  addListener(event: 'partial' | 'result', fn: (d: { text: string }) => void): Promise<PluginListenerHandle>
  addListener(event: 'error', fn: (d: { message: string }) => void): Promise<PluginListenerHandle>
  addListener(event: 'end' | 'cancelled', fn: () => void): Promise<PluginListenerHandle>
}
const Native = registerPlugin<NativeSpeech>('Speech')

const isAndroidApp = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'

type WebRecognition = {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
const WebSpeech = (): (new () => WebRecognition) | undefined =>
  typeof window === 'undefined'
    ? undefined
    : ((window as unknown as Record<string, unknown>).SpeechRecognition ?? (window as unknown as Record<string, unknown>).webkitSpeechRecognition) as
        | (new () => WebRecognition)
        | undefined

/** Can we take voice input here at all? */
export const voiceAvailable = () => isAndroidApp() || !!WebSpeech()

// ---------- the one dictation, as shared state ----------

export type VoicePhase = 'starting' | 'listening' | 'done' | 'error'

export interface VoiceState {
  phase: VoicePhase
  /** The words so far. */
  text: string
  error: string | null
  /** What it's for, e.g. "Sticky note" (for screen readers). */
  label: string
  /** The button that started it (viewport coordinates): the indicator shows right beside it. */
  anchor: VoiceAnchor | null
  /** Who started it (so that button can show it's listening). */
  source: string
}

export interface VoiceAnchor {
  left: number
  top: number
  right: number
  bottom: number
}

let state: VoiceState | null = null
/** Loudness 0…1, smoothed by the animation itself (kept out of React: it changes ~30×/s). */
let level = 0
const listeners = new Set<() => void>()
const setState = (next: VoiceState | null) => {
  state = next
  for (const l of listeners) l()
}

export const voiceLevel = () => level

export function useVoiceState() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}

interface Session {
  stop(): void
  cancel(): void
}
let session: Session | null = null
let onText: ((text: string) => void) | null = null
/** The last start options, so an error can be retried the same way. */
let lastOpts: Parameters<typeof voice.start>[0] | null = null

const errorText = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'string' ? e : 'Voice input failed.')

function finish(text: string) {
  const deliver = onText
  onText = null
  session = null
  level = 0
  const t = text.trim()
  if (!t) {
    setState(state ? { ...state, phase: 'error', error: 'Didn’t catch that. Try again.' } : null)
    return
  }
  setState(state ? { ...state, phase: 'done', text: t } : null)
  deliver?.(t)
  // Let the "done" state show for a moment, then close.
  window.setTimeout(() => {
    if (state?.phase === 'done') setState(null)
  }, 450)
}

function fail(message: string) {
  onText = null
  session = null
  level = 0
  setState(state ? { ...state, phase: 'error', error: message } : null)
}

async function startNative(language: string): Promise<Session> {
  const handles: PluginListenerHandle[] = []
  let ended = false
  let result: string | null = null
  const cleanup = () => handles.forEach((h) => void h.remove())
  handles.push(await Native.addListener('level', (d) => (level = d.value)))
  handles.push(await Native.addListener('partial', (d) => state && setState({ ...state, phase: 'listening', text: d.text })))
  handles.push(await Native.addListener('result', (d) => (result = d.text)))
  // The system voice typing screen (a fallback on some phones) was closed without speaking.
  handles.push(
    await Native.addListener('cancelled', () => {
      ended = true
      cleanup()
      voice.cancel()
    }),
  )
  handles.push(
    await Native.addListener('error', (d) => {
      ended = true
      cleanup()
      fail(d.message)
    }),
  )
  handles.push(
    await Native.addListener('end', () => {
      if (ended) return
      ended = true
      cleanup()
      finish(result ?? state?.text ?? '')
    }),
  )
  try {
    await Native.start({ language })
  } catch (e) {
    cleanup()
    throw e
  }
  return {
    stop: () => void Native.stop(),
    cancel: () => {
      ended = true
      cleanup()
      void Native.cancel()
    },
  }
}

function startWeb(language: string): Session {
  const Ctor = WebSpeech()
  if (!Ctor) throw new Error('Voice input isn’t available here.')
  const rec = new Ctor()
  rec.lang = language
  rec.interimResults = true
  rec.continuous = true
  let text = ''
  let cancelled = false
  let failed = false
  // Real loudness from the microphone when allowed; otherwise a pulse whenever words arrive.
  let stopMeter = () => {}
  void (async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const audio = new AudioContext()
      const analyser = audio.createAnalyser()
      analyser.fftSize = 512
      audio.createMediaStreamSource(stream).connect(analyser)
      const buf = new Uint8Array(analyser.fftSize)
      let raf = 0
      const tick = () => {
        analyser.getByteTimeDomainData(buf)
        let sum = 0
        for (const v of buf) sum += ((v - 128) / 128) ** 2
        level = Math.min(1, Math.sqrt(sum / buf.length) * 5)
        raf = requestAnimationFrame(tick)
      }
      tick()
      stopMeter = () => {
        cancelAnimationFrame(raf)
        stream.getTracks().forEach((t) => t.stop())
        void audio.close()
      }
    } catch {
      /* no meter: the animation idles */
    }
  })()
  rec.onresult = (e) => {
    let all = ''
    for (let i = 0; i < e.results.length; i++) all += e.results[i][0].transcript
    text = all
    level = Math.max(level, 0.6)
    if (state) setState({ ...state, phase: 'listening', text })
  }
  rec.onerror = (e) => {
    if (e.error === 'aborted' || e.error === 'no-speech') return
    failed = true
    stopMeter()
    fail(e.error === 'not-allowed' ? 'Microphone permission is needed for voice input.' : `Voice input stopped (${e.error}).`)
  }
  rec.onend = () => {
    stopMeter()
    if (!cancelled && !failed) finish(text)
  }
  rec.start()
  return {
    stop: () => rec.stop(),
    cancel: () => {
      cancelled = true
      stopMeter()
      rec.abort()
    },
  }
}

const deviceLanguage = () => (typeof navigator !== 'undefined' && navigator.language) || 'en-US'

export const voice = {
  /** Start listening; `onText` gets the final text. Replaces any dictation in progress. */
  async start(opts: { onText: (text: string) => void; label?: string; language?: string; anchor?: VoiceAnchor | null; source?: string }) {
    voice.cancel()
    onText = opts.onText
    level = 0
    const language = opts.language ?? deviceLanguage()
    lastOpts = opts
    const a = opts.anchor
    setState({
      phase: 'starting',
      text: '',
      error: null,
      label: opts.label ?? '',
      anchor: a ? { left: a.left, top: a.top, right: a.right, bottom: a.bottom } : null,
      source: opts.source ?? '',
    })
    try {
      const s = isAndroidApp() ? await startNative(language) : startWeb(language)
      // Cancelled while starting?
      if (!state || onText !== opts.onText) {
        s.cancel()
        return
      }
      session = s
      setState({ ...state, phase: 'listening' })
    } catch (e) {
      fail(errorText(e))
    }
  },
  /** Done talking: the text so far is used. */
  stop() {
    if (session) session.stop()
    else if (state?.phase === 'error') setState(null)
  },
  /** Close without using anything. */
  cancel() {
    session?.cancel()
    session = null
    onText = null
    level = 0
    if (state) setState(null)
  },
  /** Try again after an error, for the same purpose. */
  retry() {
    if (state && lastOpts) void voice.start(lastOpts)
  },
}
