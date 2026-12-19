import { Reject } from '../core/errors'
import type { Limits } from '../core/types'
import { readSnapshot } from '../io/snapshot'
import { verifyCopy } from '../verify/verify'
import { analyze, detectFormat } from './analyze'
import { SCHEMA, type VerifyResult } from './results'

/**
 * Fresh audit of an original and a candidate copy. Fails if the original
 * should not have been cleaned (for example, it depends on rotation), if the
 * copy keeps any metadata, or if any image byte or decoded sample differs.
 * Writes nothing.
 */
export async function verifyPair(
  original: { path: string; display: string },
  copy: { path: string; display: string },
  limits: Limits,
): Promise<VerifyResult> {
  const base = { schema: SCHEMA, original: original.display, copy: copy.display } as const
  try {
    const src = await readSnapshot(original.path, limits)
    const out = await readSnapshot(copy.path, limits)
    const analysis = analyze(src.bytes, limits)
    if (analysis.decision instanceof Reject) {
      const r = analysis.decision
      return { ...base, format: analysis.format, status: r.kind === 'skip' ? 'skipped' : 'failed', code: r.code }
    }
    if (detectFormat(out.bytes) !== analysis.format) {
      return { ...base, format: analysis.format, status: 'failed', code: 'VERIFY_FAILED' }
    }
    await verifyCopy(analysis.format, src.bytes, out.bytes, limits)
    return { ...base, format: analysis.format, status: 'verified', code: null }
  } catch (err) {
    if (err instanceof Reject) return { ...base, format: null, status: err.kind === 'skip' ? 'skipped' : 'failed', code: err.code }
    return { ...base, format: null, status: 'failed', code: 'INTERNAL_ERROR' }
  }
}
