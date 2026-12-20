import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_LIMITS } from '../../src/core/limits'
import { collectInputs, outputPathFor } from '../../src/io/inputs'
import { findLeftoverTemps } from '../../src/io/stage'
import { cleanItem } from '../../src/jobs/clean'
import { inspectItem } from '../../src/jobs/inspect'
import { verifyPair } from '../../src/jobs/verify'
import * as P from '../helpers/png.mts'

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const signal = new AbortController().signal

let dir: string
let out: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'metastrip-test-'))
  out = join(dir, 'out')
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function clean(paths: string[], opts: { dryRun?: boolean; recursive?: boolean } = {}) {
  const items = await collectInputs(paths, { recursive: opts.recursive ?? false, exclude: out })
  const results = []
  for (const item of items) {
    results.push(
      await cleanItem(item, {
        outputPath: outputPathFor(out, item.rel),
        dryRun: opts.dryRun ?? false,
        limits: DEFAULT_LIMITS,
        signal,
        collision: false,
      }),
    )
  }
  return results
}

const name = (input: string) => input.split(/[\\/]/).pop()

describe('clean on disk', () => {
  it('publishes a verified copy and leaves the original untouched', async () => {
    const src = join(dir, 'photo.png')
    await writeFile(src, P.metadataPng())
    const before = sha(await readFile(src))

    const [r] = await clean([src])
    expect(r).toMatchObject({ status: 'verified', published: true, code: null })
    expect(r!.families).toEqual(expect.arrayContaining(['exif', 'xmp', 'c2pa']))
    expect(sha(await readFile(src))).toBe(before)

    const copy = join(out, 'photo.clean.png')
    const v = await verifyPair({ path: src, display: 'a' }, { path: copy, display: 'b' }, DEFAULT_LIMITS)
    expect(v.status).toBe('verified')
    // No temporary files are left behind.
    expect(await readdir(out)).toEqual(['photo.clean.png'])
  })

  it('is idempotent: cleaning a cleaned copy gives identical bytes', async () => {
    const src = join(dir, 'photo.png')
    await writeFile(src, P.metadataPng())
    await clean([src])
    const first = await readFile(join(out, 'photo.clean.png'))

    const second = join(dir, 'again.png')
    await writeFile(second, first)
    const [r] = await clean([second])
    expect(r!.status).toBe('unchanged')
    expect((await readFile(join(out, 'again.clean.png'))).equals(first)).toBe(true)
  })

  it('never overwrites an existing output', async () => {
    const src = join(dir, 'photo.png')
    await writeFile(src, P.metadataPng())
    await mkdir(out)
    await writeFile(join(out, 'photo.clean.png'), 'keep me')
    const [r] = await clean([src])
    expect(r).toMatchObject({ status: 'skipped', code: 'OUTPUT_EXISTS', published: false })
    expect(await readFile(join(out, 'photo.clean.png'), 'utf8')).toBe('keep me')
    expect(await readdir(out)).toEqual(['photo.clean.png'])
  })

  it('skips rotated photos and fails corrupt files, and keeps going', async () => {
    await writeFile(join(dir, 'a-rotated.png'), P.png(P.ihdr(4, 4), P.eXIf(6), ...P.idat(4, 4), P.iend()))
    const bad = P.cleanPng()
    bad[20] = (bad[20] ?? 0) ^ 0xff
    await writeFile(join(dir, 'b-bad.png'), bad)
    await writeFile(join(dir, 'c-good.png'), P.metadataPng())

    const results = await clean([dir])
    expect(results.map((r) => [name(r.input), r.status, r.code])).toEqual([
      ['a-rotated.png', 'skipped', 'ORIENTATION_DEPENDENT'],
      ['b-bad.png', 'failed', 'BAD_CHECKSUM'],
      ['c-good.png', 'verified', null],
    ])
    expect(await readdir(out)).toEqual(['c-good.clean.png'])
  })

  // Creating symlinks on Windows needs extra privileges.
  it.skipIf(process.platform === 'win32')('skips symlinks', async () => {
    const real = join(dir, 'real.png')
    await writeFile(real, P.metadataPng())
    await symlink(real, join(dir, 'link.png'))
    const results = await clean([dir])
    expect(results.find((r) => name(r.input) === 'link.png')).toMatchObject({
      status: 'skipped',
      code: 'NOT_REGULAR_FILE',
    })
  })

  it('dry run writes nothing', async () => {
    const src = join(dir, 'photo.png')
    await writeFile(src, P.metadataPng())
    const [r] = await clean([src], { dryRun: true })
    expect(r).toMatchObject({ status: 'eligible', published: false })
    await expect(readdir(out)).rejects.toThrow()
  })

  it('mirrors folders with --recursive and ignores the output folder', async () => {
    await mkdir(join(dir, 'sub'))
    await writeFile(join(dir, 'sub', 'x.png'), P.metadataPng())
    await clean([dir], { recursive: true })
    const again = await clean([dir], { recursive: true })
    expect(again.map((r) => name(r.input))).toEqual(['x.png'])
    expect(await readdir(join(out, 'sub'))).toEqual(['x.clean.png'])
  })

  it('reports unsupported formats by signature', async () => {
    await writeFile(join(dir, 'fake.png'), Buffer.from('GIF89a\x01\0\x01\0', 'latin1'))
    const [r] = await clean([join(dir, 'fake.png')])
    expect(r).toMatchObject({ status: 'skipped', code: 'FORMAT_UNSUPPORTED', format: 'unknown' })
  })
})

describe('output files', () => {
  // POSIX permission bits do not apply on Windows.
  it.skipIf(process.platform === 'win32')('copies get the original read/write permissions', async () => {
    const shared = join(dir, 'shared.png')
    const secret = join(dir, 'secret.png')
    await writeFile(shared, P.metadataPng())
    await writeFile(secret, P.metadataPng())
    await chmod(shared, 0o644)
    await chmod(secret, 0o600)
    await clean([shared, secret])
    expect((await stat(join(out, 'shared.clean.png'))).mode & 0o777).toBe(0o644)
    expect((await stat(join(out, 'secret.clean.png'))).mode & 0o777).toBe(0o600)
  })

  it('finds temporary files left by an interrupted run', async () => {
    await mkdir(join(out, 'sub'), { recursive: true })
    await writeFile(join(out, 'sub', '.metastrip-0123456789abcdef.tmp'), 'partial')
    await writeFile(join(out, 'keep.clean.png'), 'x')
    const found = await findLeftoverTemps(out)
    expect(found.map((f) => f.split(/[\\/]/).pop())).toEqual(['.metastrip-0123456789abcdef.tmp'])
  })
})

describe('inspect', () => {
  it('reports families and retained display records without values', async () => {
    const src = join(dir, 'photo.png')
    await writeFile(src, P.metadataPng())
    const [item] = await collectInputs([src], { recursive: false })
    const r = await inspectItem(item!, DEFAULT_LIMITS)
    expect(r).toMatchObject({ format: 'png', width: 24, height: 16, outcome: 'clean', retained: ['iCCP'] })
    expect(JSON.stringify(r)).not.toContain('Synthetic')
  })
})
