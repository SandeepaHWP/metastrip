import { fail } from '../core/errors'
import type { Family } from '../core/types'

export const PHOTOSHOP_ID = Buffer.from('Photoshop 3.0\0', 'latin1')

const IPTC_IIM = 0x0404
const EXIF_RESOURCES = new Set([0x0422, 0x0423])
const XMP_RESOURCE = 0x0424

/**
 * Photoshop image resources that only describe the file, carry previews or
 * hold print settings. Viewers do not use them to draw the image, so a block
 * made only of these can be removed. Anything else (paths, clipping paths,
 * pixel aspect ratio, colour profiles, unknown ids) blocks the clean.
 */
const REMOVABLE = new Set([
  0x03ed, // resolution info
  0x03f3, // print flags
  0x03f5, // colour halftoning
  0x03f8, // colour transfer functions
  0x0404, // IPTC-IIM
  0x0406, // JPEG quality
  0x0408, // grid and guides
  0x0409, // thumbnail (Photoshop 4)
  0x040a, // copyright flag
  0x040b, // URL
  0x040c, // thumbnail
  0x0414, // document IDs
  0x041a, // slices
  0x041e, // URL list
  0x0421, // version info
  0x0422, // EXIF data 1
  0x0423, // EXIF data 3
  0x0424, // XMP
  0x0425, // IPTC digest
  0x0426, // print scale
  0x043a, // print information
  0x043b, // print style
  0x2710, // print flags information
])

export interface PhotoshopFacts {
  readonly families: Family[]
  /** False if any resource is not known to be removable. */
  readonly removable: boolean
  readonly count: number
}

/** Walk 8BIM image resources. Throws on malformed lengths. */
export function inspectPhotoshopResources(data: Buffer, maxRecords: number): PhotoshopFacts {
  const families = new Set<Family>()
  let removable = true
  let count = 0
  let pos = 0
  while (pos < data.length) {
    // Some writers pad the block with zeros.
    if (data.subarray(pos).every((b) => b === 0)) break
    if (++count > maxRecords) throw fail('METADATA_MALFORMED')
    if (pos + 12 > data.length) throw fail('METADATA_MALFORMED')
    if (data.toString('latin1', pos, pos + 4) !== '8BIM') {
      removable = false
      break
    }
    const id = data.readUInt16BE(pos + 4)
    const nameLength = data[pos + 6] ?? 0
    const nameField = 1 + nameLength + ((1 + nameLength) % 2)
    const sizeAt = pos + 6 + nameField
    if (sizeAt + 4 > data.length) throw fail('METADATA_MALFORMED')
    const size = data.readUInt32BE(sizeAt)
    const end = sizeAt + 4 + size
    if (end > data.length) throw fail('METADATA_MALFORMED')

    if (id === IPTC_IIM) families.add('iptc')
    else if (EXIF_RESOURCES.has(id)) families.add('exif')
    else if (id === XMP_RESOURCE) families.add('xmp')
    if (!REMOVABLE.has(id)) removable = false

    pos = end + (size % 2)
  }
  return { families: [...families], removable, count }
}
