import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Limits } from '../core/types'
import { decodeRaw } from './decode'

/** What a decode reports: dimensions and a hash, never the samples. */
export interface DecodeSummary {
  readonly width: number
  readonly height: number
  readonly channels: number
  readonly depth: string
  readonly sha256: string
}

export class DecodeError extends Error {
  constructor(readonly reason: 'failed' | 'timeout' | 'crashed') {
    super(`decode ${reason}`)
    this.name = 'DecodeError'
  }
}

/** The compiled worker. Missing when running from TypeScript sources (tests). */
const WORKER = join(__dirname, 'decode-worker.js')

/** One heavy decode at a time, as the plan's resource budget asks. */
let queue: Promise<unknown> = Promise.resolve()

function serialize<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task)
  queue = run.catch(() => undefined)
  return run
}

/** Time limit per decode. METASTRIP_DECODE_TIMEOUT_MS overrides it (used by tests). */
function timeoutMs(limits: Pick<Limits, 'phaseTimeoutMs'>): number {
  const override = Number(process.env.METASTRIP_DECODE_TIMEOUT_MS)
  return Number.isInteger(override) && override > 0 ? override : limits.phaseTimeoutMs
}

function decodeInChild(bytes: Buffer, limits: Pick<Limits, 'maxMegapixels' | 'phaseTimeoutMs'>): Promise<DecodeSummary> {
  return new Promise((resolve, reject) => {
    const child = fork(WORKER, [], {
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      // Cap the JavaScript heap. Native decoder memory is bounded by the pixel limit.
      execArgv: ['--max-old-space-size=512'],
    })
    let settled = false
    const finish = (error: DecodeError | null, value?: DecodeSummary): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (child.exitCode === null) child.kill('SIGKILL')
      if (error) reject(error)
      else resolve(value as DecodeSummary)
    }
    const timer = setTimeout(() => finish(new DecodeError('timeout')), timeoutMs(limits))
    child.once('message', (m: { ok: boolean; summary?: DecodeSummary }) => {
      if (m.ok && m.summary) finish(null, m.summary)
      else finish(new DecodeError('failed'))
    })
    child.once('error', () => finish(new DecodeError('crashed')))
    child.once('exit', () => finish(new DecodeError('crashed')))
    child.send({ bytes, maxMegapixels: limits.maxMegapixels })
  })
}

async function decodeInProcess(bytes: Buffer, limits: Pick<Limits, 'maxMegapixels'>): Promise<DecodeSummary> {
  try {
    const d = await decodeRaw(bytes, limits)
    const sha256 = createHash('sha256').update(d.data).digest('hex')
    return { width: d.width, height: d.height, channels: d.channels, depth: d.depth, sha256 }
  } catch {
    throw new DecodeError('failed')
  }
}

/**
 * Decode an untrusted image in a separate, time-limited process and return
 * a summary. When the compiled worker is not available (running the
 * TypeScript sources directly, as tests do), decode in this process instead.
 */
export function decodeSummary(
  bytes: Buffer,
  limits: Pick<Limits, 'maxMegapixels' | 'phaseTimeoutMs'>,
): Promise<DecodeSummary> {
  return serialize(() => (existsSync(WORKER) ? decodeInChild(bytes, limits) : decodeInProcess(bytes, limits)))
}

export function sameSummary(a: DecodeSummary, b: DecodeSummary): boolean {
  return a.width === b.width && a.height === b.height && a.channels === b.channels && a.depth === b.depth && a.sha256 === b.sha256
}
