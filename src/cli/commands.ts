import { lstat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { z } from 'zod'
import { DEFAULT_LIMITS } from '../core/limits'
import type { Limits } from '../core/types'
import { collectInputs, collisionKey, outputPathFor } from '../io/inputs'
import { findLeftoverTemps } from '../io/stage'
import { cleanItem } from '../jobs/clean'
import { inspectItem } from '../jobs/inspect'
import { runOrdered } from '../jobs/queue'
import { SCHEMA } from '../jobs/results'
import { verifyPair } from '../jobs/verify'
import { countStatuses, formatClean, formatInspect, formatVerify, summarize } from './report'

export const EXIT_OK = 0
export const EXIT_ITEMS = 1
export const EXIT_USAGE = 2
export const EXIT_INTERRUPTED = 130

export class UsageError extends Error {}

const print = (line: string): void => {
  process.stdout.write(`${line}\n`)
}
const diag = (line: string): void => {
  process.stderr.write(`${line}\n`)
}

export interface CommandEnv {
  readonly signal: AbortSignal
  readonly limits?: Limits
}

const InspectOptions = z.object({ recursive: z.boolean().default(false), json: z.boolean().default(false) })

export async function runInspect(paths: string[], raw: unknown, env: CommandEnv): Promise<number> {
  const opts = InspectOptions.parse(raw)
  const limits = env.limits ?? DEFAULT_LIMITS
  const items = await collectInputs(paths, { recursive: opts.recursive })
  if (items.length === 0) throw new UsageError('no supported files found')

  const results = await runOrdered(items, 1, (item) => inspectItem(item, limits), (r) => {
    print(opts.json ? JSON.stringify(r) : formatInspect(r))
  })
  return results.every((r) => r.outcome === 'clean' || r.outcome === 'unchanged') ? EXIT_OK : EXIT_ITEMS
}

export async function runClean(paths: string[], raw: unknown, env: CommandEnv): Promise<number> {
  const limits = env.limits ?? DEFAULT_LIMITS
  const opts = z
    .object({
      out: z.string().min(1),
      recursive: z.boolean().default(false),
      dryRun: z.boolean().default(false),
      json: z.boolean().default(false),
      jobs: z.coerce.number().int().min(1).max(limits.maxJobs).default(1),
    })
    .safeParse(raw)
  if (!opts.success) throw new UsageError(`invalid options (--jobs must be 1 to ${limits.maxJobs})`)
  const { out, recursive, dryRun, json, jobs } = opts.data

  const outRoot = resolve(out)
  try {
    const st = await lstat(outRoot)
    if (st.isSymbolicLink() || !st.isDirectory()) throw new UsageError('--out must be a folder, not a file or a link')
  } catch (err) {
    if (err instanceof UsageError) throw err
    // A missing output folder is created when the first copy is published.
  }

  const items = await collectInputs(paths, { recursive, exclude: outRoot })
  if (items.length === 0) throw new UsageError('no supported files found')

  const leftovers = await findLeftoverTemps(outRoot)
  if (leftovers.length > 0) {
    diag(`Note: ${leftovers.length} temporary file(s) named .metastrip-*.tmp were left in the output folder by an interrupted run. They are incomplete copies and safe to delete.`)
  }

  // Detect output names that collide by case or Unicode normalisation.
  const claimed = new Set<string>()
  const plan = items.map((item) => {
    const outputPath = outputPathFor(outRoot, item.rel)
    const key = collisionKey(outputPath)
    const collision = claimed.has(key)
    claimed.add(key)
    return { item, outputPath, collision }
  })

  const results = await runOrdered(
    plan,
    jobs,
    ({ item, outputPath, collision }) => cleanItem(item, { outputPath, dryRun, limits, signal: env.signal, collision }),
    (r) => print(json ? JSON.stringify(r) : formatClean(r)),
  )

  if (json) print(JSON.stringify({ schema: SCHEMA, summary: countStatuses(results) }))
  else diag(`\n${summarize(results)}${dryRun ? ' (dry run: nothing was written)' : ''}`)

  if (env.signal.aborted) return EXIT_INTERRUPTED
  const ok = results.every((r) => r.status === 'verified' || r.status === 'unchanged' || r.status === 'eligible')
  return ok ? EXIT_OK : EXIT_ITEMS
}

const VerifyOptions = z.object({ json: z.boolean().default(false) })

export async function runVerify(original: string, copy: string, raw: unknown, env: CommandEnv): Promise<number> {
  const opts = VerifyOptions.parse(raw)
  const limits = env.limits ?? DEFAULT_LIMITS
  const [o] = await collectInputs([original], { recursive: false })
  const [c] = await collectInputs([copy], { recursive: false })
  if (!o || !c) throw new UsageError('verify needs an original file and a copy')
  if (o.preset || c.preset) throw new UsageError('both arguments must be existing regular files')

  const r = await verifyPair(o, c, limits)
  print(opts.json ? JSON.stringify(r) : formatVerify(r))
  return r.status === 'verified' ? EXIT_OK : EXIT_ITEMS
}
