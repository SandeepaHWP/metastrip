import * as fc from 'fast-check'
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_LIMITS } from '../../src/core/limits'
import { applyPlan } from '../../src/core/plan'
import { analyzeWebp } from '../../src/formats/webp'
import { auditCleanWebp, expectedCleanWebp } from '../../src/verify/webp-audit'
import * as W from '../helpers/webp.mts'

let source: Buffer

beforeAll(async () => {
  const base = await W.baseWebp({ width: 16, height: 16, alpha: true, icc: true })
  source = W.extended(base, { width: 16, height: 16 }, [W.exif(), W.xmpChunk(W.xmp()), W.c2pa()])
})

describe('WebP parser properties', () => {
  it('any allowed result matches the independent audit and expected bytes', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 100_000 }), fc.integer({ min: 1, max: 255 }), (at, mask) => {
        const mutated = Buffer.from(source)
        const pos = at % mutated.length
        mutated[pos] = (mutated[pos] ?? 0) ^ mask
        const r = analyzeWebp(mutated, DEFAULT_LIMITS)
        if ('reject' in r) return
        const d = r.decision
        if (d.kind !== 'allow') return
        const out = applyPlan(mutated, d.actions)
        expect(() => auditCleanWebp(out)).not.toThrow()
        expect(out.equals(expectedCleanWebp(mutated))).toBe(true)
      }),
      { numRuns: 3000 },
    )
  })

  it('never throws on random chunks', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 512 }), (tail) => {
        const head = Buffer.from('RIFF\0\0\0\0WEBP', 'latin1')
        head.writeUInt32LE(tail.length + 4, 4)
        expect(analyzeWebp(Buffer.concat([head, tail]), DEFAULT_LIMITS)).toBeDefined()
      }),
      { numRuns: 3000 },
    )
  })
})
