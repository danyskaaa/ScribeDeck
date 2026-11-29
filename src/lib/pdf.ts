/*
 * A one-page PDF holding one JPEG picture (the rendered canvas), written by hand: a PDF that
 * size is a few fixed objects, so no library is needed. The page is the picture's size at
 * `pxPerPt` image pixels per PDF point.
 */

const enc = new TextEncoder()

export function jpegToPdf(jpeg: Uint8Array, widthPx: number, heightPx: number, pxPerPt = 2): Uint8Array {
  const w = +(widthPx / pxPerPt).toFixed(2)
  const h = +(heightPx / pxPerPt).toFixed(2)
  const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`
  const chunks: Uint8Array[] = []
  const offsets: number[] = []
  let size = 0
  const add = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? enc.encode(part) : part
    chunks.push(bytes)
    size += bytes.length
  }
  const obj = (n: number, body: string) => {
    offsets[n] = size
    add(`${n} 0 obj\n${body}\nendobj\n`)
  }
  add('%PDF-1.4\n%âãÏÓ\n')
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>')
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`)
  obj(4, `<< /Length ${enc.encode(content).length} >>\nstream\n${content}\nendstream`)
  offsets[5] = size
  add(`5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${widthPx} /Height ${heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`)
  add(jpeg)
  add('\nendstream\nendobj\n')
  const xref = size
  let table = `xref\n0 6\n0000000000 65535 f \n`
  for (let n = 1; n <= 5; n++) table += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`
  add(table)
  add(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
  const out = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}
