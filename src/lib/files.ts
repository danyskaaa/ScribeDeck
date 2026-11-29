import { Capacitor, registerPlugin } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { downloadBlob } from './download'

/*
 * Getting files out of the app and into it, on every platform.
 *
 * Out (exports): in the Android app a browser-style download does nothing (the WebView has no
 * download handler), so the file is written to the app's cache (Filesystem) and then either
 *  - shared: the system share sheet (Share), from which it can go to any app, Drive, Files…; or
 *  - saved: the system "Save to…" picker (Storage Access Framework), where the person picks a
 *    folder and name (FilesPlugin.saveAs).
 * Neither needs a storage permission on any Android version: the cache is the app's own, the
 * share sheet reads it through the app's FileProvider, and the picker grants access to just the
 * file chosen. In a browser: the Web Share sheet when it can take files, else a download.
 *
 * In (projects): the system file picker (FilesPlugin.pickFile) or, in a browser, a file input;
 * and files opened with the app from elsewhere ("Open with ScribeDeck" in a file manager, a
 * messenger, Drive…), which MainActivity hands over (FilesPlugin.takeOpened, "cfopenfile").
 */

interface FilesPlugin {
  saveAs(opts: { uri: string; name: string; mime: string }): Promise<{ saved: boolean }>
  pickFile(): Promise<{ cancelled?: boolean; name?: string; text?: string }>
  takeOpened(): Promise<{ name?: string; text?: string; error?: string }>
}
const NativeFiles = registerPlugin<FilesPlugin>('Files')

export const isNativeApp = () => Capacitor.isNativePlatform()

/** The file's bytes as base64 (no data: prefix), for the native side. */
function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => {
      const s = String(r.result)
      resolve(s.slice(s.indexOf(',') + 1))
    }
    r.onerror = () => reject(r.error ?? new Error('Could not read the file.'))
    r.readAsDataURL(blob)
  })
}

/** Written to the app's cache (replacing an older one of that name): its file:// URI. */
async function toCache(blob: Blob, name: string): Promise<string> {
  const { uri } = await Filesystem.writeFile({ path: `exports/${name}`, data: await toBase64(blob), directory: Directory.Cache, recursive: true })
  return uri
}

/** Closing a share sheet or picker without choosing isn't an error. */
const isCancel = (e: unknown) => /cancel/i.test(e instanceof Error ? e.message : String(e))

export type Delivery = 'share' | 'save'

/**
 * Hand a file to the person: `share` opens the share sheet, `save` the "Save to…" picker
 * (a download in a browser). Resolves to false when they closed it without choosing.
 */
export async function deliverFile(blob: Blob, name: string, how: Delivery, title = name): Promise<boolean> {
  if (!isNativeApp()) {
    const file = new File([blob], name, { type: blob.type })
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean }
    if (how === 'share' && nav.share && nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file], title })
        return true
      } catch (e) {
        if (isCancel(e) || (e instanceof DOMException && e.name === 'AbortError')) return false
        throw e
      }
    }
    downloadBlob(blob, name)
    return true
  }
  const uri = await toCache(blob, name)
  if (how === 'save') {
    const { saved } = await NativeFiles.saveAs({ uri, name, mime: blob.type || 'application/octet-stream' })
    return saved
  }
  try {
    await Share.share({ title, url: uri, dialogTitle: `Share “${name}”` })
    return true
  } catch (e) {
    if (isCancel(e)) return false
    throw e
  }
}

/** Ask for a file to open (a project): its name and text, or null when none was chosen. */
export async function pickTextFile(accept: string): Promise<{ name: string; text: string } | null> {
  if (isNativeApp()) {
    const r = await NativeFiles.pickFile()
    if (r.cancelled || r.text === undefined) return null
    return { name: r.name ?? 'Imported', text: r.text }
  }
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.onchange = async () => {
      const file = input.files?.[0]
      resolve(file ? { name: file.name, text: await file.text() } : null)
    }
    input.click()
  })
}

/**
 * Files opened with the app from elsewhere: `onFile` gets each one (at start-up, and whenever
 * one arrives while the app is open). Returns a function that stops listening.
 */
export function onOpenedFiles(onFile: (f: { name: string; text: string } | { error: string }) => void): () => void {
  if (!isNativeApp()) return () => {}
  const take = async () => {
    try {
      const r = await NativeFiles.takeOpened()
      if (r.error) onFile({ error: r.error })
      else if (r.text !== undefined) onFile({ name: r.name ?? 'Imported', text: r.text })
    } catch {
      /* the native side isn't there (older app build) */
    }
  }
  void take()
  window.addEventListener('cfopenfile', take)
  return () => window.removeEventListener('cfopenfile', take)
}
