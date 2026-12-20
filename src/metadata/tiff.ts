import { fail } from '../core/errors'

const EXIF_PREFIX = Buffer.from('Exif\0\0', 'latin1')
const TAG_ORIENTATION = 0x0112
const TAG_EXIF_IFD = 0x8769
const TAG_COLOR_SPACE = 0xa001
const TAG_INTEROP_IFD = 0xa005
const TAG_INTEROP_INDEX = 0x0001
const TYPE_ASCII = 2
const TYPE_SHORT = 3
const TYPE_LONG = 4

/** Orientation value 0 means "present but unreadable". */
export const ORIENTATION_INVALID = 0

export interface TiffFacts {
  /** Every Orientation entry in IFD0. */
  readonly orientations: number[]
  /** EXIF ColorSpace: 1 is sRGB, 0xFFFF is uncalibrated. */
  readonly colorSpace: number | null
  /** Interoperability index, such as "R98" (sRGB) or "R03" (Adobe RGB). */
  readonly interop: string | null
}

interface Entry {
  readonly tag: number
  readonly type: number
  readonly count: number
  /** Offset of the 4-byte value/offset field. */
  readonly field: number
}

/**
 * Read the display-relevant facts of a TIFF/EXIF block: orientation and the
 * EXIF colour space. Accepts data with or without a leading "Exif\0\0".
 * Throws on malformed structure.
 */
export function readTiffFacts(input: Uint8Array, maxRecords: number): TiffFacts {
  let data = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  if (data.length >= 6 && data.subarray(0, 6).equals(EXIF_PREFIX)) data = data.subarray(6)
  if (data.length < 8) throw fail('METADATA_MALFORMED')

  let little: boolean
  if (data[0] === 0x49 && data[1] === 0x49) little = true
  else if (data[0] === 0x4d && data[1] === 0x4d) little = false
  else throw fail('METADATA_MALFORMED')

  const u16 = (o: number): number => (little ? data.readUInt16LE(o) : data.readUInt16BE(o))
  const u32 = (o: number): number => (little ? data.readUInt32LE(o) : data.readUInt32BE(o))
  if (u16(2) !== 42) throw fail('METADATA_MALFORMED')

  const visited = new Set<number>()
  const readIfd = (offset: number): Entry[] => {
    if (visited.has(offset)) throw fail('METADATA_MALFORMED')
    visited.add(offset)
    if (offset < 8 || offset + 2 > data.length) throw fail('METADATA_MALFORMED')
    const count = u16(offset)
    if (count > maxRecords || offset + 2 + count * 12 > data.length) throw fail('METADATA_MALFORMED')
    const entries: Entry[] = []
    for (let i = 0; i < count; i++) {
      const e = offset + 2 + i * 12
      entries.push({ tag: u16(e), type: u16(e + 2), count: u32(e + 4), field: e + 8 })
    }
    return entries
  }
  const pointer = (e: Entry): number => {
    if (e.type !== TYPE_LONG || e.count !== 1) throw fail('METADATA_MALFORMED')
    return u32(e.field)
  }

  const ifd0 = readIfd(u32(4))
  const orientations: number[] = []
  let colorSpace: number | null = null
  let interop: string | null = null

  for (const e of ifd0) {
    if (e.tag !== TAG_ORIENTATION) continue
    const v = e.type === TYPE_SHORT && e.count === 1 ? u16(e.field) : ORIENTATION_INVALID
    orientations.push(v >= 1 && v <= 8 ? v : ORIENTATION_INVALID)
  }

  const exifEntry = ifd0.find((e) => e.tag === TAG_EXIF_IFD)
  if (exifEntry) {
    const exif = readIfd(pointer(exifEntry))
    const cs = exif.find((e) => e.tag === TAG_COLOR_SPACE)
    if (cs && cs.type === TYPE_SHORT && cs.count === 1) colorSpace = u16(cs.field)
    const interopEntry = exif.find((e) => e.tag === TAG_INTEROP_IFD)
    if (interopEntry) {
      const idx = readIfd(pointer(interopEntry)).find((e) => e.tag === TAG_INTEROP_INDEX)
      if (idx && idx.type === TYPE_ASCII && idx.count <= 4) {
        interop = data.toString('latin1', idx.field, idx.field + idx.count).replace(/\0+$/, '')
      }
    }
  }

  return { orientations, colorSpace, interop }
}

/** Every Orientation entry in IFD0. Empty when absent. */
export function readTiffOrientations(input: Uint8Array, maxRecords: number): number[] {
  return readTiffFacts(input, maxRecords).orientations
}
