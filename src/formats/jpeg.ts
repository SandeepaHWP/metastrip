import { fail, Reject, skip, type ReasonCode } from '../core/errors'
import type { Action, Decision, Family, Inventory, Limits, Notice, RecordInfo, RecordRole } from '../core/types'
import { assembleIccProfile, type IccFragment } from '../metadata/icc'
import { inspectC2paStore, looksLikeC2paStore } from '../metadata/jumbf'
import { inspectPhotoshopResources, PHOTOSHOP_ID } from '../metadata/photoshop'
import { readTiffFacts } from '../metadata/tiff'
import { NS_MULTI_PICTURE, readXmpFacts, type XmpFacts } from '../metadata/xmp'

const ID = {
  jfif: Buffer.from('JFIF\0', 'latin1'),
  jfxx: Buffer.from('JFXX\0', 'latin1'),
  exif: Buffer.from('Exif\0\0', 'latin1'),
  xmp: Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1'),
  xmpExtension: Buffer.from('http://ns.adobe.com/xmp/extension/\0', 'latin1'),
  icc: Buffer.from('ICC_PROFILE\0', 'latin1'),
  mpf: Buffer.from('MPF\0', 'latin1'),
  adobe: Buffer.from('Adobe', 'latin1'),
  ducky: Buffer.from('Ducky', 'latin1'),
  jumbf: Buffer.from('JP', 'latin1'),
}

const SOI = 0xd8
const EOI = 0xd9
const SOS = 0xda
const DRI = 0xdd
const COM = 0xfe
/** Start-of-frame markers. C4 (DHT), C8 (JPG) and CC (DAC) are not frames. */
const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])
/** 8-bit Huffman baseline, extended sequential and progressive. */
const SUPPORTED_SOF = new Set([0xc0, 0xc1, 0xc2])
/** Coding tables and restart interval: copied unchanged. */
const TABLES = new Set([0xc4, 0xdb, DRI])
/** Arithmetic tables, line count and hierarchical expansion. */
const UNSUPPORTED_CODING = new Set([0xcc, 0xdc, 0xdf])

/** Skip reasons, most fundamental first. The first one present is reported. */
const SKIP_ORDER: readonly ReasonCode[] = [
  'JPEG_PROFILE_UNSUPPORTED',
  'TOO_LARGE',
  'MULTI_PICTURE',
  'APPENDED_DATA',
  'UNKNOWN_SEGMENT',
  'PHOTOSHOP_RESOURCE_UNSUPPORTED',
  'THUMBNAIL_UNSUPPORTED',
  'ICC_INCOMPLETE',
  'ORIENTATION_DEPENDENT',
  'COLOR_DEPENDENT',
  'C2PA_AMBIGUOUS',
]

export function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === SOI && bytes[2] === 0xff
}

interface Segment {
  readonly kind: 'segment'
  readonly marker: number
  /** Includes any fill bytes before the marker. */
  readonly start: number
  readonly payloadStart: number
  readonly end: number
}

interface Scan {
  readonly kind: 'scan'
  readonly start: number
  readonly end: number
}

type Item = Segment | Scan

const isRestart = (m: number): boolean => m >= 0xd0 && m <= 0xd7

/**
 * Scan entropy-coded data from `pos`. Returns the offset of the 0xFF that
 * begins the next marker (including fill bytes). Stuffed FF 00 and restart
 * markers belong to the scan. Restarts must be in sequence and only appear
 * when a restart interval was defined.
 */
function scanEntropy(buf: Buffer, pos: number, restartsAllowed: boolean): number {
  let expected = 0
  for (;;) {
    const ff = buf.indexOf(0xff, pos)
    if (ff < 0) throw fail('MALFORMED')
    let q = ff + 1
    while (q < buf.length && buf[q] === 0xff) q++
    if (q >= buf.length) throw fail('MALFORMED')
    const next = buf[q] ?? 0
    if (next === 0x00 || isRestart(next)) {
      if (q !== ff + 1) throw fail('MALFORMED')
      if (isRestart(next)) {
        if (!restartsAllowed || next - 0xd0 !== expected) throw fail('MALFORMED')
        expected = (expected + 1) & 7
      }
      pos = q + 1
      continue
    }
    return ff
  }
}

/** Walk all markers and scans from SOI through EOI. */
function walk(buf: Buffer, limits: Limits): { items: Item[]; end: number } {
  const items: Item[] = [{ kind: 'segment', marker: SOI, start: 0, payloadStart: 2, end: 2 }]
  let pos = 2
  let restartInterval = 0
  for (;;) {
    if (items.length > limits.maxRecords) throw skip('TOO_LARGE')
    const start = pos
    if (buf[pos] !== 0xff) throw fail('MALFORMED')
    while (buf[pos] === 0xff) pos++
    if (pos >= buf.length) throw fail('MALFORMED')
    const marker = buf[pos] ?? 0
    pos++
    if (marker === EOI) {
      items.push({ kind: 'segment', marker, start, payloadStart: pos, end: pos })
      return { items, end: pos }
    }
    if (marker === 0x00 || marker === 0x01 || marker === SOI || isRestart(marker)) throw fail('MALFORMED')
    if (pos + 2 > buf.length) throw fail('MALFORMED')
    const length = buf.readUInt16BE(pos)
    const end = pos + length
    if (length < 2 || end > buf.length) throw fail('MALFORMED')
    items.push({ kind: 'segment', marker, start, payloadStart: pos + 2, end })
    if (marker === DRI) {
      if (length !== 4) throw fail('MALFORMED')
      restartInterval = buf.readUInt16BE(pos + 2)
    }
    pos = end
    if (marker === SOS) {
      const scanEnd = scanEntropy(buf, pos, restartInterval > 0)
      if (scanEnd > pos) items.push({ kind: 'scan', start: pos, end: scanEnd })
      pos = scanEnd
    }
  }
}

function markerName(m: number): string {
  if (m === SOI) return 'SOI'
  if (m === EOI) return 'EOI'
  if (m === SOS) return 'SOS'
  if (m === COM) return 'COM'
  if (m === 0xc4) return 'DHT'
  if (m === 0xdb) return 'DQT'
  if (m === DRI) return 'DRI'
  if (SOF.has(m)) return `SOF${m - 0xc0}`
  if (m >= 0xe0 && m <= 0xef) return `APP${m - 0xe0}`
  return `0xFF${m.toString(16).toUpperCase()}`
}

interface Fragment {
  readonly sequence: number
  readonly data: Buffer
}

/** Join APP11 JUMBF fragments. Each repeats the box header; the first keeps it. */
function assembleJumbf(fragments: readonly Fragment[]): Buffer {
  const first = fragments[0]?.data
  if (!first || first.length < 8) throw fail('METADATA_MALFORMED')
  const lbox = first.readUInt32BE(0)
  const headerLength = lbox === 1 ? 16 : 8
  if (first.length < headerLength) throw fail('METADATA_MALFORMED')
  const header = first.subarray(0, headerLength)
  const parts: Buffer[] = []
  fragments.forEach((f, i) => {
    if (f.sequence !== i + 1) throw fail('METADATA_MALFORMED')
    if (i === 0) {
      parts.push(f.data)
    } else {
      if (!f.data.subarray(0, headerLength).equals(header)) throw fail('METADATA_MALFORMED')
      parts.push(f.data.subarray(headerLength))
    }
  })
  const store = Buffer.concat(parts)
  const declared = lbox === 1 ? Number(first.readBigUInt64BE(8)) : lbox === 0 ? store.length : lbox
  if (declared !== store.length) throw fail('METADATA_MALFORMED')
  return store
}

interface ExtendedPart {
  readonly total: number
  readonly offset: number
  readonly data: Buffer
}

/** Join Extended XMP parts by offset. Gaps, overlaps or a size mismatch fail. */
function assembleExtendedXmp(parts: readonly ExtendedPart[], maxBytes: number): string {
  const total = parts[0]?.total ?? 0
  if (total > maxBytes) throw skip('TOO_LARGE')
  const sorted = [...parts].sort((a, b) => a.offset - b.offset)
  let cursor = 0
  for (const p of sorted) {
    if (p.total !== total || p.offset !== cursor) throw fail('METADATA_MALFORMED')
    cursor += p.data.length
  }
  if (cursor !== total) throw fail('METADATA_MALFORMED')
  return Buffer.concat(sorted.map((p) => p.data)).toString('utf8')
}

function plan(records: readonly RecordInfo[]): Action[] {
  const actions: Action[] = []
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

export interface JpegAnalysis {
  readonly inventory: Inventory
  readonly decision: Decision
}

/** Inspect a JPEG and decide whether and how to clean it. Never throws a Reject. */
export function analyzeJpeg(buf: Buffer, limits: Limits): JpegAnalysis | { readonly reject: Reject } {
  try {
    if (!isJpeg(buf)) throw fail('MALFORMED')
    const { items, end } = walk(buf, limits)

    const skips = new Set<ReasonCode>()
    const records: RecordInfo[] = []
    const families = new Set<Family>()
    const notices = new Set<Notice>()
    const orientations: number[] = []
    const icc: IccFragment[] = []
    const jumbf = new Map<number, Fragment[]>()
    const extended = new Map<string, ExtendedPart[]>()
    let extendedRef: string | null = null
    let colorNeedsExif = false
    let frame: { marker: number; precision: number; height: number; width: number; components: number } | null = null
    let scans = 0
    let metadataBytes = 0

    const useXmp = (facts: XmpFacts): void => {
      orientations.push(...facts.orientations)
      if (NS_MULTI_PICTURE.some((ns) => facts.namespaces.has(ns))) skips.add('MULTI_PICTURE')
      if (facts.extendedGuid !== null) {
        if (extendedRef !== null && extendedRef !== facts.extendedGuid) throw fail('METADATA_MALFORMED')
        extendedRef = facts.extendedGuid
      }
    }

    for (const item of items) {
      const span = { start: item.start, end: item.end }
      if (item.kind === 'scan') {
        records.push({ type: 'scan', span, role: 'image', families: [] })
        continue
      }
      const m = item.marker
      const p = buf.subarray(item.payloadStart, item.end)
      const starts = (id: Buffer): boolean => p.length >= id.length && p.subarray(0, id.length).equals(id)
      const record = (role: RecordRole, fams: readonly Family[] = []): void => {
        records.push({ type: markerName(m), span, role, families: fams })
      }
      const metadata = (fams: readonly Family[]): void => {
        metadataBytes += p.length
        if (metadataBytes > limits.maxInspectedMetadataBytes) throw skip('TOO_LARGE')
        for (const f of fams) families.add(f)
        record('metadata', fams)
      }
      const unknown = (): void => {
        skips.add('UNKNOWN_SEGMENT')
        record('structure')
      }

      if (m === SOI || m === EOI) {
        record('structure')
      } else if (SOF.has(m)) {
        if (frame || p.length < 6) throw fail('MALFORMED')
        const components = p[5] ?? 0
        if (p.length !== 6 + 3 * components) throw fail('MALFORMED')
        frame = { marker: m, precision: p[0] ?? 0, height: p.readUInt16BE(1), width: p.readUInt16BE(3), components }
        record('image')
      } else if (m === SOS) {
        if (!frame || p.length < 1 || p.length !== 4 + 2 * (p[0] ?? 0)) throw fail('MALFORMED')
        scans++
        record('image')
      } else if (TABLES.has(m)) {
        record('image')
      } else if (UNSUPPORTED_CODING.has(m)) {
        skips.add('JPEG_PROFILE_UNSUPPORTED')
        record('image')
      } else if (m === COM) {
        metadata(['text'])
      } else if (m === 0xe0) {
        if (starts(ID.jfif)) {
          if (p.length < 14) throw fail('METADATA_MALFORMED')
          const thumbnail = (p[12] ?? 0) * (p[13] ?? 0) * 3
          if (p.length !== 14 + thumbnail) throw fail('METADATA_MALFORMED')
          if (thumbnail > 0) skips.add('THUMBNAIL_UNSUPPORTED')
          record('display')
        } else if (starts(ID.jfxx)) {
          skips.add('THUMBNAIL_UNSUPPORTED')
          record('structure')
        } else unknown()
      } else if (m === 0xe1) {
        if (starts(ID.exif)) {
          metadata(['exif'])
          const t = readTiffFacts(p.subarray(ID.exif.length), limits.maxRecords)
          orientations.push(...t.orientations)
          // Uncalibrated or Adobe RGB colour is only signalled by EXIF here.
          if (t.colorSpace === 0xffff || t.interop === 'R03') colorNeedsExif = true
        } else if (starts(ID.xmpExtension)) {
          metadata(['xmp'])
          const body = p.subarray(ID.xmpExtension.length)
          if (body.length < 40) throw fail('METADATA_MALFORMED')
          const guid = body.toString('latin1', 0, 32)
          const parts = extended.get(guid) ?? []
          parts.push({ total: body.readUInt32BE(32), offset: body.readUInt32BE(36), data: body.subarray(40) })
          extended.set(guid, parts)
        } else if (starts(ID.xmp)) {
          metadata(['xmp'])
          useXmp(readXmpFacts(p.subarray(ID.xmp.length).toString('utf8'), limits))
        } else unknown()
      } else if (m === 0xe2) {
        if (starts(ID.icc)) {
          if (p.length < 14) throw fail('METADATA_MALFORMED')
          icc.push({ sequence: p[12] ?? 0, total: p[13] ?? 0, data: p.subarray(14) })
          record('display')
        } else if (starts(ID.mpf)) {
          skips.add('MULTI_PICTURE')
          record('structure')
        } else unknown()
      } else if (m === 0xeb) {
        if (starts(ID.jumbf) && p.length >= 16) {
          const instance = p.readUInt16BE(2)
          const fragments = jumbf.get(instance) ?? []
          fragments.push({ sequence: p.readUInt32BE(4), data: p.subarray(8) })
          jumbf.set(instance, fragments)
          metadata(['c2pa'])
        } else unknown()
      } else if (m === 0xec) {
        if (starts(ID.ducky)) metadata(['text'])
        else unknown()
      } else if (m === 0xed) {
        if (starts(PHOTOSHOP_ID)) {
          const ps = inspectPhotoshopResources(p.subarray(PHOTOSHOP_ID.length), limits.maxRecords)
          if (!ps.removable) skips.add('PHOTOSHOP_RESOURCE_UNSUPPORTED')
          metadata(ps.families)
        } else unknown()
      } else if (m === 0xee) {
        if (!starts(ID.adobe)) unknown()
        else if (p.length < 12) throw fail('METADATA_MALFORMED')
        else record('display')
      } else {
        unknown()
      }
    }

    if (!frame || scans === 0) throw fail('MALFORMED')
    if (end !== buf.length) skips.add('APPENDED_DATA')

    // Colour profile: kept, but must be complete and valid.
    if (icc.length > 0) {
      try {
        assembleIccProfile(icc, limits.maxInspectedMetadataBytes)
        notices.add('icc_retained')
      } catch (err) {
        if (err instanceof Reject && err.kind === 'skip') skips.add(err.code)
        else throw err
      }
    }

    // Content Credentials: one manifest store, possibly split over APP11 segments.
    if (jumbf.size > 1) skips.add('C2PA_AMBIGUOUS')
    for (const fragments of jumbf.values()) {
      const first = fragments[0]?.data
      if (!first || !looksLikeC2paStore(first)) {
        skips.add('UNKNOWN_SEGMENT')
        continue
      }
      const facts = inspectC2paStore(assembleJumbf(fragments), limits.maxRecords)
      notices.add('c2pa_present')
      if (facts.aiGenerated) notices.add('c2pa_ai_generated')
      if (facts.aiEdited) notices.add('c2pa_ai_edited')
      if (facts.watermarkRecorded) notices.add('c2pa_watermark_recorded')
    }

    // Extended XMP: one packet, referenced by the standard packet when present.
    if (extended.size > 1) throw fail('METADATA_MALFORMED')
    if (extendedRef !== null && !extended.has(extendedRef)) throw fail('METADATA_MALFORMED')
    for (const [guid, parts] of extended) {
      if (extendedRef !== null && guid !== extendedRef) throw fail('METADATA_MALFORMED')
      useXmp(readXmpFacts(assembleExtendedXmp(parts, limits.maxExpandedMetadataBytes), limits))
    }

    const supported =
      SUPPORTED_SOF.has(frame.marker) &&
      frame.precision === 8 &&
      (frame.components === 1 || frame.components === 3) &&
      frame.width > 0 &&
      frame.height > 0
    if (!supported) skips.add('JPEG_PROFILE_UNSUPPORTED')
    if (frame.width * frame.height > limits.maxMegapixels * 1_000_000) skips.add('TOO_LARGE')
    if (orientations.some((o) => o !== 1)) skips.add('ORIENTATION_DEPENDENT')
    if (colorNeedsExif && icc.length === 0) skips.add('COLOR_DEPENDENT')

    const inventory: Inventory = {
      format: 'jpeg',
      width: frame.width,
      height: frame.height,
      records,
      families: [...families],
      notices: [...notices],
    }
    // Any skip blocks the clean, even one missing from the priority list.
    const code = SKIP_ORDER.find((c) => skips.has(c)) ?? [...skips][0]
    const decision: Decision = code ? { kind: 'skip', code } : { kind: 'allow', actions: plan(records) }
    return { inventory, decision }
  } catch (err) {
    if (err instanceof Reject) return { reject: err }
    throw err
  }
}
