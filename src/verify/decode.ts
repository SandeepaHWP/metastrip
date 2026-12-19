import sharp from 'sharp'
import type { Limits } from '../core/types'

sharp.cache(false)

export interface Decoded {
  readonly width: number
  readonly height: number
  readonly channels: number
  readonly data: Buffer
}

/**
 * Decode to raw samples with no auto-orientation. Decoder warnings count as
 * failures. sharp is used only for decoding, never to write images.
 */
export async function decodeRaw(bytes: Buffer, limits: Pick<Limits, 'maxMegapixels'>): Promise<Decoded> {
  const { data, info } = await sharp(bytes, {
    failOn: 'warning',
    limitInputPixels: limits.maxMegapixels * 1_000_000,
  })
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { width: info.width, height: info.height, channels: info.channels, data }
}

export function sameDecode(a: Decoded, b: Decoded): boolean {
  return a.width === b.width && a.height === b.height && a.channels === b.channels && a.data.equals(b.data)
}
