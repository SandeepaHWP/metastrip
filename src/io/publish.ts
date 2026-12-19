import { link } from 'node:fs/promises'
import { fail, skip } from '../core/errors'

const UNSUPPORTED = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'])

/**
 * Give a verified temporary file its final name without ever replacing an
 * existing file. A hard link fails atomically if the name exists. If the file
 * system cannot link, fail closed rather than fall back to rename.
 */
export async function publishNoReplace(tempPath: string, finalPath: string): Promise<void> {
  try {
    await link(tempPath, finalPath)
  } catch (err) {
    const code = (err as { code?: string }).code ?? ''
    if (code === 'EEXIST') throw skip('OUTPUT_EXISTS')
    if (UNSUPPORTED.has(code)) throw fail('PUBLISH_UNSUPPORTED')
    throw fail('WRITE_FAILED')
  }
}
