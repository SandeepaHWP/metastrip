/*
 * Independent WebP checks for verification. This deliberately does not reuse
 * the parser in src/formats/webp.ts, so a planner bug cannot hide itself.
 */

/** The only chunks a cleaned WebP may contain. */
const ALLOWED = new Set(['VP8X', 'ICCP', 'ALPH', 'VP8 ', 'VP8L'])
const EXIF_AND_XMP_FLAGS = 0x0c
const ICC_FLAG = 0x20

interface Part {
  readonly type: string
  readonly start: number
  readonly end: number
}

/** List chunks: exact RIFF size, bounds and zero padding. */
function listChunks(buf: Buffer): Part[] {
  if (buf.length < 20) throw new Error('audit: too short')
  if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WEBP') throw new Error('audit: header')
  if (buf.readUInt32LE(4) !== buf.length - 8) throw new Error('audit: RIFF size')
  const parts: Part[] = []
  let at = 12
  while (at < buf.length) {
    if (buf.length - at < 8) throw new Error('audit: truncated chunk header')
    const len = buf.readUInt32LE(at + 4)
    const padded = len + (len & 1)
    if (at + 8 + padded > buf.length) throw new Error('audit: chunk length')
    if (len & 1 && buf[at + 8 + len] !== 0) throw new Error('audit: padding')
    parts.push({ type: buf.toString('latin1', at, at + 4), start: at, end: at + 8 + padded })
    at += 8 + padded
  }
  return parts
}

/** Throw unless the bytes are a valid WebP with only allowed chunks and matching flags. */
export function auditCleanWebp(buf: Buffer): void {
  const parts = listChunks(buf)
  for (const p of parts) if (!ALLOWED.has(p.type)) throw new Error(`audit: forbidden chunk ${p.type}`)
  const head = parts[0]
  if (head?.type === 'VP8X') {
    const flags = buf[head.start + 8] ?? 0
    if (flags & EXIF_AND_XMP_FLAGS) throw new Error('audit: metadata flags set')
    if (Boolean(flags & ICC_FLAG) !== parts.some((p) => p.type === 'ICCP')) throw new Error('audit: ICC flag')
  } else if (parts.length !== 1) {
    throw new Error('audit: simple file with extra chunks')
  }
}

/**
 * The exact bytes a clean copy of `source` must have: every allowed chunk in
 * order, the EXIF and XMP flags cleared, and the RIFF size recomputed.
 */
export function expectedCleanWebp(source: Buffer): Buffer {
  const kept = listChunks(source)
    .filter((p) => ALLOWED.has(p.type))
    .map((p) => {
      const bytes = Buffer.from(source.subarray(p.start, p.end))
      if (p.type === 'VP8X') bytes[8] = (bytes[8] ?? 0) & ~EXIF_AND_XMP_FLAGS
      return bytes
    })
  const body = Buffer.concat(kept)
  const head = Buffer.from('RIFF\0\0\0\0WEBP', 'latin1')
  head.writeUInt32LE(body.length + 4, 4)
  return Buffer.concat([head, body])
}
