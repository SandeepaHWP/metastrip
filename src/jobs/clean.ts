import { access, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fail, Reject } from '../core/errors'
import { applyPlan, planChangesFile } from '../core/plan'
import type { Limits } from '../core/types'
import type { InputItem } from '../io/inputs'
import { publishNoReplace } from '../io/publish'
import { assertUnchanged, readSnapshot } from '../io/snapshot'
import { readStaged, removeTemp, setFinalMode, stageBytes } from '../io/stage'
import { verifyCopy } from '../verify/verify'
import { analyze, type Analysis } from './analyze'
import { SCHEMA, type CleanResult } from './results'

export interface CleanContext {
  readonly outputPath: string
  readonly dryRun: boolean
  readonly limits: Limits
  readonly signal: AbortSignal
  /** Set when another input maps to the same output name. */
  readonly collision: boolean
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

/** Process one input end to end. Never throws: every outcome is a result. */
export async function cleanItem(item: InputItem, ctx: CleanContext): Promise<CleanResult> {
  let analysis: Analysis | null = null
  const result = (fields: Partial<CleanResult>): CleanResult => ({
    schema: SCHEMA,
    id: item.id,
    input: item.display,
    output: null,
    format: analysis?.format ?? null,
    status: 'failed',
    code: null,
    published: false,
    families: analysis?.inventory?.families ?? [],
    removed: 0,
    notices: analysis?.inventory?.notices ?? [],
    ...fields,
  })
  const rejected = (r: Reject): CleanResult => result({ status: r.kind === 'skip' ? 'skipped' : 'failed', code: r.code })

  try {
    if (item.preset) return rejected(new Reject(item.preset.kind, item.preset.code))
    if (ctx.signal.aborted) throw fail('CANCELLED')

    const snap = await readSnapshot(item.path, ctx.limits)
    analysis = analyze(snap.bytes, ctx.limits)
    if (analysis.decision instanceof Reject) return rejected(analysis.decision)
    if (ctx.collision) return result({ status: 'skipped', code: 'OUTPUT_COLLISION' })

    const actions = analysis.decision.actions
    const changed = planChangesFile(actions)
    const removed = analysis.inventory?.records.filter((r) => r.role === 'metadata').length ?? 0

    if (ctx.dryRun) {
      if (await exists(ctx.outputPath)) return result({ status: 'skipped', code: 'OUTPUT_EXISTS' })
      return result({ status: 'eligible', output: ctx.outputPath, removed })
    }

    const output = applyPlan(snap.bytes, actions)
    const dir = dirname(ctx.outputPath)
    try {
      await mkdir(dir, { recursive: true })
    } catch {
      throw fail('WRITE_FAILED')
    }

    const temp = await stageBytes(dir, output)
    let tempRemoved: boolean
    try {
      const staged = await readStaged(temp)
      if (!staged.equals(output)) throw fail('VERIFY_FAILED')
      await verifyCopy(analysis.format, snap.bytes, staged, ctx.limits)
      await assertUnchanged(item.path, snap.identity)
      if (ctx.signal.aborted) throw fail('CANCELLED')
      // The copy gets the original's read/write permissions only once verified.
      await setFinalMode(temp, snap.mode)
      await publishNoReplace(temp, ctx.outputPath)
    } finally {
      tempRemoved = await removeTemp(temp)
    }

    const notices = analysis.inventory?.notices ?? []
    return result({
      status: changed ? 'verified' : 'unchanged',
      output: ctx.outputPath,
      published: true,
      removed: changed ? removed : 0,
      notices: tempRemoved ? notices : [...notices, 'temp_left_behind'],
    })
  } catch (err) {
    if (err instanceof Reject) return rejected(err)
    return result({ status: 'failed', code: 'INTERNAL_ERROR' })
  }
}
