import type { Action } from './types'

/**
 * Check that a plan covers the whole source exactly once, in order, with
 * no gaps or overlaps, and that every span is in bounds.
 */
export function assertPlanCoverage(actions: readonly Action[], sourceLength: number): void {
  let cursor = 0
  for (const action of actions) {
    const { start, end } = action.span
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) throw new Error('plan: unsafe offset')
    if (start !== cursor) throw new Error('plan: gap or overlap')
    if (end < start || end > sourceLength) throw new Error('plan: span out of bounds')
    if (action.op === 'patch' && action.bytes.length !== end - start) throw new Error('plan: patch size')
    cursor = end
  }
  if (cursor !== sourceLength) throw new Error('plan: does not reach end of file')
}

/** Build the output bytes for a plan. Validates coverage first. */
export function applyPlan(source: Uint8Array, actions: readonly Action[]): Buffer {
  assertPlanCoverage(actions, source.length)
  const parts: Uint8Array[] = []
  for (const action of actions) {
    if (action.op === 'copy') parts.push(source.subarray(action.span.start, action.span.end))
    else if (action.op === 'patch') parts.push(action.bytes)
  }
  return Buffer.concat(parts)
}

/** True if the plan omits or patches anything. */
export function planChangesFile(actions: readonly Action[]): boolean {
  return actions.some((a) => a.op !== 'copy')
}
