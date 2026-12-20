import sharp from 'sharp'
import type { Limits } from '../core/types'

sharp.cache(false)

export interface Decoded {
  readonly width: number
  readonly height: number
  readonly channels: number
  /** Sample depth of the raw data: 8 or 16 bits. */
  readonly depth: 'uchar' | 'ushort'
  readonly data: Buffer
}

/** Colour spaces decoded at 16 bits per sample. */
const SIXTEEN_BIT = new Set(['grey16', 'rgb16'])

/**
 * Decode to the image's native samples: no colour-profile conversion, no
 * auto-orientation, and 16-bit images kept at 16 bits. By default sharp
 * converts to 8-bit sRGB, which can map different pixels to the same output
 * and hide a change; keepIccProfile() and the native colour space prevent
 * that. Decoder warnings count as failures. sharp never writes images here.
 */
export async function decodeRaw(bytes: Buffer, limits: Pick<Limits, 'maxMegapixels'>): Promise<Decoded> {
  const options = { failOn: 'warning', limitInputPixels: limits.maxMegapixels * 1_000_000 } as const
  const meta = await sharp(bytes, options).metadata()
  const space = meta.space ?? ''
  const depth = SIXTEEN_BIT.has(space) ? 'ushort' : 'uchar'
  let pipeline = sharp(bytes, options).keepIccProfile()
  if (SIXTEEN_BIT.has(space) || space === 'b-w') pipeline = pipeline.toColourspace(space)
  const { data, info } = await pipeline.raw({ depth }).toBuffer({ resolveWithObject: true })
  return { width: info.width, height: info.height, channels: info.channels, depth, data }
}

export function sameDecode(a: Decoded, b: Decoded): boolean {
  return (
    a.width === b.width &&
    a.height === b.height &&
    a.channels === b.channels &&
    a.depth === b.depth &&
    a.data.equals(b.data)
  )
}
