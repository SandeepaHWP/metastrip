import { describe, expect, it } from 'vitest'
import { crc32 } from 'node:zlib'
import { DEFAULT_LIMITS } from '../../src/core/limits'
import { applyPlan } from '../../src/core/plan'
import { analyzePng } from '../../src/formats/png'
import { auditCleanPng, expectedCleanPng } from '../../src/verify/png-audit'
import { verifyCopy } from '../../src/verify/verify'
import * as P from '../helpers/png.mts'

function cleaned(src: Buffer): Buffer {
  const r = analyzePng(src, DEFAULT_LIMITS)
  if ('reject' in r) throw new Error('expected allow')
  const d = r.decision
  if (d.kind !== 'allow') throw new Error('expected allow')
  return applyPlan(src, d.actions)
}

/** Flip a byte inside the first IDAT and repair its CRC, so only pixels change. */
function tamperPixels(buf: Buffer): Buffer {
  const out = Buffer.from(buf)
  for (let pos = 8; pos < out.length; ) {
    const len = out.readUInt32BE(pos)
    if (out.toString('latin1', pos + 4, pos + 8) === 'IDAT') {
      const i = pos + 8 + len - 5
      out[i] = (out[i] ?? 0) ^ 0x01
      out.writeUInt32BE(crc32(out.subarray(pos + 4, pos + 8 + len)), pos + 8 + len)
      return out
    }
    pos += 12 + len
  }
  throw new Error('no IDAT')
}

describe('independent audit', () => {
  it('accepts a cleaned copy', () => {
    expect(() => auditCleanPng(cleaned(P.metadataPng()))).not.toThrow()
  })

  it('rejects any remaining metadata carrier', () => {
    expect(() => auditCleanPng(P.metadataPng())).toThrow()
    expect(() => auditCleanPng(P.png(P.ihdr(4, 4), P.tEXt('A', 'b'), ...P.idat(4, 4), P.iend()))).toThrow()
  })

  it('computes the same bytes as the planner', () => {
    const src = P.metadataPng()
    expect(expectedCleanPng(src).equals(cleaned(src))).toBe(true)
  })
})

describe('verifyCopy', () => {
  it('passes a correct copy, including decoded samples', async () => {
    const src = P.metadataPng()
    await expect(verifyCopy('png', src, cleaned(src), DEFAULT_LIMITS)).resolves.toBeUndefined()
  })

  it('passes an RGBA copy', async () => {
    const src = P.png(P.ihdr(9, 7, 8, 6), P.eXIf(1), ...P.idat(9, 7, 4), P.iend())
    await expect(verifyCopy('png', src, cleaned(src), DEFAULT_LIMITS)).resolves.toBeUndefined()
  })

  it('fails a copy that still has metadata', async () => {
    const src = P.metadataPng()
    await expect(verifyCopy('png', src, src, DEFAULT_LIMITS)).rejects.toMatchObject({ code: 'VERIFY_FAILED' })
  })

  it('fails a copy whose pixels changed', async () => {
    const src = P.metadataPng()
    await expect(verifyCopy('png', src, tamperPixels(cleaned(src)), DEFAULT_LIMITS)).rejects.toMatchObject({
      code: 'VERIFY_FAILED',
    })
  })

  it('fails a copy that dropped the colour profile', async () => {
    const src = P.metadataPng()
    const noIcc = P.png(P.ihdr(24, 16), ...P.idat(24, 16, 3, 2), P.iend())
    await expect(verifyCopy('png', src, noIcc, DEFAULT_LIMITS)).rejects.toMatchObject({ code: 'VERIFY_FAILED' })
  })
})
