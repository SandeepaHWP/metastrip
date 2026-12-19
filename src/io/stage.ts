import { randomBytes } from 'node:crypto'
import { open, readFile, unlink } from 'node:fs/promises'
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
