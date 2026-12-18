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
export type Family = 'exif' | 'xmp' | 'iptc' | 'c2pa'

export type Decision =
  | { readonly kind: 'allow'; readonly actions: readonly Action[] }
  | { readonly kind: 'skip' | 'fail'; readonly code: string }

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
