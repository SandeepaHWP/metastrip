import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REASONS } from '../../src/core/errors'

describe('documentation', () => {
  it('explains every reason code in docs/troubleshooting.md', () => {
    const doc = readFileSync(join(__dirname, '..', '..', 'docs', 'troubleshooting.md'), 'utf8')
    const missing = Object.keys(REASONS).filter((code) => !doc.includes(`\`${code}\``))
    expect(missing).toEqual([])
  })
})
