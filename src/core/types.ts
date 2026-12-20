/** Half-open byte range [start, end). */
export interface Span {
  readonly start: number
  readonly end: number
}

/** One step of a copy plan. The writer applies actions in order. */
export type Action =
  | { readonly op: 'copy'; readonly span: Span }
  | { readonly op: 'omit'; readonly span: Span }
  | { readonly op: 'patch'; readonly span: Span; readonly bytes: Uint8Array }

export type Format = 'jpeg' | 'png' | 'webp'

/** Metadata families the tool reports. Never carries metadata values. */
export type Family = 'exif' | 'xmp' | 'iptc' | 'c2pa' | 'text' | 'timestamp'

/** Facts worth telling the user, derived without exposing metadata values. */
export type Notice =
  | 'c2pa_present'
  | 'c2pa_ai_generated'
  | 'c2pa_ai_edited'
  | 'c2pa_watermark_recorded'
  | 'icc_retained'
  | 'temp_left_behind'

export type Decision =
  | { readonly kind: 'allow'; readonly actions: readonly Action[] }
  | { readonly kind: 'skip' | 'fail'; readonly code: string }

export type RecordRole = 'structure' | 'image' | 'display' | 'metadata'

/** One physical record (chunk, segment) in the file. */
export interface RecordInfo {
  readonly type: string
  readonly span: Span
  readonly role: RecordRole
  readonly families: readonly Family[]
}

export interface Inventory {
  readonly format: Format
  readonly width: number
  readonly height: number
  readonly records: readonly RecordInfo[]
  readonly families: readonly Family[]
  readonly notices: readonly Notice[]
}

export interface Limits {
  readonly maxInputBytes: number
  readonly maxMegapixels: number
  readonly maxInspectedMetadataBytes: number
  readonly maxExpandedMetadataBytes: number
  readonly maxRecords: number
  readonly maxDepth: number
  readonly phaseTimeoutMs: number
  readonly maxJobs: number
}
