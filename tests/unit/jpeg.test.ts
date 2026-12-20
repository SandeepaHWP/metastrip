import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_LIMITS } from '../../src/core/limits'
import { applyPlan } from '../../src/core/plan'
import type { Action } from '../../src/core/types'
import { analyzeJpeg } from '../../src/formats/jpeg'
import { collectInputs, outputPathFor } from '../../src/io/inputs'
import { cleanItem } from '../../src/jobs/clean'
import { auditCleanJpeg, expectedCleanJpeg } from '../../src/verify/jpeg-audit'
import { verifyCopy } from '../../src/verify/verify'
import * as J from '../helpers/jpeg.mts'

let base: Buffer
let progressive: Buffer
let withIcc: Buffer
let gray: Buffer
let profile: Buffer

beforeAll(async () => {
  base = await J.baseJpeg()
  progressive = await J.baseJpeg({ progressive: true })
  withIcc = await J.baseJpeg({ icc: true })
  gray = await J.baseJpeg({ gray: true })
  profile = J.extractIcc(withIcc)
})

function outcome(buf: Buffer, limits = DEFAULT_LIMITS): string {
  const r = analyzeJpeg(buf, limits)
  if ('reject' in r) return `${r.reject.kind}:${r.reject.code}`
  return r.decision.kind === 'allow' ? 'allow' : `${r.decision.kind}:${r.decision.code}`
}

function allowed(buf: Buffer) {
  const r = analyzeJpeg(buf, DEFAULT_LIMITS)
  if ('reject' in r) throw new Error(`rejected: ${r.reject.code}`)
  const d = r.decision
  if (d.kind !== 'allow') throw new Error(`not allowed: ${d.code}`)
  return { inventory: r.inventory, actions: d.actions as readonly Action[] }
}

const cleaned = (buf: Buffer): Buffer => applyPlan(buf, allowed(buf).actions)
const omitted = (buf: Buffer): number => allowed(buf).inventory.records.filter((r) => r.role === 'metadata').length
const appMarkers = (buf: Buffer): string[] =>
  J.markers(buf)
    .filter((m) => (m.marker >= 0xe0 && m.marker <= 0xef) || m.marker === 0xfe)
    .map((m) => m.marker.toString(16))

describe('JPEG acceptance example from the plan', () => {
  // Progressive photo: thumbnail-free JFIF, EXIF and XMP APP1, three ICC fragments,
  // a credential split over two APP11 segments, IPTC-only APP13 and many scans.
  const build = (orientation: number) =>
    J.withSegments(
      progressive,
      J.jfif(),
      J.exif({ orientation }),
      J.xmpSegment(J.xmp({ orientation: 1 })),
      ...J.iccSegments(profile, 3),
      ...J.app11(J.c2paStore({ ai: true }), 2),
      J.photoshop([{ id: 0x0404, data: J.iptc() }]),
    )

  it('omits five application segments, keeps ICC and every scan, and verifies', async () => {
    const src = build(1)
    expect(omitted(src)).toBe(5)
    const out = cleaned(src)
    expect(appMarkers(out)).toEqual(['e0', 'e2', 'e2', 'e2'])
    expect(J.markers(out).filter((m) => m.marker === 0xda)).toHaveLength(10)
    expect(out.equals(expectedCleanJpeg(src))).toBe(true)
    expect(J.extractIcc(out).equals(profile)).toBe(true)
    await expect(verifyCopy('jpeg', src, out, DEFAULT_LIMITS)).resolves.toBeUndefined()
  })

  it('publishes nothing when only the orientation changes to 6', () => {
    expect(outcome(build(6))).toBe('skip:ORIENTATION_DEPENDENT')
  })
})

describe('JPEG clean plan', () => {
  it('leaves a clean JPEG unchanged', () => {
    const { actions } = allowed(base)
    expect(actions).toEqual([{ op: 'copy', span: { start: 0, end: base.length } }])
  })

  it('removes comments, Ducky and metadata found between progressive scans', async () => {
    const src = J.beforeScan(J.withSegments(progressive, J.comment('Synthetic'), J.ducky()), 4, J.comment('between scans'))
    const out = cleaned(src)
    expect(appMarkers(out)).toEqual([])
    await expect(verifyCopy('jpeg', src, out, DEFAULT_LIMITS)).resolves.toBeUndefined()
  })

  it('keeps the Adobe colour transform segment', () => {
    const out = cleaned(J.withSegments(base, J.adobe(1), J.exif()))
    expect(appMarkers(out)).toEqual(['ee'])
  })

  it('cleans grayscale', async () => {
    const src = J.withSegments(gray, J.exif())
    await expect(verifyCopy('jpeg', src, cleaned(src), DEFAULT_LIMITS)).resolves.toBeUndefined()
  })

  it('accepts a Lightroom-style APP13: resolution, IPTC, thumbnail and digest', () => {
    const ps = J.photoshop([
      { id: 0x03ed, data: Buffer.alloc(16) },
      { id: 0x0404, data: J.iptc() },
      { id: 0x040c, data: Buffer.alloc(64, 1) },
      { id: 0x0425, data: Buffer.alloc(16, 2) },
    ])
    const r = allowed(J.withSegments(base, ps))
    expect(r.inventory.families).toEqual(['iptc'])
  })

  it('reports Content Credentials notices', () => {
    const r = allowed(J.withSegments(base, ...J.app11(J.c2paStore({ ai: true, watermark: true }), 3)))
    expect(r.inventory.notices).toEqual(expect.arrayContaining(['c2pa_present', 'c2pa_ai_generated', 'c2pa_watermark_recorded']))
  })
})

describe('JPEG appearance policy', () => {
  for (let o = 1; o <= 8; o++) {
    const expected = o === 1 ? 'allow' : 'skip:ORIENTATION_DEPENDENT'
    it(`EXIF orientation ${o} → ${expected}`, () => {
      expect(outcome(J.withSegments(base, J.exif({ orientation: o })))).toBe(expected)
    })
  }

  it('skips XMP orientation', () => {
    expect(outcome(J.withSegments(base, J.xmpSegment(J.xmp({ orientation: 8 }))))).toBe('skip:ORIENTATION_DEPENDENT')
  })

  it('reads orientation from Extended XMP', () => {
    const guid = 'A'.repeat(32)
    const ext = J.xmpPacket('tiff:Orientation="6"', 'xmlns:tiff="http://ns.adobe.com/tiff/1.0/"')
    const src = J.withSegments(base, J.xmpSegment(J.xmpPacket(`xmpNote:HasExtendedXMP="${guid}"`)), ...J.extendedXmp(guid, ext, 3))
    expect(outcome(src)).toBe('skip:ORIENTATION_DEPENDENT')
  })

  it('fails Extended XMP with a gap or a missing reference', () => {
    const guid = 'B'.repeat(32)
    const ext = J.xmpPacket()
    const ref = J.xmpSegment(J.xmpPacket(`xmpNote:HasExtendedXMP="${guid}"`))
    expect(outcome(J.withSegments(base, ref, ...J.extendedXmp(guid, ext, 3, { gapAt: 1 })))).toBe('fail:METADATA_MALFORMED')
    expect(outcome(J.withSegments(base, ref))).toBe('fail:METADATA_MALFORMED')
  })

  it('skips when EXIF alone says the colours are uncalibrated or Adobe RGB', () => {
    expect(outcome(J.withSegments(base, J.exif({ colorSpace: 0xffff })))).toBe('skip:COLOR_DEPENDENT')
    expect(outcome(J.withSegments(base, J.exif({ colorSpace: 0xffff, interop: 'R03' })))).toBe('skip:COLOR_DEPENDENT')
    expect(outcome(J.withSegments(base, J.exif({ colorSpace: 1, interop: 'R98' })))).toBe('allow')
  })

  it('allows uncalibrated EXIF when an ICC profile is embedded', () => {
    expect(outcome(J.withSegments(withIcc, J.exif({ colorSpace: 0xffff })))).toBe('allow')
  })

  it('skips multi-picture files, gain maps and appended data', () => {
    expect(outcome(J.withSegments(base, J.mpf()))).toBe('skip:MULTI_PICTURE')
    const hdr = J.xmpPacket('hdrgm:Version="1.0"', 'xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/"')
    expect(outcome(J.withSegments(base, J.xmpSegment(hdr)))).toBe('skip:MULTI_PICTURE')
    expect(outcome(Buffer.concat([base, Buffer.from('appended video')]))).toBe('skip:APPENDED_DATA')
  })

  it('skips header thumbnails', () => {
    expect(outcome(J.withSegments(base, J.jfif({ width: 2, height: 2 })))).toBe('skip:THUMBNAIL_UNSUPPORTED')
    expect(outcome(J.withSegments(base, J.app(0xe0, 'JFXX\0\x10')))).toBe('skip:THUMBNAIL_UNSUPPORTED')
  })
})

describe('JPEG rejections', () => {
  it('skips unknown application segments', () => {
    expect(outcome(J.withSegments(base, J.app(0xe5, 'private data')))).toBe('skip:UNKNOWN_SEGMENT')
    expect(outcome(J.withSegments(base, J.app(0xeb, 'not jumbf')))).toBe('skip:UNKNOWN_SEGMENT')
    expect(outcome(J.withSegments(base, J.app(0xe1, 'other\0stuff')))).toBe('skip:UNKNOWN_SEGMENT')
    expect(outcome(J.withSegments(base, ...J.app11(J.c2paStore({ label: 'c2pa' }).fill(0x41, 24, 32), 1)))).toBe(
      'skip:UNKNOWN_SEGMENT',
    )
  })

  it('skips Photoshop resources that are not metadata', () => {
    const clipping = J.photoshop([
      { id: 0x0404, data: J.iptc() },
      { id: 0x0bb7, data: Buffer.alloc(8) },
    ])
    expect(outcome(J.withSegments(base, clipping))).toBe('skip:PHOTOSHOP_RESOURCE_UNSUPPORTED')
  })

  it('skips incomplete or reordered colour profiles', () => {
    expect(outcome(J.withSegments(base, ...J.iccSegments(profile, 3, [1, 2])))).toBe('skip:ICC_INCOMPLETE')
    expect(outcome(J.withSegments(base, ...J.iccSegments(profile, 3, [1, 3, 2])))).toBe('skip:ICC_INCOMPLETE')
  })

  it('handles split Content Credentials', () => {
    expect(outcome(J.withSegments(base, ...J.app11(J.c2paStore(), 3, { order: [1, 3, 2] })))).toBe('fail:METADATA_MALFORMED')
    expect(outcome(J.withSegments(base, ...J.app11(J.c2paStore(), 2, { order: [1] })))).toBe('fail:METADATA_MALFORMED')
    const two = [...J.app11(J.c2paStore(), 1, { instance: 1 }), ...J.app11(J.c2paStore(), 1, { instance: 2 })]
    expect(outcome(J.withSegments(base, ...two))).toBe('skip:C2PA_AMBIGUOUS')
  })

  it('skips unsupported coding', () => {
    expect(outcome(J.skeleton([1, 2, 3], { sof: 0xc3 }))).toBe('skip:JPEG_PROFILE_UNSUPPORTED')
    expect(outcome(J.skeleton([1, 2, 3], { sof: 0xc9 }))).toBe('skip:JPEG_PROFILE_UNSUPPORTED')
    expect(outcome(J.skeleton([1, 2, 3], { precision: 12 }))).toBe('skip:JPEG_PROFILE_UNSUPPORTED')
    expect(outcome(J.skeleton([1, 2, 3], { components: 4 }))).toBe('skip:JPEG_PROFILE_UNSUPPORTED')
  })

  it('walks stuffed bytes and in-order restart markers', () => {
    const scan = [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xd1, 0x78]
    expect(outcome(J.skeleton(scan, { restartInterval: 1 }))).toBe('allow')
    expect(outcome(J.skeleton(scan))).toBe('fail:MALFORMED')
    expect(outcome(J.skeleton([0x12, 0xff, 0xd0, 0x34, 0xff, 0xd2], { restartInterval: 1 }))).toBe('fail:MALFORMED')
  })

  it('fails structural damage', () => {
    expect(outcome(base.subarray(0, base.length - 2))).toBe('fail:MALFORMED')
    const noFrame = J.withoutMarker(base, 0xc0)
    expect(outcome(noFrame)).toBe('fail:MALFORMED')
    const badLength = Buffer.from(base)
    badLength.writeUInt16BE(0xfff0, 4)
    expect(outcome(badLength)).toBe('fail:MALFORMED')
    expect(outcome(J.withSegments(base, J.app(0xe1, 'Exif\0\0II*\0')))).toBe('fail:METADATA_MALFORMED')
  })

  it('never allows a file truncated at any byte', () => {
    const src = J.withSegments(base, J.exif(), J.comment('x'))
    for (let cut = 0; cut < src.length; cut++) expect(outcome(src.subarray(0, cut))).toMatch(/^fail:/)
  })
})

describe('JPEG verification', () => {
  it('rejects remaining metadata and comments', () => {
    expect(() => auditCleanJpeg(J.withSegments(base, J.comment('x')))).toThrow()
    expect(() => auditCleanJpeg(J.withSegments(base, J.exif()))).toThrow()
    expect(() => auditCleanJpeg(base)).not.toThrow()
  })

  it('fails a copy with changed scan data', async () => {
    const src = J.withSegments(base, J.exif())
    const out = cleaned(src)
    const sos = J.markers(out).find((m) => m.marker === 0xda)!
    const i = sos.end + 10
    if (out[i] === 0xff || out[i] === 0xfe) throw new Error('pick another byte')
    out[i] = (out[i] ?? 0) ^ 0x01
    await expect(verifyCopy('jpeg', src, out, DEFAULT_LIMITS)).rejects.toMatchObject({ code: 'VERIFY_FAILED' })
  })

  it('fails a copy that dropped the colour profile', async () => {
    const src = J.withSegments(withIcc, J.exif())
    await expect(verifyCopy('jpeg', src, J.withoutMarker(cleaned(src), 0xe2), DEFAULT_LIMITS)).rejects.toMatchObject({
      code: 'VERIFY_FAILED',
    })
  })
})

describe('JPEG on disk', () => {
  it('publishes a verified copy, keeps the original, and is idempotent', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'metastrip-jpeg-'))
    try {
      const out = join(dir, 'out')
      const src = join(dir, 'photo.jpg')
      const bytes = J.withSegments(withIcc, J.jfif(), J.exif(), J.comment('Synthetic'), ...J.app11(J.c2paStore(), 2))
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

      expect(await run(src)).toMatchObject({ status: 'verified', format: 'jpeg', published: true })
      expect(createHash('sha256').update(await readFile(src)).digest('hex')).toBe(hash)
      const copy = await readFile(join(out, 'photo.clean.jpg'))

      const again = join(dir, 'again.jpg')
      await writeFile(again, copy)
      expect(await run(again)).toMatchObject({ status: 'unchanged' })
      expect((await readFile(join(out, 'again.clean.jpg'))).equals(copy)).toBe(true)
      expect((await readdir(out)).sort()).toEqual(['again.clean.jpg', 'photo.clean.jpg'])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
