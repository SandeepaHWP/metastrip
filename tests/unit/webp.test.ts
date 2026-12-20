import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_LIMITS } from '../../src/core/limits'
import { applyPlan } from '../../src/core/plan'
import type { Action } from '../../src/core/types'
import { analyzeWebp } from '../../src/formats/webp'
import { collectInputs, outputPathFor } from '../../src/io/inputs'
import { cleanItem } from '../../src/jobs/clean'
import { auditCleanWebp, expectedCleanWebp } from '../../src/verify/webp-audit'
import { verifyCopy } from '../../src/verify/verify'
import * as W from '../helpers/webp.mts'

const SIZE = { width: 32, height: 24 }
let lossy: Buffer
let lossless: Buffer
let alphaIcc: Buffer

beforeAll(async () => {
  lossy = await W.baseWebp()
  lossless = await W.baseWebp({ lossless: true, alpha: true })
  alphaIcc = await W.baseWebp({ alpha: true, icc: true })
})

function outcome(buf: Buffer): string {
  const r = analyzeWebp(buf, DEFAULT_LIMITS)
  if ('reject' in r) return `${r.reject.kind}:${r.reject.code}`
  return r.decision.kind === 'allow' ? 'allow' : `${r.decision.kind}:${r.decision.code}`
}

function allowed(buf: Buffer) {
  const r = analyzeWebp(buf, DEFAULT_LIMITS)
  if ('reject' in r) throw new Error(`rejected: ${r.reject.code}`)
  const d = r.decision
  if (d.kind !== 'allow') throw new Error(`not allowed: ${d.code}`)
  return { inventory: r.inventory, actions: d.actions as readonly Action[] }
}

const cleaned = (buf: Buffer): Buffer => applyPlan(buf, allowed(buf).actions)
const flagsOf = (webp: Buffer): number => webp[20] ?? -1

describe('WebP clean plan', () => {
  it('removes EXIF, XMP and C2PA, clears their flags and fixes the RIFF size', async () => {
    const src = W.extended(lossy, SIZE, [W.exif(), W.xmpChunk(W.xmp({ orientation: 1 })), W.c2pa({ ai: true })])
    expect(flagsOf(src)).toBe(0x0c)
    const out = cleaned(src)
    expect(W.types(out)).toEqual(['VP8X', 'VP8 '])
    expect(flagsOf(out)).toBe(0)
    expect(out.readUInt32LE(4)).toBe(out.length - 8)
    expect(out.equals(expectedCleanWebp(src))).toBe(true)
    expect(allowed(src).inventory.notices).toEqual(expect.arrayContaining(['c2pa_present', 'c2pa_ai_generated']))
    await expect(verifyCopy('webp', src, out, DEFAULT_LIMITS)).resolves.toBeUndefined()
  })

  it('keeps ICC and lossy alpha, with their flags', async () => {
    expect(W.types(alphaIcc)).toEqual(['VP8X', 'ICCP', 'ALPH', 'VP8 '])
    const src = W.extended(alphaIcc, SIZE, [W.exif()])
    const out = cleaned(src)
    expect(W.types(out)).toEqual(['VP8X', 'ICCP', 'ALPH', 'VP8 '])
    expect(flagsOf(out)).toBe(0x30)
    expect(allowed(src).inventory.notices).toContain('icc_retained')
    await expect(verifyCopy('webp', src, out, DEFAULT_LIMITS)).resolves.toBeUndefined()
  })

  it('removes odd-sized chunks with their padding from lossless images', async () => {
    const packet = W.xmp() + ' '.repeat(W.xmp().length % 2 === 0 ? 1 : 0)
    const src = W.extended(lossless, SIZE, [W.xmpChunk(packet)])
    expect(Buffer.byteLength(packet) % 2).toBe(1)
    const out = cleaned(src)
    expect(W.types(out)).toEqual(['VP8X', 'VP8L'])
    expect(flagsOf(out)).toBe(0x10)
    await expect(verifyCopy('webp', src, out, DEFAULT_LIMITS)).resolves.toBeUndefined()
  })

  it('leaves simple and metadata-free extended files unchanged', () => {
    expect(allowed(lossy).actions).toEqual([{ op: 'copy', span: { start: 0, end: lossy.length } }])
    const ext = W.extended(lossy, SIZE)
    expect(allowed(ext).actions).toEqual([{ op: 'copy', span: { start: 0, end: ext.length } }])
  })

  it('reads EXIF with the legacy Exif preamble', () => {
    expect(outcome(W.extended(lossy, SIZE, [W.exif(6, true)]))).toBe('skip:ORIENTATION_DEPENDENT')
  })
})

describe('WebP policy', () => {
  for (let o = 1; o <= 8; o++) {
    const expected = o === 1 ? 'allow' : 'skip:ORIENTATION_DEPENDENT'
    it(`EXIF orientation ${o} → ${expected}`, () => {
      expect(outcome(W.extended(lossy, SIZE, [W.exif(o)]))).toBe(expected)
    })
  }

  it('checks every metadata occurrence', () => {
    expect(outcome(W.extended(lossy, SIZE, [W.exif(1), W.exif(6)]))).toBe('skip:ORIENTATION_DEPENDENT')
    expect(outcome(W.extended(lossy, SIZE, [W.xmpChunk(W.xmp({ orientation: 3 }))]))).toBe('skip:ORIENTATION_DEPENDENT')
  })

  it('skips animation', () => {
    expect(outcome(W.extended(lossy, SIZE, [], { flags: 0x02 }))).toBe('skip:ANIMATED')
    expect(outcome(W.extended(lossy, SIZE, [W.chunk('ANIM', Buffer.alloc(6))]))).toBe('skip:ANIMATED')
  })

  it('skips unknown chunks', () => {
    expect(outcome(W.extended(lossy, SIZE, [W.chunk('prvt', Buffer.from('secret'))]))).toBe('skip:UNKNOWN_CHUNK')
    expect(outcome(W.riff(...W.parts(lossy).map((p) => W.chunk(p.type, p.data)), W.exif()))).toBe('skip:UNKNOWN_CHUNK')
    expect(outcome(W.extended(lossy, SIZE, [W.chunk('C2PA', Buffer.from('not jumbf!'))]))).toBe('skip:UNKNOWN_CHUNK')
  })

  it('skips two credential stores', () => {
    expect(outcome(W.extended(lossy, SIZE, [W.c2pa(), W.c2pa()]))).toBe('skip:C2PA_AMBIGUOUS')
  })
})

describe('WebP rejections', () => {
  it('fails wrong RIFF sizes and trailing data', () => {
    const src = W.extended(lossy, SIZE, [W.exif()])
    const big = Buffer.from(src)
    big.writeUInt32LE(src.length, 4)
    expect(outcome(big)).toBe('fail:MALFORMED')
    expect(outcome(Buffer.concat([src, Buffer.alloc(2)]))).toBe('fail:TRAILING_DATA')
  })

  it('fails non-zero padding', () => {
    const src = W.extended(lossless, SIZE, [W.chunk('XMP ', Buffer.from('abc'))])
    const bad = Buffer.from(src)
    bad[bad.length - 1] = 1
    expect(outcome(bad)).toBe('fail:MALFORMED')
  })

  it('fails inconsistent headers', () => {
    expect(outcome(W.extended(lossy, SIZE, [], { flags: 0x20 }))).toBe('fail:MALFORMED')
    expect(outcome(W.extended(lossy, { width: 33, height: 24 }))).toBe('fail:MALFORMED')
    expect(outcome(W.riff(W.chunk('VP8X', Buffer.alloc(9)), ...W.parts(lossy).map((p) => W.chunk(p.type, p.data))))).toBe(
      'fail:MALFORMED',
    )
  })

  it('never allows a file truncated at any byte', () => {
    const src = W.extended(lossy, SIZE, [W.exif(), W.c2pa()])
    for (let cut = 0; cut < src.length; cut++) expect(outcome(src.subarray(0, cut))).toMatch(/^fail:/)
  })
})

describe('WebP verification', () => {
  it('rejects metadata chunks and set metadata flags', () => {
    expect(() => auditCleanWebp(W.extended(lossy, SIZE, [W.exif()]))).toThrow()
    expect(() => auditCleanWebp(W.extended(lossy, SIZE, [], { flags: 0x08 }))).toThrow()
    expect(() => auditCleanWebp(W.extended(lossy, SIZE))).not.toThrow()
  })

  it('fails a copy with changed image data', async () => {
    const src = W.extended(lossy, SIZE, [W.exif()])
    const out = cleaned(src)
    out[out.length - 10] = (out[out.length - 10] ?? 0) ^ 0x01
    await expect(verifyCopy('webp', src, out, DEFAULT_LIMITS)).rejects.toMatchObject({ code: 'VERIFY_FAILED' })
  })
})

describe('WebP on disk', () => {
  it('publishes a verified copy, keeps the original, and is idempotent', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'metastrip-webp-'))
    try {
      const out = join(dir, 'out')
      const src = join(dir, 'photo.webp')
      const bytes = W.extended(alphaIcc, SIZE, [W.exif(), W.xmpChunk(W.xmp()), W.c2pa()])
      await writeFile(src, bytes)
      const hash = createHash('sha256').update(bytes).digest('hex')
      const run = async (path: string) => {
        const [item] = await collectInputs([path], { recursive: false })
        return cleanItem(item!, {
          outputPath: outputPathFor(out, item!.rel),
          dryRun: false,
          limits: DEFAULT_LIMITS,
          signal: new AbortController().signal,
          collision: false,
        })
      }
      expect(await run(src)).toMatchObject({ status: 'verified', format: 'webp', published: true })
      expect(createHash('sha256').update(await readFile(src)).digest('hex')).toBe(hash)
      const copy = await readFile(join(out, 'photo.clean.webp'))
      const again = join(dir, 'again.webp')
      await writeFile(again, copy)
      expect(await run(again)).toMatchObject({ status: 'unchanged' })
      expect((await readFile(join(out, 'again.clean.webp'))).equals(copy)).toBe(true)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
