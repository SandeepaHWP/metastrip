import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { fail, skip } from '../core/errors'
import type { Limits } from '../core/types'

export interface Identity {
  readonly dev: number
  readonly ino: number
  readonly size: number
  readonly mtimeMs: number
}

export interface Snapshot {
  readonly bytes: Buffer
  readonly identity: Identity
  /** Read and write permission bits of the source (no execute bits). */
  readonly mode: number
}

const identityOf = (s: Identity): Identity => ({ dev: s.dev, ino: s.ino, size: s.size, mtimeMs: s.mtimeMs })

const sameIdentity = (a: Identity, b: Identity): boolean =>
  a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs

/** Read a regular file read-only, without following a final symlink, and check it did not change. */
export async function readSnapshot(path: string, limits: Pick<Limits, 'maxInputBytes'>): Promise<Snapshot> {
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)
  let handle
  try {
    handle = await open(path, flags)
  } catch (err) {
    if ((err as { code?: string }).code === 'ELOOP') throw skip('NOT_REGULAR_FILE')
    throw fail('READ_FAILED')
  }
  try {
    const before = await handle.stat()
    if (!before.isFile()) throw skip('NOT_REGULAR_FILE')
    if (before.size > limits.maxInputBytes) throw skip('TOO_LARGE')
    const bytes = await handle.readFile()
    const after = await handle.stat()
    if (bytes.length !== before.size || !sameIdentity(identityOf(before), identityOf(after))) {
      throw fail('SOURCE_CHANGED')
    }
    return { bytes, identity: identityOf(after), mode: after.mode & 0o666 }
  } finally {
    await handle.close()
  }
}

/** Throw unless the path still refers to the same, unmodified file. */
export async function assertUnchanged(path: string, identity: Identity): Promise<void> {
  let now
  try {
    now = await lstat(path)
  } catch {
    throw fail('SOURCE_CHANGED')
  }
  if (!now.isFile() || !sameIdentity(identityOf(now), identity)) throw fail('SOURCE_CHANGED')
}
