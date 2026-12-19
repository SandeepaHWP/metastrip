import { fail } from '../core/errors'
import type { Limits } from '../core/types'
import { decodeRaw, sameDecode, type Decoded } from './decode'
import { auditCleanPng, expectedCleanPng } from './png-audit'

/**
 * Check a candidate copy against its original. Throws a Reject on any
 * mismatch. Gates: structure, protected bytes, then decoded samples.
 */
export async function verifyCopy(format: string, original: Buffer, copy: Buffer, limits: Limits): Promise<void> {
  if (format !== 'png') throw fail('VERIFY_FAILED')

  try {
    auditCleanPng(copy)
    if (!copy.equals(expectedCleanPng(original))) throw new Error('protected bytes differ')
  } catch {
    throw fail('VERIFY_FAILED')
  }

  let before: Decoded
  let after: Decoded
  try {
    before = await decodeRaw(original, limits)
    after = await decodeRaw(copy, limits)
  } catch {
    throw fail('DECODE_FAILED')
  }
  if (!sameDecode(before, after)) throw fail('VERIFY_FAILED')
}
