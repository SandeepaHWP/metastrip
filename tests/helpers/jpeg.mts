/*
 * Builds synthetic JPEG files for tests. sharp encodes the base image (tests
 * only; metastrip itself never encodes). Metadata segments are built byte by
 * byte and spliced in. Never use real photos.
 */
import sharp from 'sharp'
import { c2paStore, tiff, xmp } from './png.mts'

export { c2paStore, xmp }

export function segment(marker: number, payload: Uint8Array): Buffer {
  if (payload.length + 2 > 0xffff) throw new Error('segment too large')
  const head = Buffer.from([0xff, marker, 0, 0])
  head.writeUInt16BE(payload.length + 2, 2)
  return Buffer.concat([head, payload])
}

const latin1 = (s: string): Buffer => Buffer.from(s, 'latin1')

/** A real, decodable JPEG with no metadata. */
export async function baseJpeg(
  options: { width?: number; height?: number; progressive?: boolean; icc?: boolean; gray?: boolean } = {},
): Promise<Buffer> {
  const { width = 32, height = 24, progressive = false, icc = false, gray = false } = options
  const raw = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 3
      raw[o] = (17 * x + 3 * y) & 0xff
      raw[o + 1] = (5 * x + 13 * y) & 0xff
      raw[o + 2] = (x * x + 7 * y) & 0xff
    }
  }
  let img = sharp(raw, { raw: { width, height, channels: 3 } })
  if (gray) img = img.greyscale()
  if (icc) img = img.withIccProfile('srgb')
  return img.jpeg({ quality: 90, progressive }).toBuffer()
}

/** Offsets of every marker outside scan data, in order. */
export function markers(jpeg: Buffer): { marker: number; start: number; end: number }[] {
  const out: { marker: number; start: number; end: number }[] = []
  let i = 2
  while (i < jpeg.length) {
    const m = jpeg[i + 1] as number
    if (m === 0xd9) {
      out.push({ marker: m, start: i, end: i + 2 })
      break
    }
    const end = i + 2 + jpeg.readUInt16BE(i + 2)
    out.push({ marker: m, start: i, end })
    i = end
    if (m === 0xda) {
      while (!(jpeg[i] === 0xff && jpeg[i + 1] !== 0 && !((jpeg[i + 1] as number) >= 0xd0 && (jpeg[i + 1] as number) <= 0xd7))) i++
    }
  }
  return out
}

/** Insert segments right after SOI. */
export function withSegments(jpeg: Buffer, ...segments: Buffer[]): Buffer {
  return Buffer.concat([jpeg.subarray(0, 2), ...segments, jpeg.subarray(2)])
}

/** Insert segments right before the nth SOS (0-based). */
export function beforeScan(jpeg: Buffer, n: number, ...segments: Buffer[]): Buffer {
  const sos = markers(jpeg).filter((m) => m.marker === 0xda)[n]
  if (!sos) throw new Error('no such scan')
  return Buffer.concat([jpeg.subarray(0, sos.start), ...segments, jpeg.subarray(sos.start)])
}

/** Remove every segment with the given marker. */
export function withoutMarker(jpeg: Buffer, marker: number): Buffer {
  const parts: Buffer[] = []
  let cursor = 0
  for (const m of markers(jpeg)) {
    if (m.marker !== marker) continue
    parts.push(jpeg.subarray(cursor, m.start))
    cursor = m.end
  }
  parts.push(jpeg.subarray(cursor))
  return Buffer.concat(parts)
}

export function jfif(thumbnail: { width: number; height: number } | null = null): Buffer {
  const t = thumbnail ?? { width: 0, height: 0 }
  const body = Buffer.concat([
    latin1('JFIF\0'),
    Buffer.from([1, 1, 0, 0, 1, 0, 1, t.width, t.height]),
    Buffer.alloc(t.width * t.height * 3, 0x80),
  ])
  return segment(0xe0, body)
}

/** EXIF APP1 with optional orientation, colour space and interop index. */
export function exif(options: { orientation?: number | null; colorSpace?: number; interop?: string } = {}): Buffer {
  const { orientation = 1, colorSpace, interop } = options
  if (colorSpace === undefined && interop === undefined) return segment(0xe1, Buffer.concat([latin1('Exif\0\0'), tiff(orientation)]))

  // IFD0: [Orientation], ExifIFD → Exif IFD: [ColorSpace], [InteropIFD] → Interop IFD: InteropIndex
  const entry = (tag: number, type: number, count: number, value: Buffer): Buffer => {
    const e = Buffer.alloc(12)
    e.writeUInt16LE(tag, 0)
    e.writeUInt16LE(type, 2)
    e.writeUInt32LE(count, 4)
    value.copy(e, 8)
    return e
  }
  const short = (v: number): Buffer => {
    const b = Buffer.alloc(4)
    b.writeUInt16LE(v, 0)
    return b
  }
  const long = (v: number): Buffer => {
    const b = Buffer.alloc(4)
    b.writeUInt32LE(v, 0)
    return b
  }
  const ifd = (entries: Buffer[]): Buffer => {
    const n = Buffer.alloc(2)
    n.writeUInt16LE(entries.length, 0)
    return Buffer.concat([n, ...entries, Buffer.alloc(4)])
  }
  const ifd0Count = (orientation === null ? 0 : 1) + 1
  const exifCount = (colorSpace === undefined ? 0 : 1) + (interop === undefined ? 0 : 1)
  const ifd0At = 8
  const exifAt = ifd0At + 2 + 12 * ifd0Count + 4
  const interopAt = exifAt + 2 + 12 * exifCount + 4

  const ifd0 = ifd([
    ...(orientation === null ? [] : [entry(0x0112, 3, 1, short(orientation))]),
    entry(0x8769, 4, 1, long(exifAt)),
  ])
  const exifIfd = ifd([
    ...(colorSpace === undefined ? [] : [entry(0xa001, 3, 1, short(colorSpace))]),
    ...(interop === undefined ? [] : [entry(0xa005, 4, 1, long(interopAt))]),
  ])
  const interopIfd = interop === undefined ? Buffer.alloc(0) : ifd([entry(0x0001, 2, 4, latin1(`${interop}\0`))])
  const head = Buffer.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0])
  return segment(0xe1, Buffer.concat([latin1('Exif\0\0'), head, ifd0, exifIfd, interopIfd]))
}

export const xmpSegment = (packet: string): Buffer =>
  segment(0xe1, Buffer.concat([latin1('http://ns.adobe.com/xap/1.0/\0'), Buffer.from(packet, 'utf8')]))

/** A standard XMP packet that declares an Extended XMP GUID, plus extra attributes. */
export function xmpPacket(extraAttributes = '', extraNamespaces = ''): string {
  return [
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    `<rdf:Description rdf:about="" xmlns:xmpNote="http://ns.adobe.com/xmp/note/" ${extraNamespaces} ${extraAttributes}/>`,
    '</rdf:RDF></x:xmpmeta>',
  ].join('')
}

/** Split an Extended XMP packet into APP1 segments. */
export function extendedXmp(guid: string, packet: string, parts: number, options: { gapAt?: number } = {}): Buffer[] {
  const data = Buffer.from(packet, 'utf8')
  const size = Math.ceil(data.length / parts)
  const out: Buffer[] = []
  for (let i = 0, offset = 0; offset < data.length; i++, offset += size) {
    if (options.gapAt === i) continue
    const head = Buffer.alloc(8)
    head.writeUInt32BE(data.length, 0)
    head.writeUInt32BE(offset, 4)
    out.push(
      segment(
        0xe1,
        Buffer.concat([latin1('http://ns.adobe.com/xmp/extension/\0'), latin1(guid), head, data.subarray(offset, offset + size)]),
      ),
    )
  }
  return out
}

/** The ICC profile bytes inside a JPEG's ICC_PROFILE segments. */
export function extractIcc(jpeg: Buffer): Buffer {
  const parts = markers(jpeg)
    .filter((m) => m.marker === 0xe2)
    .map((m) => jpeg.subarray(m.start + 4 + 14, m.end))
  return Buffer.concat(parts)
}

/** Split an ICC profile into APP2 segments. `order` reorders or drops pieces (1-based). */
export function iccSegments(profile: Buffer, parts: number, order?: number[]): Buffer[] {
  const size = Math.ceil(profile.length / parts)
  const pieces = Array.from({ length: parts }, (_, i) =>
    segment(0xe2, Buffer.concat([latin1('ICC_PROFILE\0'), Buffer.from([i + 1, parts]), profile.subarray(i * size, (i + 1) * size)])),
  )
  return (order ?? pieces.map((_, i) => i + 1)).map((n) => pieces[n - 1] as Buffer)
}

/** Split a JUMBF store into APP11 segments, repeating the box header. */
export function app11(store: Buffer, parts: number, options: { instance?: number; order?: number[] } = {}): Buffer[] {
  const header = store.subarray(0, 8)
  const body = store.subarray(8)
  const size = Math.ceil(body.length / parts)
  const pieces = Array.from({ length: parts }, (_, i) => {
    const ci = Buffer.alloc(8)
    ci.write('JP', 0, 'latin1')
    ci.writeUInt16BE(options.instance ?? 1, 2)
    ci.writeUInt32BE(i + 1, 4)
    return segment(0xeb, Buffer.concat([ci, header, body.subarray(i * size, (i + 1) * size)]))
  })
  return (options.order ?? pieces.map((_, i) => i + 1)).map((n) => pieces[n - 1] as Buffer)
}

/** Photoshop APP13 with the given image resources. */
export function photoshop(resources: { id: number; data: Buffer }[]): Buffer {
  const blocks = resources.map(({ id, data }) => {
    const head = Buffer.alloc(12)
    head.write('8BIM', 0, 'latin1')
    head.writeUInt16BE(id, 4)
    // Empty Pascal name, padded to two bytes.
    head.writeUInt32BE(data.length, 8)
    return Buffer.concat([head, data, Buffer.alloc(data.length % 2)])
  })
  return segment(0xed, Buffer.concat([latin1('Photoshop 3.0\0'), ...blocks]))
}

/** IPTC-IIM record with a synthetic caption. */
export const iptc = (): Buffer => Buffer.concat([Buffer.from([0x1c, 0x02, 0x78, 0x00, 0x09]), latin1('Synthetic')])

export const comment = (text: string): Buffer => segment(0xfe, latin1(text))
export const adobe = (transform = 1): Buffer => segment(0xee, Buffer.concat([latin1('Adobe'), Buffer.from([0, 100, 0, 0, 0, 0, transform])]))
export const ducky = (): Buffer => segment(0xec, Buffer.concat([latin1('Ducky'), Buffer.from([1, 0, 4, 0, 0, 0, 90, 0, 0])]))
export const mpf = (): Buffer => segment(0xe2, Buffer.concat([latin1('MPF\0'), Buffer.from('II*\0\x08\0\0\0\0\0\0\0\0\0', 'latin1')]))
export const app = (marker: number, text: string): Buffer => segment(marker, latin1(text))

/**
 * Hand-built grayscale JPEG skeleton for parser-only tests (not decodable).
 * `entropy` is placed after the SOS header.
 */
export function skeleton(entropy: number[], options: { restartInterval?: number; sof?: number; precision?: number; components?: number } = {}): Buffer {
  const { restartInterval, sof = 0xc0, precision = 8, components = 1 } = options
  const comps = Array.from({ length: components }, (_, i) => [i + 1, 0x11, 0]).flat()
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(sof, Buffer.from([precision, 0, 8, 0, 8, components, ...comps])),
    ...(restartInterval === undefined ? [] : [segment(0xdd, Buffer.from([restartInterval >> 8, restartInterval & 0xff]))]),
    segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
    Buffer.from(entropy),
    Buffer.from([0xff, 0xd9]),
  ])
}
