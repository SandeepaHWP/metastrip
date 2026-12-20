import { crc32, inflateSync } from 'node:zlib'
import { fail, Reject, skip, type ReasonCode } from '../core/errors'
import type { Action, Decision, Family, Inventory, Limits, Notice, RecordInfo, RecordRole } from '../core/types'
import { inspectC2paStore } from '../metadata/jumbf'
import { readTiffOrientations } from '../metadata/tiff'
import { readXmpOrientations } from '../metadata/xmp'

export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const MAX_CHUNK_LENGTH = 0x7fffffff

/** Display records that are copied unchanged and must come before IDAT. */
const DISPLAY = new Set(['PLTE', 'tRNS', 'iCCP', 'sRGB', 'gAMA', 'cHRM', 'sBIT', 'bKGD', 'pHYs', 'hIST'])
/** Metadata carriers that are removed. */
const METADATA = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME', 'caBX'])
const ANIMATION = new Set(['acTL', 'fcTL', 'fdAT'])
const HDR = new Set(['cICP', 'mDCV', 'cLLI'])

const VALID_DEPTHS: Record<number, readonly number[]> = {
  0: [1, 2, 4, 8, 16],
  2: [8, 16],
  3: [1, 2, 4, 8],
  4: [8, 16],
  6: [8, 16],
}

export function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && PNG_SIGNATURE.equals(bytes.subarray(0, 8))
}

interface Chunk {
  readonly type: string
  readonly start: number
  readonly dataStart: number
  readonly dataEnd: number
  readonly end: number
}

interface Facts {
  supportedProfile: boolean
  animated: boolean
  hdr: boolean
  unknown: boolean
  orientations: number[]
  c2paCount: number
}

export interface PngAnalysis {
  readonly inventory: Inventory
  readonly decision: Decision
}

/** Walk every chunk: lengths, type bytes, CRCs, IEND and end of file. */
function readChunks(buf: Buffer, limits: Limits): Chunk[] {
  if (!isPng(buf)) throw fail('MALFORMED')
  const chunks: Chunk[] = []
  let pos = 8
  for (;;) {
    if (chunks.length >= limits.maxRecords) throw skip('TOO_LARGE')
    if (pos + 12 > buf.length) throw fail('MALFORMED')
    const length = buf.readUInt32BE(pos)
    if (length > MAX_CHUNK_LENGTH) throw fail('MALFORMED')
    const dataStart = pos + 8
    const dataEnd = dataStart + length
    const end = dataEnd + 4
    if (end > buf.length) throw fail('MALFORMED')
    for (let i = pos + 4; i < pos + 8; i++) {
      const c = buf[i] ?? 0
      const letter = (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a)
      if (!letter) throw fail('MALFORMED')
    }
    const type = buf.toString('latin1', pos + 4, pos + 8)
    if (crc32(buf.subarray(pos + 4, dataEnd)) !== buf.readUInt32BE(dataEnd)) throw fail('BAD_CHECKSUM')
    chunks.push({ type, start: pos, dataStart, dataEnd, end })
    pos = end
    if (type === 'IEND') break
  }
  if (pos !== buf.length) throw fail('TRAILING_DATA')
  return chunks
}

/** Shared budget for metadata bytes inspected and decompressed. */
class Budget {
  inspected = 0
  expanded = 0
  constructor(private readonly limits: Limits) {}

  inspect(n: number): void {
    this.inspected += n
    if (this.inspected > this.limits.maxInspectedMetadataBytes) throw skip('TOO_LARGE')
  }

  inflate(data: Uint8Array): Buffer {
    const remaining = this.limits.maxExpandedMetadataBytes - this.expanded
    let out: Buffer
    try {
      out = inflateSync(data, { maxOutputLength: Math.max(1, remaining) })
    } catch (err) {
      if ((err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw skip('TOO_LARGE')
      throw fail('METADATA_MALFORMED')
    }
    this.expanded += out.length
    return out
  }
}

function readKeyword(data: Buffer): { keyword: string; rest: number } {
  const nul = data.indexOf(0)
  if (nul < 1 || nul > 79) throw fail('METADATA_MALFORMED')
  for (let i = 0; i < nul; i++) {
    const c = data[i] ?? 0
    if (!((c >= 32 && c <= 126) || c >= 161)) throw fail('METADATA_MALFORMED')
  }
  return { keyword: data.toString('latin1', 0, nul), rest: nul + 1 }
}

/** Decode an ImageMagick-style "Raw profile type" hex payload. */
function decodeRawProfile(text: string): Buffer {
  const m = /^\n[^\n]*\n\s*(\d+)\n([0-9a-fA-F\s]*)$/.exec(text)
  if (!m?.[1] || m[2] === undefined) throw fail('METADATA_MALFORMED')
  const hex = m[2].replace(/\s+/g, '')
  const length = Number(m[1])
  if (hex.length !== length * 2) throw fail('METADATA_MALFORMED')
  return Buffer.from(hex, 'hex')
}

const XMP_APP1_ID = Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1')
const EXIF_ID = Buffer.from('Exif\0\0', 'latin1')

/** Classify a text chunk by keyword and collect any orientation it declares. */
function inspectText(keyword: string, text: Buffer, facts: Facts, limits: Limits): Family[] {
  if (keyword === 'XML:com.adobe.xmp') {
    facts.orientations.push(...readXmpOrientations(text.toString('utf8'), limits))
    return ['xmp']
  }
  if (!keyword.startsWith('Raw profile type ')) return ['text']

  const kind = keyword.slice('Raw profile type '.length).toLowerCase()
  const raw = decodeRawProfile(text.toString('latin1'))
  switch (kind) {
    case 'exif':
    case 'app1':
      if (raw.subarray(0, 6).equals(EXIF_ID)) {
        facts.orientations.push(...readTiffOrientations(raw, limits.maxRecords))
        return ['exif']
      }
      if (raw.subarray(0, XMP_APP1_ID.length).equals(XMP_APP1_ID)) {
        facts.orientations.push(...readXmpOrientations(raw.subarray(XMP_APP1_ID.length).toString('utf8'), limits))
        return ['xmp']
      }
      throw skip('LEGACY_PROFILE_UNSUPPORTED')
    case 'xmp':
      facts.orientations.push(...readXmpOrientations(raw.toString('utf8'), limits))
      return ['xmp']
    case 'iptc':
    case '8bim':
      return ['iptc']
    default:
      // Includes embedded ICC ("icc", "icm") profiles, which affect colour.
      throw skip('LEGACY_PROFILE_UNSUPPORTED')
  }
}

function inspectMetadata(buf: Buffer, chunk: Chunk, facts: Facts, notices: Set<Notice>, budget: Budget, limits: Limits): Family[] {
  const data = buf.subarray(chunk.dataStart, chunk.dataEnd)
  budget.inspect(data.length)
  switch (chunk.type) {
    case 'eXIf':
      facts.orientations.push(...readTiffOrientations(data, limits.maxRecords))
      return ['exif']
    case 'tIME':
      if (data.length !== 7) throw fail('METADATA_MALFORMED')
      return ['timestamp']
    case 'tEXt': {
      const { keyword, rest } = readKeyword(data)
      return inspectText(keyword, data.subarray(rest), facts, limits)
    }
    case 'zTXt': {
      const { keyword, rest } = readKeyword(data)
      if (data[rest] !== 0) throw fail('METADATA_MALFORMED')
      return inspectText(keyword, budget.inflate(data.subarray(rest + 1)), facts, limits)
    }
    case 'iTXt': {
      const { keyword, rest } = readKeyword(data)
      const compressed = data[rest]
      const method = data[rest + 1]
      if ((compressed !== 0 && compressed !== 1) || method !== 0) throw fail('METADATA_MALFORMED')
      const langEnd = data.indexOf(0, rest + 2)
      if (langEnd < 0) throw fail('METADATA_MALFORMED')
      const transEnd = data.indexOf(0, langEnd + 1)
      if (transEnd < 0) throw fail('METADATA_MALFORMED')
      const body = data.subarray(transEnd + 1)
      return inspectText(keyword, compressed === 1 ? budget.inflate(body) : body, facts, limits)
    }
    case 'caBX': {
      facts.c2paCount++
      const c2pa = inspectC2paStore(data, limits.maxRecords)
      notices.add('c2pa_present')
      if (c2pa.aiGenerated) notices.add('c2pa_ai_generated')
      if (c2pa.aiEdited) notices.add('c2pa_ai_edited')
      if (c2pa.watermarkRecorded) notices.add('c2pa_watermark_recorded')
      return ['c2pa']
    }
    default:
      throw new Error(`unhandled metadata chunk ${chunk.type}`)
  }
}

function roleOf(type: string): RecordRole | null {
  if (type === 'IHDR' || type === 'IEND') return 'structure'
  if (type === 'IDAT') return 'image'
  if (DISPLAY.has(type)) return 'display'
  if (METADATA.has(type)) return 'metadata'
  return null
}

function decide(facts: Facts): ReasonCode | null {
  if (!facts.supportedProfile) return 'PNG_PROFILE_UNSUPPORTED'
  if (facts.animated) return 'ANIMATED'
  if (facts.hdr) return 'HDR_UNSUPPORTED'
  if (facts.unknown) return 'UNKNOWN_CHUNK'
  if (facts.orientations.some((o) => o !== 1)) return 'ORIENTATION_DEPENDENT'
  if (facts.c2paCount > 1) return 'C2PA_AMBIGUOUS'
  return null
}

function plan(records: readonly RecordInfo[]): Action[] {
  const actions: Action[] = [{ op: 'copy', span: { start: 0, end: 8 } }]
  for (const r of records) {
    const op = r.role === 'metadata' ? 'omit' : 'copy'
    const last = actions[actions.length - 1]
    if (last && last.op === op && last.span.end === r.span.start) {
      actions[actions.length - 1] = { op, span: { start: last.span.start, end: r.span.end } }
    } else {
      actions.push({ op, span: r.span })
    }
  }
  return actions
}

/** Inspect a PNG and decide whether and how to clean it. Never throws a Reject. */
export function analyzePng(buf: Buffer, limits: Limits): PngAnalysis | { readonly reject: Reject } {
  try {
    const chunks = readChunks(buf, limits)

    // Structure and ordering.
    const ihdr = chunks[0]
    if (!ihdr || ihdr.type !== 'IHDR' || ihdr.dataEnd - ihdr.dataStart !== 13) throw fail('MALFORMED')
    const width = buf.readUInt32BE(ihdr.dataStart)
    const height = buf.readUInt32BE(ihdr.dataStart + 4)
    const depth = buf[ihdr.dataStart + 8] ?? 0
    const colorType = buf[ihdr.dataStart + 9] ?? 0
    const compression = buf[ihdr.dataStart + 10]
    const filter = buf[ihdr.dataStart + 11]
    const interlace = buf[ihdr.dataStart + 12] ?? 0
    if (width === 0 || height === 0 || width > MAX_CHUNK_LENGTH || height > MAX_CHUNK_LENGTH) throw fail('MALFORMED')
    if (!VALID_DEPTHS[colorType]?.includes(depth)) throw fail('MALFORMED')
    if (compression !== 0 || filter !== 0 || interlace > 1) throw fail('MALFORMED')
    if (width * height > limits.maxMegapixels * 1_000_000) throw skip('TOO_LARGE')

    const seen = new Set<string>()
    let idatState: 'before' | 'inside' | 'after' = 'before'
    for (const [i, c] of chunks.entries()) {
      if (c.type === 'IHDR' && i !== 0) throw fail('MALFORMED')
      if (c.type === 'IEND' && c.dataEnd !== c.dataStart) throw fail('MALFORMED')
      if (c.type === 'IDAT') {
        if (idatState === 'after') throw fail('MALFORMED')
        idatState = 'inside'
      } else if (idatState === 'inside') {
        idatState = 'after'
      }
      if (DISPLAY.has(c.type)) {
        if (seen.has(c.type) || idatState !== 'before') throw fail('MALFORMED')
        seen.add(c.type)
      }
    }
    if (idatState === 'before') throw fail('MALFORMED')
    if (colorType === 3 && !seen.has('PLTE')) throw fail('MALFORMED')
    if ((colorType === 0 || colorType === 4) && seen.has('PLTE')) throw fail('MALFORMED')

    // Classify every record and inspect metadata before deciding.
    const facts: Facts = {
      supportedProfile: depth === 8 && (colorType === 2 || colorType === 6) && interlace === 0,
      animated: false,
      hdr: false,
      unknown: false,
      orientations: [],
      c2paCount: 0,
    }
    const notices = new Set<Notice>()
    const budget = new Budget(limits)
    const families = new Set<Family>()
    const records: RecordInfo[] = []
    for (const c of chunks) {
      const span = { start: c.start, end: c.end }
      const role = roleOf(c.type)
      if (role === null) {
        if (ANIMATION.has(c.type)) facts.animated = true
        else if (HDR.has(c.type)) facts.hdr = true
        else facts.unknown = true
        records.push({ type: c.type, span, role: 'structure', families: [] })
        continue
      }
      const fams = role === 'metadata' ? inspectMetadata(buf, c, facts, notices, budget, limits) : []
      for (const f of fams) families.add(f)
      if (c.type === 'iCCP') notices.add('icc_retained')
      records.push({ type: c.type, span, role, families: fams })
    }

    const inventory: Inventory = {
      format: 'png',
      width,
      height,
      records,
      families: [...families],
      notices: [...notices],
    }
    const code = decide(facts)
    const decision: Decision = code ? { kind: 'skip', code } : { kind: 'allow', actions: plan(records) }
    return { inventory, decision }
  } catch (err) {
    if (err instanceof Reject) return { reject: err }
    throw err
  }
}
