import type { Limits } from './types'

const MiB = 1024 * 1024

/** Conservative initial budgets from the plan. Tunable later. */
export const DEFAULT_LIMITS: Limits = Object.freeze({
  maxInputBytes: 128 * MiB,
  maxMegapixels: 40,
  maxInspectedMetadataBytes: 16 * MiB,
  maxExpandedMetadataBytes: 32 * MiB,
  maxRecords: 10_000,
  maxDepth: 32,
  phaseTimeoutMs: 30_000,
  maxJobs: 2,
})
