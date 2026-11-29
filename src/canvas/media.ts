import type { Editor } from './editor'
import type { Vec } from './math'
import { createId, type LinkShape, type MediaShape } from './types'

/*
 * Bringing outside content onto the canvas: image/video files and web links.
 */

const MAX_IMAGE_SIDE = 2048
const MAX_VIDEO_BYTES = 64 * 1024 * 1024
/** Largest on-screen size of a newly placed image or video, in screen pixels. */
const MAX_PLACED = 480

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not read that image.'))
    img.src = src
  })
}

function videoSize(src: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    const v = document.createElement('video')
    v.preload = 'metadata'
    v.onloadedmetadata = () => resolve({ w: v.videoWidth || 640, h: v.videoHeight || 360 })
    v.onerror = () => resolve({ w: 640, h: 360 })
    v.src = src
  })
}

/** Photos straight from a phone camera are huge; documents keep a downscaled copy. GIFs keep their animation. */
async function prepareImage(file: File): Promise<{ src: string; w: number; h: number }> {
  const original = await readAsDataUrl(file)
  const img = await loadImage(original)
  const w = img.naturalWidth || 400
  const h = img.naturalHeight || 300
  const side = Math.max(w, h)
  if (side <= MAX_IMAGE_SIDE || file.type === 'image/gif' || file.type === 'image/svg+xml') return { src: original, w, h }
  const k = MAX_IMAGE_SIDE / side
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(w * k)
  canvas.height = Math.round(h * k)
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  const src = canvas.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.9)
  return { src, w, h }
}

/**
 * Add image and video files around `center` (page coordinates), side by side, as one undo
 * step. Returns error messages for files that couldn't be added.
 */
export async function insertFiles(editor: Editor, files: readonly File[], center: Vec = editor.getViewportPageCenter()) {
  const errors: string[] = []
  const shapes: MediaShape[] = []
  const maxPage = MAX_PLACED / editor.camera.z
  for (const file of files) {
    try {
      if (file.type.startsWith('image/')) {
        const { src, w, h } = await prepareImage(file)
        const k = Math.min(1, maxPage / Math.max(w, h))
        shapes.push(media('image', src, w * k, h * k))
      } else if (file.type.startsWith('video/')) {
        if (file.size > MAX_VIDEO_BYTES) throw new Error(`${file.name} is larger than 64 MB.`)
        const src = await readAsDataUrl(file)
        const { w, h } = await videoSize(src)
        const k = Math.min(1, maxPage / Math.max(w, h))
        shapes.push(media('video', src, w * k, h * k))
      } else {
        errors.push(`${file.name}: only images and videos can be added.`)
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : `Couldn't add ${file.name}.`)
    }
  }
  // Lay out in a row centred on `center`.
  const gap = 24 / editor.camera.z
  const total = shapes.reduce((sum, s) => sum + s.w, 0) + gap * Math.max(0, shapes.length - 1)
  let x = center.x - total / 2
  for (const s of shapes) {
    s.x = x
    s.y = center.y - s.h / 2
    x += s.w + gap
  }
  editor.createShapes(shapes, true)
  return errors
}

function media(type: 'image' | 'video', src: string, w: number, h: number): MediaShape {
  return { id: createId(), type, src, x: 0, y: 0, w, h, style: { color: 'black', size: 'm', dash: 'solid', fill: 'none', opacity: 1 } }
}

// ---------- links ----------

/** Accepts "example.com/x" as well as full URLs. Only http(s). */
export function normalizeUrl(input: string): string | null {
  const raw = input.trim()
  if (!raw) return null
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(raw) ? raw : `https://${raw}`)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

interface EmbedMatch {
  embedUrl: string
  w: number
  h: number
}

/** Known sites that offer an embeddable player/viewer; anything else becomes a link card. */
export function matchEmbed(href: string): EmbedMatch | null {
  let u: URL
  try {
    u = new URL(href)
  } catch {
    return null
  }
  const host = u.hostname.replace(/^www\.|^m\./, '')
  const path = u.pathname
  const video = (embedUrl: string): EmbedMatch => ({ embedUrl, w: 560, h: 315 })

  if (host === 'youtube.com' || host === 'music.youtube.com') {
    const id = u.searchParams.get('v') ?? path.match(/^\/(?:shorts|embed|live)\/([\w-]{6,})/)?.[1]
    if (id) return video(`https://www.youtube-nocookie.com/embed/${id}`)
  }
  if (host === 'youtu.be') {
    const id = path.slice(1).split('/')[0]
    if (id) return video(`https://www.youtube-nocookie.com/embed/${id}`)
  }
  if (host === 'vimeo.com') {
    const id = path.match(/^\/(\d+)/)?.[1]
    if (id) return video(`https://player.vimeo.com/video/${id}`)
  }
  if (host === 'loom.com') {
    const id = path.match(/^\/share\/([\w-]+)/)?.[1]
    if (id) return video(`https://www.loom.com/embed/${id}`)
  }
  if (host === 'figma.com' && /^\/(file|design|proto|board)\//.test(path)) {
    return { embedUrl: `https://www.figma.com/embed?embed_host=scribedeck&url=${encodeURIComponent(href)}`, w: 720, h: 480 }
  }
  if (host === 'codepen.io') {
    const m = path.match(/^\/([\w-]+)\/(?:pen|full|details)\/([\w-]+)/)
    if (m) return { embedUrl: `https://codepen.io/${m[1]}/embed/${m[2]}?default-tab=result`, w: 640, h: 400 }
  }
  if (host === 'open.spotify.com') {
    const m = path.match(/^\/(track|album|playlist|episode|show|artist)\/(\w+)/)
    if (m) return { embedUrl: `https://open.spotify.com/embed/${m[1]}/${m[2]}`, w: 400, h: m[1] === 'track' ? 152 : 380 }
  }
  if ((host === 'google.com' || host.startsWith('google.')) && path.startsWith('/maps')) {
    const q = u.searchParams.get('q') ?? decodeURIComponent(path.match(/\/place\/([^/]+)/)?.[1] ?? '').replace(/\+/g, ' ')
    const at = path.match(/@(-?[\d.]+),(-?[\d.]+)/)
    const query = q || (at ? `${at[1]},${at[2]}` : '')
    if (query) return { embedUrl: `https://maps.google.com/maps?q=${encodeURIComponent(query)}&output=embed`, w: 600, h: 450 }
  }
  return null
}

/** Add a link at the centre of the view: a live embed for known sites, otherwise a card. */
export function insertUrl(editor: Editor, href: string): LinkShape {
  const embed = matchEmbed(href)
  const w = embed?.w ?? 320
  const h = embed?.h ?? 96
  const c = editor.getViewportPageCenter()
  const shape: LinkShape = {
    id: createId(),
    type: embed ? 'embed' : 'bookmark',
    url: href,
    embedUrl: embed?.embedUrl,
    x: c.x - w / 2,
    y: c.y - h / 2,
    w,
    h,
    style: { color: 'black', size: 'm', dash: 'solid', fill: 'none', opacity: 1 },
  }
  editor.createShapes([shape], true)
  return shape
}
