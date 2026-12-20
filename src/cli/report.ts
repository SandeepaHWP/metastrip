import { relative } from 'node:path'
import { REASONS, type ReasonCode } from '../core/errors'
import type { Notice } from '../core/types'
import type { CleanResult, InspectResult, VerifyResult } from '../jobs/results'

const NOTICES: Record<Notice, string> = {
  c2pa_present: 'Has Content Credentials (C2PA). The copy will not have them; the original keeps them.',
  c2pa_ai_generated: 'The credentials say this image was made with generative AI.',
  c2pa_ai_edited: 'The credentials say this image was edited with generative AI.',
  c2pa_watermark_recorded: 'The credentials record an invisible watermark. It is in the pixels and stays in the copy.',
  icc_retained: 'Colour profile kept. It may include descriptive text.',
  temp_left_behind: 'The copy was published, but a temporary file (.metastrip-*.tmp) could not be removed from the output folder.',
}

export function reason(code: ReasonCode | null): string {
  return code ? `${code}: ${REASONS[code]}` : ''
}

function shortPath(p: string): string {
  const rel = relative(process.cwd(), p)
  return rel && !rel.startsWith('..') ? rel : p
}

function noticeLines(notices: readonly Notice[]): string[] {
  return notices.map((n) => `    note: ${NOTICES[n]}`)
}

const pad = (s: string): string => s.padEnd(10)

export function formatClean(r: CleanResult): string {
  const lines: string[] = []
  const out = r.output ? ` → ${shortPath(r.output)}` : ''
  switch (r.status) {
    case 'verified':
      lines.push(`${pad('verified')}${r.input}${out}  (removed ${r.removed}: ${r.families.join(', ')})`)
      lines.push(...noticeLines(r.notices))
      break
    case 'unchanged':
      lines.push(`${pad('unchanged')}${r.input}${out}  (no metadata found; copy is identical)`)
      break
    case 'eligible':
      lines.push(`${pad('eligible')}${r.input}${out}  (would remove ${r.removed}: ${r.families.join(', ') || 'nothing'})`)
      lines.push(...noticeLines(r.notices))
      break
    default:
      lines.push(`${pad(r.status)}${r.input}  ${reason(r.code)}`)
  }
  return lines.join('\n')
}

export function formatInspect(r: InspectResult): string {
  const size = r.width !== null && r.height !== null ? ` ${r.width}×${r.height}` : ''
  const head = `${r.input}  ${r.format ?? '?'}${size}`
  const lines = [head]
  if (r.records > 0) {
    lines.push(`    metadata: ${r.families.length ? `${r.families.join(', ')} (${r.removable} records)` : 'none'}`)
    if (r.retained.length) lines.push(`    keeps: ${r.retained.join(', ')}`)
  }
  lines.push(...noticeLines(r.notices))
  switch (r.outcome) {
    case 'clean':
      lines.push('    → can be cleaned')
      break
    case 'unchanged':
      lines.push('    → already clean')
      break
    default:
      lines.push(`    → would ${r.outcome}: ${reason(r.code)}`)
  }
  return lines.join('\n')
}

export function formatVerify(r: VerifyResult): string {
  if (r.status === 'verified') return `verified  ${r.copy} is a clean, pixel-identical copy of ${r.original}`
  return `${r.status}  ${r.copy}  ${reason(r.code)}`
}

export function countStatuses(results: readonly { status: string }[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const r of results) counts[r.status] = (counts[r.status] ?? 0) + 1
  return counts
}

export function summarize(results: readonly { status: string }[]): string {
  return Object.entries(countStatuses(results))
    .map(([k, v]) => `${v} ${k}`)
    .join(', ')
}
