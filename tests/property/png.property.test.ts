import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { DEFAULT_LIMITS } from '../../src/core/limits'
import { applyPlan } from '../../src/core/plan'
import { analyzePng } from '../../src/formats/png'
import { auditCleanPng } from '../../src/verify/png-audit'
import * as P from '../helpers/png.mts'

const SOURCE = P.metadataPng(12, 8)

describe('PNG parser properties', () => {
  it('never allows a file truncated at any byte', () => {
    for (let cut = 0; cut < SOURCE.length; cut++) {
      const r = analyzePng(SOURCE.subarray(0, cut), DEFAULT_LIMITS)
      expect('reject' in r ? r.reject.kind : r.decision.kind).toBe('fail')
    }
  })

  it('any allowed result produces a copy that passes the independent audit', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: SOURCE.length - 1 }), fc.integer({ min: 1, max: 255 }), (pos, mask) => {
        const mutated = Buffer.from(SOURCE)
        mutated[pos] = (mutated[pos] ?? 0) ^ mask
        const r = analyzePng(mutated, DEFAULT_LIMITS)
        if ('reject' in r) return
        const d = r.decision
        if (d.kind !== 'allow') return
        expect(() => auditCleanPng(applyPlan(mutated, d.actions))).not.toThrow()
      }),
      { numRuns: 2000 },
    )
  })

  it('never throws on random bytes after the signature', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 512 }), (tail) => {
        const r = analyzePng(Buffer.concat([P.SIGNATURE, tail]), DEFAULT_LIMITS)
        expect('reject' in r || r.decision.kind !== undefined).toBe(true)
      }),
      { numRuns: 2000 },
    )
  })
})
