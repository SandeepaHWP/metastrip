import { randomBytes } from 'node:crypto'
import { chmod, open, readdir, readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { fail } from '../core/errors'

export const TEMP_PREFIX = '.metastrip-'

/** Write bytes to a new private temporary file in `dir`, flushed to disk. */
export async function stageBytes(dir: string, bytes: Uint8Array): Promise<string> {
  const path = join(dir, `${TEMP_PREFIX}${randomBytes(8).toString('hex')}.tmp`)
  let handle
  try {
    handle = await open(path, 'wx', 0o600)
  } catch {
    throw fail('WRITE_FAILED')
  }
  try {
    await handle.writeFile(bytes)
    await handle.sync()
  } catch {
    await handle.close().catch(() => undefined)
    await removeTemp(path)
    throw fail('WRITE_FAILED')
  }
  await handle.close()
  return path
}

/**
 * Give a verified temporary file the permissions the published copy should
 * have. Staging files stay private (0600) until they pass verification.
 */
export async function setFinalMode(path: string, mode: number): Promise<void> {
  try {
    await chmod(path, mode)
  } catch {
    throw fail('WRITE_FAILED')
  }
}

export async function readStaged(path: string): Promise<Buffer> {
  try {
    return await readFile(path)
  } catch {
    throw fail('WRITE_FAILED')
  }
}

/** Remove a temporary file this process created. Returns false if removal failed. */
export async function removeTemp(path: string): Promise<boolean> {
  try {
    await unlink(path)
    return true
  } catch (err) {
    return (err as { code?: string }).code === 'ENOENT'
  }
}

/**
 * Find temporary files left in an output folder by an interrupted run.
 * Read-only: the caller decides what to tell the user.
 */
export async function findLeftoverTemps(root: string, maxEntries = 10_000): Promise<string[]> {
  const found: string[] = []
  let seen = 0
  const walk = async (dir: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (++seen > maxEntries) return
      if (e.isDirectory()) await walk(join(dir, e.name))
      else if (e.isFile() && e.name.startsWith(TEMP_PREFIX) && e.name.endsWith('.tmp')) found.push(join(dir, e.name))
    }
  }
  await walk(root)
  return found
}
