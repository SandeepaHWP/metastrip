import { crc32 } from 'node:zlib'

/*
 * Independent PNG checks for verification. This deliberately does not reuse
 * the parser in src/formats/png.ts, so a planner bug cannot hide itself.
 */

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** The only chunk types a cleaned PNG may contain. */
const ALLOWED = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'iCCP', 'sRGB', 'gAMA', 'cHRM', 'sBIT', 'bKGD', 'pHYs', 'hIST'])

interface RawChunk {
  readonly type: string
  readonly start: number
  readonly end: number
}

/** List chunks with full structural checks: lengths, CRCs, IEND, exact EOF. */
function listChunks(buf: Buffer): RawChunk[] {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(SIGNATURE)) throw new Error('audit: signature')
  const out: RawChunk[] = []
  let pos = 8
  let ended = false
  while (pos < buf.length) {
    if (ended) throw new Error('audit: data after IEND')
    if (buf.length - pos < 12) throw new Error('audit: truncated chunk')
    const len = buf.readUInt32BE(pos)
    const end = pos + 12 + len
    if (len > 0x7fffffff || end > buf.length) throw new Error('audit: chunk length')
    const type = buf.toString('latin1', pos + 4, pos + 8)
    const stored = buf.readUInt32BE(end - 4)
    if (crc32(buf.subarray(pos + 4, end - 4)) !== stored) throw new Error('audit: crc')
    out.push({ type, start: pos, end })
    if (type === 'IEND') {
      if (len !== 0) throw new Error('audit: IEND length')
      ended = true
    }
    pos = end
  }
  if (!ended) throw new Error('audit: missing IEND')
  return out
}

/** Throw unless the bytes are a structurally valid PNG with only allowed chunks. */
export function auditCleanPng(buf: Buffer): void {
  const chunks = listChunks(buf)
  if (chunks[0]?.type !== 'IHDR') throw new Error('audit: IHDR first')
  let idatRuns = 0
  let prev = ''
  for (const c of chunks) {
    if (!ALLOWED.has(c.type)) throw new Error(`audit: forbidden chunk ${c.type}`)
    if (c.type === 'IDAT' && prev !== 'IDAT') idatRuns++
    prev = c.type
  }
  if (idatRuns !== 1) throw new Error('audit: IDAT not contiguous')
}

/**
 * The exact bytes a clean copy of `source` must have: the signature plus
 * every allowed chunk of the source, unchanged and in order.
 */
export function expectedCleanPng(source: Buffer): Buffer {
  const parts: Buffer[] = [SIGNATURE]
  for (const c of listChunks(source)) {
    if (ALLOWED.has(c.type)) parts.push(source.subarray(c.start, c.end))
  }
  return Buffer.concat(parts)
}
