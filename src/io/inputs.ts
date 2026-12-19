import { lstat, readdir, realpath } from 'node:fs/promises'
import { basename, extname, join, relative, resolve, sep } from 'node:path'
import type { ReasonCode } from '../core/errors'

/** Extensions picked up when walking folders. Explicit file arguments are always included. */
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp'])

export interface InputItem {
  readonly id: number
  /** Absolute path. */
  readonly path: string
  /** Path to show people: relative to the working directory when possible. */
  readonly display: string
  /** Path relative to the root it was found under. Used to mirror folders. */
  readonly rel: string
  /** Set when the item is already known to be unusable. */
  readonly preset?: { readonly kind: 'skip' | 'fail'; readonly code: ReasonCode }
}

type Draft = Omit<InputItem, 'id'>

function displayPath(abs: string): string {
  const rel = relative(process.cwd(), abs)
  return rel && !rel.startsWith('..') ? rel : abs
}

async function realOrNull(p: string): Promise<string | null> {
  try {
    return await realpath(p)
  } catch {
    return null
  }
}

/**
 * Enumerate inputs once, in a stable sorted order. Does not follow symlinks.
 * Folders are walked only one level deep unless `recursive` is set.
 * Anything inside `exclude` (the output folder) is ignored.
 */
export async function collectInputs(
  args: readonly string[],
  options: { readonly recursive: boolean; readonly exclude?: string },
): Promise<InputItem[]> {
  const exclude = options.exclude ? await realOrNull(resolve(options.exclude)) : null
  const drafts: Draft[] = []
  const seen = new Set<string>()

  const add = (draft: Draft): void => {
    if (seen.has(draft.path)) return
    seen.add(draft.path)
    drafts.push(draft)
  }

  const walk = async (dir: string, root: string): Promise<void> => {
    if (exclude && (await realOrNull(dir)) === exclude) return
    const names = (await readdir(dir)).sort()
    for (const name of names) {
      const abs = join(dir, name)
      const rel = relative(root, abs)
      const st = await lstat(abs)
      if (st.isSymbolicLink()) {
        if (IMAGE_EXTENSIONS.has(extname(name).toLowerCase())) {
          add({ path: abs, display: displayPath(abs), rel, preset: { kind: 'skip', code: 'NOT_REGULAR_FILE' } })
        }
      } else if (st.isDirectory()) {
        if (options.recursive) await walk(abs, root)
      } else if (st.isFile() && IMAGE_EXTENSIONS.has(extname(name).toLowerCase())) {
        add({ path: abs, display: displayPath(abs), rel })
      }
    }
  }

  for (const arg of args) {
    const abs = resolve(arg)
    let st
    try {
      st = await lstat(abs)
    } catch {
      add({ path: abs, display: displayPath(abs), rel: basename(abs), preset: { kind: 'fail', code: 'READ_FAILED' } })
      continue
    }
    if (st.isDirectory()) await walk(abs, abs)
    else if (st.isFile()) add({ path: abs, display: displayPath(abs), rel: basename(abs) })
    else add({ path: abs, display: displayPath(abs), rel: basename(abs), preset: { kind: 'skip', code: 'NOT_REGULAR_FILE' } })
  }

  return drafts.map((d, i) => ({ ...d, id: i + 1 }))
}

/** Output path for an input: mirror folders, add ".clean" before the extension. */
export function outputPathFor(outRoot: string, rel: string): string {
  const ext = extname(rel)
  const stem = rel.slice(0, rel.length - ext.length)
  return join(outRoot, `${stem}.clean${ext}`)
}

/** Key that treats names differing only by case or Unicode normalisation as equal. */
export function collisionKey(path: string): string {
  return path.normalize('NFC').toLowerCase().split(sep).join('/')
}
