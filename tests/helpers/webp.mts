/*
 * Builds synthetic WebP files for tests. sharp encodes the base image (tests
 * only; metastrip itself never encodes). Metadata chunks are built byte by
 * byte and assembled into an extended (VP8X) file. Never use real photos.
 */
import sharp from 'sharp'
import { c2paStore, tiff, xmp } from './png.mts'

export { c2paStore, xmp }

export interface Part {
  readonly type: string
  readonly data: Buffer
}

export function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.write(type, 0, 'latin1')
  head.writeUInt32LE(data.length, 4)
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)])
}

export function riff(...chunks: Buffer[]): Buffer {
  const body = Buffer.concat(chunks)
  const head = Buffer.from('RIFF\0\0\0\0WEBP', 'latin1')
  head.writeUInt32LE(body.length + 4, 4)
  return Buffer.concat([head, body])
}

export function parts(webp: Buffer): Part[] {
  const out: Part[] = []
  for (let at = 12; at < webp.length; ) {
    const len = webp.readUInt32LE(at + 4)
    out.push({ type: webp.toString('latin1', at, at + 4), data: webp.subarray(at + 8, at + 8 + len) })
    at += 8 + len + (len % 2)
  }
  return out
}

export const types = (webp: Buffer): string[] => parts(webp).map((p) => p.type)

/** A real, decodable WebP with no metadata. */
export async function baseWebp(
  options: { width?: number; height?: number; lossless?: boolean; alpha?: boolean; icc?: boolean } = {},
): Promise<Buffer> {
  const { width = 32, height = 24, lossless = false, alpha = false, icc = false } = options
  const channels = alpha ? 4 : 3
  const raw = Buffer.alloc(width * height * channels)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * channels
      raw[o] = (17 * x + 3 * y) & 0xff
      raw[o + 1] = (5 * x + 13 * y) & 0xff
      raw[o + 2] = (x * x + 7 * y) & 0xff
      if (alpha) raw[o + 3] = (x * 11 + y * 2) & 0xff
    }
  }
  let img = sharp(raw, { raw: { width, height, channels } })
  if (icc) img = img.withIccProfile('srgb')
  return img.webp({ quality: 90, lossless }).toBuffer()
}

export function vp8x(flags: number, width: number, height: number): Buffer {
  const d = Buffer.alloc(10)
  d[0] = flags
  d.writeUIntLE(width - 1, 4, 3)
  d.writeUIntLE(height - 1, 7, 3)
  return chunk('VP8X', d)
}

/**
 * Rebuild `base` as an extended file: VP8X, ICCP, ALPH, the bitstream, then
 * `after`. Flags are computed from the chunks unless `flags` is given.
 */
export function extended(
  base: Buffer,
  size: { width: number; height: number },
  after: Buffer[] = [],
  options: { flags?: number; before?: Buffer[] } = {},
): Buffer {
  const ps = parts(base).filter((p) => p.type !== 'VP8X')
  const pick = (t: string) => ps.filter((p) => p.type === t).map((p) => chunk(p.type, p.data))
  const extraTypes = after.map((c) => c.toString('latin1', 0, 4))
  const vp8l = ps.find((p) => p.type === 'VP8L')
  const vp8lAlpha = vp8l ? Boolean((vp8l.data.readUInt32LE(1) >>> 28) & 1) : false
  const flags =
    options.flags ??
    ((ps.some((p) => p.type === 'ICCP') ? 0x20 : 0) |
      (ps.some((p) => p.type === 'ALPH') || vp8lAlpha ? 0x10 : 0) |
      (extraTypes.includes('EXIF') ? 0x08 : 0) |
      (extraTypes.includes('XMP ') ? 0x04 : 0))
  return riff(
    vp8x(flags, size.width, size.height),
    ...pick('ICCP'),
    ...(options.before ?? []),
    ...pick('ALPH'),
    ...pick('VP8 '),
    ...pick('VP8L'),
    ...after,
  )
}

export const exif = (orientation: number | null = 1, prefix = false): Buffer =>
  chunk('EXIF', Buffer.concat([prefix ? Buffer.from('Exif\0\0', 'latin1') : Buffer.alloc(0), tiff(orientation)]))
export const xmpChunk = (packet: string): Buffer => chunk('XMP ', Buffer.from(packet, 'utf8'))
export const c2pa = (opts?: Parameters<typeof c2paStore>[0]): Buffer => chunk('C2PA', c2paStore(opts))
