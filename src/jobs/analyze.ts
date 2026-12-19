import { Reject, skip } from '../core/errors'
import type { Decision, Format, Inventory, Limits } from '../core/types'
import { analyzePng, isPng } from '../formats/png'

export type DetectedFormat = Format | 'unknown'

/** Identify the format by signature, never by file extension. */
export function detectFormat(bytes: Uint8Array): DetectedFormat {
  if (isPng(bytes)) return 'png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  const tag = (o: number): string => Buffer.from(bytes.subarray(o, o + 4)).toString('latin1')
  if (bytes.length >= 12 && tag(0) === 'RIFF' && tag(8) === 'WEBP') return 'webp'
  return 'unknown'
}

export interface Analysis {
  readonly format: DetectedFormat
  readonly inventory: Inventory | null
  /** An allow decision, or the Reject that stops this file. */
  readonly decision: Extract<Decision, { kind: 'allow' }> | Reject
}

export function analyze(bytes: Buffer, limits: Limits): Analysis {
  const format = detectFormat(bytes)
  if (format !== 'png') return { format, inventory: null, decision: skip('FORMAT_UNSUPPORTED') }
  const result = analyzePng(bytes, limits)
  if ('reject' in result) return { format, inventory: null, decision: result.reject }
  const { inventory, decision } = result
  if (decision.kind === 'allow') return { format, inventory, decision }
  return { format, inventory, decision: new Reject(decision.kind, decision.code as Reject['code']) }
}
