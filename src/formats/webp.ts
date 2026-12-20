import { fail, Reject, skip, type ReasonCode } from '../core/errors'
import type { Action, Decision, Family, Inventory, Limits, Notice, RecordInfo, RecordRole } from '../core/types'
import { inspectC2paStore, looksLikeC2paStore } from '../metadata/jumbf'
import { readTiffFacts } from '../metadata/tiff'
import { NS_MULTI_PICTURE, readXmpFacts } from '../metadata/xmp'

/** VP8X feature flags. */
const FLAG_ANIMATION = 0x02
const FLAG_XMP = 0x04
const FLAG_EXIF = 0x08
const FLAG_ALPHA = 0x10
const FLAG_ICC = 0x20
/** Bits a cleaned copy must clear. */
const METADATA_FLAGS = FLAG_EXIF | FLAG_XMP

const IMAGE = new Set(['VP8 ', 'VP8L', 'ALPH'])
const METADATA = new Set(['EXIF', 'XMP ', 'C2PA'])
const ANIMATION = new Set(['ANIM', 'ANMF'])

const SKIP_ORDER: readonly ReasonCode[] = [
  'ANIMATED',
  'TOO_LARGE',
  'MULTI_PICTURE',
  'UNKNOWN_CHUNK',
  'ORIENTATION_DEPENDENT',
  'C2PA_AMBIGUOUS',
]

export function isWebp(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false
  const tag = (o: number): string => Buffer.from(bytes.subarray(o, o + 4)).toString('latin1')
  return tag(0) === 'RIFF' && tag(8) === 'WEBP'
}

interface Chunk {
  readonly type: string
  readonly start: number
  readonly dataStart: number
  readonly dataEnd: number
  /** Includes the padding byte after odd-sized data. */
  readonly end: number
}

/** Walk the RIFF container: exact size, FourCCs, lengths, zero padding. */
function readChunks(buf: Buffer, limits: Limits): Chunk[] {
  if (!isWebp(buf)) throw fail('MALFORMED')
  const riffSize = buf.readUInt32LE(4)
  if (riffSize + 8 > buf.length) throw fail('MALFORMED')
  if (riffSize + 8 < buf.length) throw fail('TRAILING_DATA')
  if (riffSize % 2 !== 0) throw fail('MALFORMED')

  const chunks: Chunk[] = []
  let pos = 12
  while (pos < buf.length) {
    if (chunks.length >= limits.maxRecords) throw skip('TOO_LARGE')
    if (pos + 8 > buf.length) throw fail('MALFORMED')
    const type = buf.toString('latin1', pos, pos + 4)
    if (!/^[\x20-\x7e]{4}$/.test(type)) throw fail('MALFORMED')
    const size = buf.readUInt32LE(pos + 4)
    const dataStart = pos + 8
    const dataEnd = dataStart + size
    const end = dataEnd + (size % 2)
    if (end > buf.length) throw fail('MALFORMED')
    if (size % 2 === 1 && buf[dataEnd] !== 0) throw fail('MALFORMED')
    chunks.push({ type, start: pos, dataStart, dataEnd, end })
    pos = end
  }
  if (chunks.length === 0) throw fail('MALFORMED')
  return chunks
}

/** Width and height from a VP8 key frame or a VP8L header. */
function bitstreamSize(buf: Buffer, c: Chunk): { width: number; height: number } {
  const d = buf.subarray(c.dataStart, c.dataEnd)
  if (c.type === 'VP8 ') {
    if (d.length < 10 || ((d[0] ?? 1) & 1) !== 0) throw fail('MALFORMED')
    if (d[3] !== 0x9d || d[4] !== 0x01 || d[5] !== 0x2a) throw fail('MALFORMED')
    return { width: d.readUInt16LE(6) & 0x3fff, height: d.readUInt16LE(8) & 0x3fff }
  }
  if (d.length < 5 || d[0] !== 0x2f) throw fail('MALFORMED')
  const bits = d.readUInt32LE(1)
  if (bits >>> 29 !== 0) throw fail('MALFORMED')
  return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
}

export interface WebpAnalysis {
  readonly inventory: Inventory
  readonly decision: Decision
}

/** Inspect a WebP and decide whether and how to clean it. Never throws a Reject. */
export function analyzeWebp(buf: Buffer, limits: Limits): WebpAnalysis | { readonly reject: Reject } {
  try {
    const chunks = readChunks(buf, limits)
    const first = chunks[0] as Chunk
    const skips = new Set<ReasonCode>()
    const families = new Set<Family>()
    const notices = new Set<Notice>()
    const orientations: number[] = []
    let c2paCount = 0
    let metadataBytes = 0

    // Layout: simple (one VP8/VP8L chunk) or extended (VP8X first).
    const extended = first.type === 'VP8X'
    let flags = 0
    let canvas: { width: number; height: number } | null = null
    if (extended) {
      if (first.dataEnd - first.dataStart !== 10) throw fail('MALFORMED')
      flags = buf[first.dataStart] ?? 0
      canvas = {
        width: buf.readUIntLE(first.dataStart + 4, 3) + 1,
        height: buf.readUIntLE(first.dataStart + 7, 3) + 1,
      }
    } else if (first.type !== 'VP8 ' && first.type !== 'VP8L') {
      throw fail('MALFORMED')
    }

    const bitstreams = chunks.filter((c) => c.type === 'VP8 ' || c.type === 'VP8L')
    const alph = chunks.filter((c) => c.type === 'ALPH')
    const iccp = chunks.filter((c) => c.type === 'ICCP')
    const vp8x = chunks.filter((c) => c.type === 'VP8X')
    if (vp8x.length > (extended ? 1 : 0) || iccp.length > 1 || alph.length > 1) throw fail('MALFORMED')
    if (iccp.length === 1 && chunks[1] !== iccp[0]) throw fail('MALFORMED')
    if (Boolean(flags & FLAG_ICC) !== (iccp.length === 1)) throw fail('MALFORMED')

    const animated = Boolean(flags & FLAG_ANIMATION) || chunks.some((c) => ANIMATION.has(c.type))
    if (animated) skips.add('ANIMATED')

    let width = canvas?.width ?? 0
    let height = canvas?.height ?? 0
    if (!animated) {
      if (bitstreams.length !== 1) throw fail('MALFORMED')
      const image = bitstreams[0] as Chunk
      const size = bitstreamSize(buf, image)
      if (canvas && (canvas.width !== size.width || canvas.height !== size.height)) throw fail('MALFORMED')
      width = size.width
      height = size.height
      if (alph.length === 1) {
        const a = alph[0] as Chunk
        if (image.type !== 'VP8 ' || chunks.indexOf(a) !== chunks.indexOf(image) - 1) throw fail('MALFORMED')
      }
      if (!extended && chunks.length > 1) skips.add('UNKNOWN_CHUNK')
    }
    if (width * height > limits.maxMegapixels * 1_000_000) skips.add('TOO_LARGE')

    const records: RecordInfo[] = [{ type: 'RIFF', span: { start: 0, end: 12 }, role: 'structure', families: [] }]
    for (const c of chunks) {
      const span = { start: c.start, end: c.end }
      const data = buf.subarray(c.dataStart, c.dataEnd)
      let role: RecordRole
      let fams: Family[] = []
      if (c.type === 'VP8X') role = 'structure'
      else if (IMAGE.has(c.type)) role = 'image'
      else if (c.type === 'ICCP') {
        role = 'display'
        notices.add('icc_retained')
      } else if (METADATA.has(c.type)) {
        role = 'metadata'
        metadataBytes += data.length
        if (metadataBytes > limits.maxInspectedMetadataBytes) throw skip('TOO_LARGE')
        if (c.type === 'EXIF') {
          fams = ['exif']
          orientations.push(...readTiffFacts(data, limits.maxRecords).orientations)
        } else if (c.type === 'XMP ') {
          fams = ['xmp']
          const x = readXmpFacts(data.toString('utf8'), limits)
          orientations.push(...x.orientations)
          if (NS_MULTI_PICTURE.some((ns) => x.namespaces.has(ns))) skips.add('MULTI_PICTURE')
        } else {
          fams = ['c2pa']
          c2paCount++
          if (!looksLikeC2paStore(data)) {
            skips.add('UNKNOWN_CHUNK')
          } else {
            const facts = inspectC2paStore(data, limits.maxRecords)
            notices.add('c2pa_present')
            if (facts.aiGenerated) notices.add('c2pa_ai_generated')
            if (facts.aiEdited) notices.add('c2pa_ai_edited')
            if (facts.watermarkRecorded) notices.add('c2pa_watermark_recorded')
          }
        }
        for (const f of fams) families.add(f)
      } else if (ANIMATION.has(c.type)) {
        role = 'image'
      } else {
        role = 'structure'
        skips.add('UNKNOWN_CHUNK')
      }
      records.push({ type: c.type.trim(), span, role, families: fams })
    }

    if (orientations.some((o) => o !== 1)) skips.add('ORIENTATION_DEPENDENT')
    if (c2paCount > 1) skips.add('C2PA_AMBIGUOUS')
    // Alpha must not be lost: keep the flag check honest for lossy alpha.
    if (alph.length === 1 && !(flags & FLAG_ALPHA)) throw fail('MALFORMED')

    const inventory: Inventory = {
      format: 'webp',
      width,
      height,
      records,
      families: [...families],
      notices: [...notices],
    }
    const code = SKIP_ORDER.find((c) => skips.has(c)) ?? [...skips][0]
    if (code) return { inventory, decision: { kind: 'skip', code } }
    return { inventory, decision: { kind: 'allow', actions: plan(buf, records, flags) } }
  } catch (err) {
    if (err instanceof Reject) return { reject: err }
    throw err
  }
}

/**
 * Copy every non-metadata chunk, omit metadata chunks with their padding,
 * clear the EXIF and XMP flags in VP8X and write the new RIFF size.
 * Those two header fields are the only bytes that change.
 */
function plan(buf: Buffer, records: readonly RecordInfo[], flags: number): Action[] {
  const actions: Action[] = []
  const push = (a: Action): void => {
    const last = actions[actions.length - 1]
    if (a.op !== 'patch' && last && last.op === a.op && last.span.end === a.span.start) {
      actions[actions.length - 1] = { op: a.op, span: { start: last.span.start, end: a.span.end } }
    } else {
      actions.push(a)
    }
  }

  const removed = records.filter((r) => r.role === 'metadata').reduce((n, r) => n + (r.span.end - r.span.start), 0)
  const newFlags = flags & ~METADATA_FLAGS

  push({ op: 'copy', span: { start: 0, end: 4 } })
  if (removed > 0) {
    const size = Buffer.alloc(4)
    size.writeUInt32LE(buf.length - 8 - removed, 0)
    push({ op: 'patch', span: { start: 4, end: 8 }, bytes: size })
  } else {
    push({ op: 'copy', span: { start: 4, end: 8 } })
  }
  push({ op: 'copy', span: { start: 8, end: 12 } })

  for (const r of records.slice(1)) {
    if (r.role === 'metadata') {
      push({ op: 'omit', span: r.span })
    } else if (r.type === 'VP8X' && newFlags !== flags) {
      const at = r.span.start + 8
      push({ op: 'copy', span: { start: r.span.start, end: at } })
      push({ op: 'patch', span: { start: at, end: at + 1 }, bytes: Buffer.from([newFlags]) })
      push({ op: 'copy', span: { start: at + 1, end: r.span.end } })
    } else {
      push({ op: 'copy', span: r.span })
    }
  }
  return actions
}
