/*
 * Independent JPEG checks for verification. This deliberately does not reuse
 * the parser in src/formats/jpeg.ts, so a planner bug cannot hide itself.
 */

interface Part {
  /** Marker byte, or -1 for entropy-coded scan data. */
  readonly marker: number
  readonly start: number
  readonly end: number
  readonly payloadStart: number
}

const APP_KEEP: ReadonlyArray<readonly [number, Buffer]> = [
  [0xe0, Buffer.from('JFIF\0', 'latin1')],
  [0xe2, Buffer.from('ICC_PROFILE\0', 'latin1')],
  [0xee, Buffer.from('Adobe', 'latin1')],
]

/** Markers a cleaned JPEG may contain besides the kept APP segments. */
const ALLOWED = new Set([0xd8, 0xd9, 0xc0, 0xc1, 0xc2, 0xc4, 0xdb, 0xdd, 0xda])

/** Walk the whole file: lengths, scans, EOI at the exact end. */
function listParts(buf: Buffer): Part[] {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('audit: SOI')
  const parts: Part[] = [{ marker: 0xd8, start: 0, end: 2, payloadStart: 2 }]
  let i = 2
  while (true) {
    const start = i
    if (buf[i] !== 0xff) throw new Error('audit: expected marker')
    while (i < buf.length && buf[i] === 0xff) i++
    if (i >= buf.length) throw new Error('audit: truncated')
    const marker = buf[i] as number
    i++
    if (marker === 0xd9) {
      parts.push({ marker, start, end: i, payloadStart: i })
      if (i !== buf.length) throw new Error('audit: data after EOI')
      return parts
    }
    if (i + 2 > buf.length) throw new Error('audit: truncated length')
    const len = buf.readUInt16BE(i)
    if (len < 2 || i + len > buf.length) throw new Error('audit: segment length')
    parts.push({ marker, start, end: i + len, payloadStart: i + 2 })
    i += len
    if (marker !== 0xda) continue

    // Entropy data runs until a 0xFF that is not stuffing (00) or a restart (D0-D7).
    const scanStart = i
    while (true) {
      if (i + 1 >= buf.length) throw new Error('audit: truncated scan')
      if (buf[i] !== 0xff) {
        i++
        continue
      }
      let j = i + 1
      while (j < buf.length && buf[j] === 0xff) j++
      const b = buf[j]
      if (b === undefined) throw new Error('audit: truncated scan')
      const passThrough = b === 0x00 || (b >= 0xd0 && b <= 0xd7)
      if (passThrough && j === i + 1) {
        i = j + 1
        continue
      }
      if (passThrough) throw new Error('audit: fill before stuffing')
      break
    }
    if (i > scanStart) parts.push({ marker: -1, start: scanStart, end: i, payloadStart: scanStart })
  }
}

function keptApp(buf: Buffer, p: Part): boolean {
  return APP_KEEP.some(([m, id]) => p.marker === m && buf.subarray(p.payloadStart, p.payloadStart + id.length).equals(id))
}

function isRemoved(buf: Buffer, p: Part): boolean {
  if (p.marker === 0xfe) return true
  return p.marker >= 0xe0 && p.marker <= 0xef && !keptApp(buf, p)
}

/** Throw unless the bytes are a valid JPEG with only allowed segments. */
export function auditCleanJpeg(buf: Buffer): void {
  for (const p of listParts(buf)) {
    if (p.marker === -1 || ALLOWED.has(p.marker)) continue
    if (p.marker >= 0xe0 && p.marker <= 0xef && keptApp(buf, p)) continue
    throw new Error(`audit: forbidden marker 0x${p.marker.toString(16)}`)
  }
}

/** The exact bytes a clean copy of `source` must have. */
export function expectedCleanJpeg(source: Buffer): Buffer {
  return Buffer.concat(
    listParts(source)
      .filter((p) => !isRemoved(source, p))
      .map((p) => source.subarray(p.start, p.end)),
  )
}
