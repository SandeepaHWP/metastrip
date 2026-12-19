import { fail } from '../core/errors'

const EXIF_PREFIX = Buffer.from('Exif\0\0', 'latin1')
const TAG_ORIENTATION = 0x0112
const TYPE_SHORT = 3

/** Orientation value 0 means "present but unreadable". */
export const ORIENTATION_INVALID = 0

/**
 * Read every Orientation entry in IFD0 of a TIFF/EXIF block.
 * Returns an empty list when the tag is absent. Throws on malformed structure.
 * Accepts data with or without a leading "Exif\0\0" identifier.
 */
export function readTiffOrientations(input: Uint8Array, maxRecords: number): number[] {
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
  const ifd = u32(4)
  if (ifd < 8 || ifd + 2 > data.length) throw fail('METADATA_MALFORMED')
  const count = u16(ifd)
  if (count > maxRecords) throw fail('METADATA_MALFORMED')
  // Entries plus the 4-byte next-IFD pointer must fit.
  if (ifd + 2 + count * 12 + 4 > data.length) throw fail('METADATA_MALFORMED')

  const values: number[] = []
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12
    if (u16(entry) !== TAG_ORIENTATION) continue
    const type = u16(entry + 2)
    const n = u32(entry + 4)
    if (type !== TYPE_SHORT || n !== 1) {
      values.push(ORIENTATION_INVALID)
      continue
    }
    const v = u16(entry + 8)
    values.push(v >= 1 && v <= 8 ? v : ORIENTATION_INVALID)
  }
  return values
}
