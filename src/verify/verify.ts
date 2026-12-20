import { fail } from '../core/errors'
import type { Limits } from '../core/types'
import { decodeSummary, sameSummary, type DecodeSummary } from './isolated'
import { auditCleanJpeg, expectedCleanJpeg } from './jpeg-audit'
import { auditCleanPng, expectedCleanPng } from './png-audit'
import { auditCleanWebp, expectedCleanWebp } from './webp-audit'

const AUDITS: Record<string, { audit: (b: Buffer) => void; expected: (b: Buffer) => Buffer }> = {
  png: { audit: auditCleanPng, expected: expectedCleanPng },
  jpeg: { audit: auditCleanJpeg, expected: expectedCleanJpeg },
  webp: { audit: auditCleanWebp, expected: expectedCleanWebp },
}

/**
 * Check a candidate copy against its original. Throws a Reject on any
 * mismatch. Gates: structure, protected bytes, then decoded samples.
 */
export async function verifyCopy(format: string, original: Buffer, copy: Buffer, limits: Limits): Promise<void> {
  const checks = AUDITS[format]
  if (!checks) throw fail('VERIFY_FAILED')

  try {
    checks.audit(copy)
    if (!copy.equals(checks.expected(original))) throw new Error('protected bytes differ')
  } catch {
    throw fail('VERIFY_FAILED')
  }

  // Decoding happens in a separate, time-limited process (see isolated.ts).
  let before: DecodeSummary
  let after: DecodeSummary
  try {
    before = await decodeSummary(original, limits)
    after = await decodeSummary(copy, limits)
  } catch {
    throw fail('DECODE_FAILED')
  }
  if (!sameSummary(before, after)) throw fail('VERIFY_FAILED')
}
