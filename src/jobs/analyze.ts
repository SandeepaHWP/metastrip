import { Reject, skip } from '../core/errors'
import type { Decision, Format, Inventory, Limits } from '../core/types'
import { analyzeJpeg, isJpeg } from '../formats/jpeg'
import { analyzePng, isPng } from '../formats/png'
import { analyzeWebp, isWebp } from '../formats/webp'

export type DetectedFormat = Format | 'unknown'

/** Identify the format by signature, never by file extension. */
export function detectFormat(bytes: Uint8Array): DetectedFormat {
  if (isPng(bytes)) return 'png'
  if (isJpeg(bytes)) return 'jpeg'
  if (isWebp(bytes)) return 'webp'
  return 'unknown'
}

export interface Analysis {
  readonly format: DetectedFormat
  readonly inventory: Inventory | null
  /** An allow decision, or the Reject that stops this file. */
  readonly decision: Extract<Decision, { kind: 'allow' }> | Reject
}

const ANALYZERS = {
  png: analyzePng,
  jpeg: analyzeJpeg,
  webp: analyzeWebp,
} as const

export function analyze(bytes: Buffer, limits: Limits): Analysis {
  const format = detectFormat(bytes)
  if (format === 'unknown') return { format, inventory: null, decision: skip('FORMAT_UNSUPPORTED') }
  const result = ANALYZERS[format](bytes, limits)
  if ('reject' in result) return { format, inventory: null, decision: result.reject }
  const { inventory, decision } = result
  if (decision.kind === 'allow') return { format, inventory, decision }
  return { format, inventory, decision: new Reject(decision.kind, decision.code as Reject['code']) }
}
