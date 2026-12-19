import type { ReasonCode } from '../core/errors'
import type { Family, Notice } from '../core/types'
import type { DetectedFormat } from './analyze'

export const SCHEMA = 1

export type CleanStatus = 'verified' | 'unchanged' | 'eligible' | 'skipped' | 'failed'

/** One result per input for `clean`. Contains no metadata values. */
export interface CleanResult {
  readonly schema: typeof SCHEMA
  readonly id: number
  readonly input: string
  readonly output: string | null
  readonly format: DetectedFormat | null
  readonly status: CleanStatus
  readonly code: ReasonCode | null
  readonly published: boolean
  readonly families: readonly Family[]
  readonly removed: number
  readonly notices: readonly Notice[]
}

export interface InspectResult {
  readonly schema: typeof SCHEMA
  readonly id: number
  readonly input: string
  readonly format: DetectedFormat | null
  readonly width: number | null
  readonly height: number | null
  readonly records: number
  readonly families: readonly Family[]
  /** Display records that a clean copy keeps, such as a colour profile. */
  readonly retained: readonly string[]
  readonly removable: number
  readonly notices: readonly Notice[]
  readonly outcome: 'clean' | 'unchanged' | 'skip' | 'fail'
  readonly code: ReasonCode | null
}

export interface VerifyResult {
  readonly schema: typeof SCHEMA
  readonly original: string
  readonly copy: string
  readonly format: DetectedFormat | null
  readonly status: 'verified' | 'failed' | 'skipped'
  readonly code: ReasonCode | null
}
