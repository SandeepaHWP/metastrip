import { deflateSync, inflateSync } from 'node:zlib'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { DEFAULT_LIMITS } from '../../src/core/limits'
import { applyPlan } from '../../src/core/plan'
import { analyzePng } from '../../src/formats/png'
import { decodeRaw, sameDecode } from '../../src/verify/decode'
import { verifyCopy } from '../../src/verify/verify'
import * as P from '../helpers/png.mts'

const NAMES: Record<number, string> = { 0: 'gray', 2: 'RGB', 3: 'palette', 4: 'gray+alpha', 6: 'RGBA' }

function clean(src: Buffer): Buffer {
  const r = analyzePng(src, DEFAULT_LIMITS)
  if ('reject' in r) throw new Error(`rejected: ${r.reject.code}`)
  const d = r.decision
  if (d.kind !== 'allow') throw new Error(`not allowed: ${d.code}`)
  return applyPlan(src, d.actions)
}

const metadata = [P.eXIf(1), P.xmpChunk({ orientation: 1 }), P.tEXt('Author', 'Synthetic author'), P.caBX()]

describe('every PNG colour type, bit depth and interlace method', () => {
  for (const { colorType, depth } of P.VALID_PROFILES) {
    for (const interlace of [0, 1] as const) {
      const name = `${NAMES[colorType]} ${depth}-bit${interlace ? ' interlaced' : ''}`
      it(`${name}: removes metadata and decodes identically`, async () => {
        const src = P.image({ colorType, depth, interlace, before: metadata, after: [P.tIME()] })
        const out = clean(src)
        expect(out.length).toBeLessThan(src.length)
        await expect(verifyCopy('png', src, out, DEFAULT_LIMITS)).resolves.toBeUndefined()
      })
    }
  }
})

describe('transparency and display chunks', () => {
  for (const colorType of [0, 2, 3] as const) {
    it(`keeps tRNS for ${NAMES[colorType]}`, async () => {
      const src = P.image({ colorType, depth: 8, transparency: true, before: [P.eXIf(1)] })
      const out = clean(src)
      expect(out.includes(Buffer.from('tRNS'))).toBe(true)
      await expect(verifyCopy('png', src, out, DEFAULT_LIMITS)).resolves.toBeUndefined()
    })
  }

  it('keeps gAMA, sBIT, pHYs and bKGD', async () => {
    const display = [
      P.chunk('gAMA', Buffer.from([0, 0, 0xb1, 0x8f])),
      P.chunk('sBIT', Buffer.from([5, 6, 5])),
      P.chunk('pHYs', Buffer.from([0, 0, 0x0b, 0x13, 0, 0, 0x0b, 0x13, 1])),
      P.chunk('bKGD', Buffer.from([0, 1, 0, 2, 0, 3])),
    ]
    const src = P.image({ colorType: 2, depth: 8, before: [...display, P.eXIf(1)] })
    const out = clean(src)
    for (const t of ['gAMA', 'sBIT', 'pHYs', 'bKGD']) expect(out.includes(Buffer.from(t))).toBe(true)
    await expect(verifyCopy('png', src, out, DEFAULT_LIMITS)).resolves.toBeUndefined()
  })
})

/** Raw samples of P.image() for 8-bit RGB, computed independently of the decoder. */
function expectedRgb8(width: number, height: number): Buffer {
  const out = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 3; c++) out[(y * width + x) * 3 + c] = (17 * x + 3 * y + 31 * c + x * y * 7) % 256
  return out
}

describe('native decoding', () => {
  it('returns the stored samples exactly, with no colour conversion', async () => {
    const plain = P.image({ colorType: 2, depth: 8 })
    expect((await decodeRaw(plain, DEFAULT_LIMITS)).data.equals(expectedRgb8(13, 11))).toBe(true)

    // A wide-gamut profile must not change the decoded samples.
    const p3: Buffer = await sharp(Buffer.alloc(4 * 4 * 3, 90), { raw: { width: 4, height: 4, channels: 3 } })
      .withIccProfile('p3')
      .png()
      .toBuffer()
    const iccp = P.chunk('iCCP', Buffer.concat([Buffer.from('P3\0\0', 'latin1'), deflateSync(inflatedIcc(p3))]))
    const withProfile = P.image({ colorType: 2, depth: 8, before: [iccp] })
    expect((await decodeRaw(withProfile, DEFAULT_LIMITS)).data.equals(expectedRgb8(13, 11))).toBe(true)
  })

  it('keeps grayscale as one channel', async () => {
    const r = await decodeRaw(P.image({ colorType: 0, depth: 8 }), DEFAULT_LIMITS)
    expect(r.channels).toBe(1)
  })
})

/** The decompressed ICC profile inside a PNG's iCCP chunk. */
function inflatedIcc(png: Buffer): Buffer {
  const at = png.indexOf('iCCP')
  const len = png.readUInt32BE(at - 4)
  const data = png.subarray(at + 4, at + 4 + len)
  return inflateSync(data.subarray(data.indexOf(0) + 2))
}

describe('16-bit precision', () => {
  it('decodes 16-bit images at 16 bits and sees low-byte differences', async () => {
    const a = P.image({ colorType: 0, depth: 16 })
    const raw = await decodeRaw(a, DEFAULT_LIMITS)
    expect(raw.depth).toBe('ushort')

    // Same image with one sample's low byte changed.
    const b = P.png(
      P.ihdr(2, 1, 16, 0),
      P.chunk('IDAT', deflateSync(Buffer.from([0, 0x12, 0x34, 0x56, 0x78]))),
      P.iend(),
    )
    const c = P.png(
      P.ihdr(2, 1, 16, 0),
      P.chunk('IDAT', deflateSync(Buffer.from([0, 0x12, 0x35, 0x56, 0x78]))),
      P.iend(),
    )
    expect(sameDecode(await decodeRaw(b, DEFAULT_LIMITS), await decodeRaw(c, DEFAULT_LIMITS))).toBe(false)
  })
})
