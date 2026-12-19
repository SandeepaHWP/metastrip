import { Reject } from '../core/errors'
import { planChangesFile } from '../core/plan'
import type { Limits } from '../core/types'
import type { InputItem } from '../io/inputs'
import { readSnapshot } from '../io/snapshot'
import { analyze, type Analysis } from './analyze'
import { SCHEMA, type InspectResult } from './results'

/** Describe one input without writing anything. Never throws. */
export async function inspectItem(item: InputItem, limits: Limits): Promise<InspectResult> {
  let analysis: Analysis | null = null
  const result = (fields: Partial<InspectResult>): InspectResult => {
    const inv = analysis?.inventory
    return {
      schema: SCHEMA,
      id: item.id,
      input: item.display,
      format: analysis?.format ?? null,
      width: inv?.width ?? null,
      height: inv?.height ?? null,
      records: inv?.records.length ?? 0,
      families: inv?.families ?? [],
      retained: [...new Set(inv?.records.filter((r) => r.role === 'display').map((r) => r.type) ?? [])],
      removable: inv?.records.filter((r) => r.role === 'metadata').length ?? 0,
      notices: inv?.notices ?? [],
      outcome: 'fail',
      code: null,
      ...fields,
    }
  }

  try {
    if (item.preset) return result({ outcome: item.preset.kind, code: item.preset.code })
    const snap = await readSnapshot(item.path, limits)
    analysis = analyze(snap.bytes, limits)
    const d = analysis.decision
    if (d instanceof Reject) return result({ outcome: d.kind, code: d.code })
    return result({ outcome: planChangesFile(d.actions) ? 'clean' : 'unchanged' })
  } catch (err) {
    if (err instanceof Reject) return result({ outcome: err.kind, code: err.code })
    return result({ outcome: 'fail', code: 'INTERNAL_ERROR' })
  }
}
