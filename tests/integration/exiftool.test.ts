/*
 * Independent check with ExifTool. For each format, a file full of metadata
 * is cleaned, and ExifTool must report exactly the same tags for the copy as
 * for a reference file built from the same image with no metadata added.
 * ExifTool must also see the metadata in the input (positive control).
 *
 * Skipped when ExifTool is missing, unless REQUIRE_EXIFTOOL=1 (as in CI):
 * a missing tool never counts as a pass. Set EXIFTOOL to its path if needed.
 */
import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_LIMITS } from '../../src/core/limits'
import { collectInputs, outputPathFor } from '../../src/io/inputs'
import { cleanItem } from '../../src/jobs/clean'
import * as J from '../helpers/jpeg.mts'
import * as P from '../helpers/png.mts'
import * as W from '../helpers/webp.mts'

const EXIFTOOL = process.env.EXIFTOOL ?? 'exiftool'
const available = spawnSync(EXIFTOOL, ['-ver'], { encoding: 'utf8' }).status === 0
const required = process.env.REQUIRE_EXIFTOOL === '1'

/** Tags that depend on the file's name, size or dates, not its content. */
const IGNORED_GROUPS = new Set(['SourceFile', 'System'])
const IGNORED_TAGS = new Set(['ExifTool:ExifToolVersion'])

function tags(path: string): Record<string, unknown> {
  const r = spawnSync(EXIFTOOL, ['-j', '-a', '-u', '-G1', '-s', '-validate', '-warning', path], { encoding: 'utf8' })
  if (r.status !== 0 && !r.stdout) throw new Error(`exiftool failed: ${r.stderr}`)
  const [all] = JSON.parse(r.stdout) as Record<string, unknown>[]
  return Object.fromEntries(
    Object.entries(all ?? {}).filter(([k]) => !IGNORED_GROUPS.has(k.split(':')[0] ?? '') && !IGNORED_TAGS.has(k)),
  )
}

const groups = (t: Record<string, unknown>): Set<string> => new Set(Object.keys(t).map((k) => k.split(':')[0] ?? ''))

it('ExifTool is available when required', () => {
  if (required) expect(available, `ExifTool not found (EXIFTOOL=${EXIFTOOL})`).toBe(true)
})

describe.skipIf(!available)('ExifTool sees no metadata in cleaned copies', () => {
  let dir: string

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'metastrip-exiftool-'))
  })
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  async function check(name: string, withMetadata: Buffer, reference: Buffer): Promise<void> {
    const input = join(dir, name)
    const ref = join(dir, `ref-${name}`)
    await writeFile(input, withMetadata)
    await writeFile(ref, reference)
    const [item] = await collectInputs([input], { recursive: false })
    const output = outputPathFor(join(dir, 'out'), item!.rel)
    const r = await cleanItem(item!, {
      outputPath: output,
      dryRun: false,
      limits: DEFAULT_LIMITS,
      signal: new AbortController().signal,
      collision: false,
    })
    expect(r.status).toBe('verified')

    const before = groups(tags(input))
    expect([...before].some((g) => g.startsWith('XMP')), `no XMP seen in input: ${[...before]}`).toBe(true)
    expect([...before].some((g) => g === 'IFD0' || g === 'ExifIFD'), `no EXIF seen in input: ${[...before]}`).toBe(true)

    expect(tags(output)).toEqual(tags(ref))
  }

  it('JPEG', async () => {
    const base = J.withSegments(await J.baseJpeg({ icc: true }), J.jfif())
    const full = J.withSegments(
      base,
      J.exif(),
      J.xmpSegment(J.xmp({ orientation: 1 })),
      J.photoshop([{ id: 0x0404, data: J.iptc() }]),
      ...J.app11(J.c2paStore(), 2),
      J.comment('Synthetic'),
    )
    await check('photo.jpg', full, base)
  })

  it('PNG', async () => {
    const full = P.image({ colorType: 3, depth: 4, transparency: true, before: [P.eXIf(1), P.xmpChunk({ orientation: 1 }), P.tEXt('Author', 'Synthetic author'), P.caBX()], after: [P.tIME()] })
    const reference = P.image({ colorType: 3, depth: 4, transparency: true })
    await check('poster.png', full, reference)
  })

  it('WebP', async () => {
    const base = await W.baseWebp({ alpha: true, icc: true })
    const size = { width: 32, height: 24 }
    await check('sticker.webp', W.extended(base, size, [W.exif(), W.xmpChunk(W.xmp()), W.c2pa()]), W.extended(base, size))
  })
})
