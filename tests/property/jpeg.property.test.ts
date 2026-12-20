import * as fc from 'fast-check'
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_LIMITS } from '../../src/core/limits'
import { applyPlan } from '../../src/core/plan'
import { analyzeJpeg } from '../../src/formats/jpeg'
import { auditCleanJpeg, expectedCleanJpeg } from '../../src/verify/jpeg-audit'
import * as J from '../helpers/jpeg.mts'

let source: Buffer

beforeAll(async () => {
  const base = await J.baseJpeg({ width: 16, height: 16, progressive: true })
  source = J.withSegments(base, J.jfif(), J.exif(), J.comment('Synthetic'), ...J.app11(J.c2paStore(), 2))
})

describe('JPEG parser properties', () => {
  it('any allowed result matches the independent audit and expected bytes', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000 }), fc.integer({ min: 1, max: 255 }), (at, mask) => {
        const mutated = Buffer.from(source)
        const pos = at % mutated.length
        mutated[pos] = (mutated[pos] ?? 0) ^ mask
        const r = analyzeJpeg(mutated, DEFAULT_LIMITS)
        if ('reject' in r) return
        const d = r.decision
        if (d.kind !== 'allow') return
        const out = applyPlan(mutated, d.actions)
        expect(() => auditCleanJpeg(out)).not.toThrow()
        expect(out.equals(expectedCleanJpeg(mutated))).toBe(true)
      }),
      { numRuns: 3000 },
    )
  })

  it('never throws on random bytes after SOI', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 512 }), (tail) => {
        const r = analyzeJpeg(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), tail]), DEFAULT_LIMITS)
        expect(r).toBeDefined()
      }),
      { numRuns: 3000 },
    )
  })
})
