import { describe, expect, it } from 'vitest'
import { DEFAULT_LIMITS } from '../../src/core/limits'

describe('DEFAULT_LIMITS', () => {
  it('matches the planned initial budgets', () => {
    expect(DEFAULT_LIMITS.maxInputBytes).toBe(128 * 1024 * 1024)
    expect(DEFAULT_LIMITS.maxMegapixels).toBe(40)
    expect(DEFAULT_LIMITS.maxJobs).toBe(2)
  })

  it('cannot be modified at runtime', () => {
    expect(Object.isFrozen(DEFAULT_LIMITS)).toBe(true)
  })
})
