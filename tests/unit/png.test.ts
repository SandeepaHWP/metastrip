import { describe, expect, it } from 'vitest'
import { applyPlan } from '../../src/core/plan'
import { DEFAULT_LIMITS } from '../../src/core/limits'
import type { Action } from '../../src/core/types'
import { analyzePng } from '../../src/formats/png'
import * as P from '../helpers/png.mts'

const analyze = (buf: Buffer, limits = DEFAULT_LIMITS) => analyzePng(buf, limits)

function allowed(buf: Buffer) {
  const r = analyze(buf)
  if ('reject' in r) throw new Error(`rejected: ${r.reject.code}`)
  const d = r.decision
  if (d.kind !== 'allow') throw new Error(`not allowed: ${d.code}`)
  return { inventory: r.inventory, actions: d.actions as readonly Action[] }
}

function outcome(buf: Buffer, limits = DEFAULT_LIMITS): string {
  const r = analyze(buf, limits)
  if ('reject' in r) return `${r.reject.kind}:${r.reject.code}`
  return r.decision.kind === 'allow' ? 'allow' : `${r.decision.kind}:${r.decision.code}`
}

function types(buf: Buffer): string[] {
  const out: string[] = []
  for (let pos = 8; pos < buf.length; ) {
    const len = buf.readUInt32BE(pos)
    out.push(buf.toString('latin1', pos + 4, pos + 8))
    pos += 12 + len
  }
  return out
}

describe('PNG clean plan', () => {
  it('removes every metadata carrier and keeps image and colour records byte for byte', () => {
    const src = P.metadataPng()
    const r = allowed(src)
    const out = applyPlan(src, r.actions)
    expect(types(out)).toEqual(['IHDR', 'iCCP', 'IDAT', 'IDAT', 'IEND'])
    expect(r.inventory.families).toEqual(expect.arrayContaining(['exif', 'xmp', 'text', 'c2pa', 'timestamp']))
    expect(r.inventory.notices).toEqual(
      expect.arrayContaining(['c2pa_present', 'c2pa_ai_generated', 'c2pa_watermark_recorded', 'icc_retained']),
    )
    // Every kept chunk is an exact slice of the source.
    for (let pos = 8; pos < out.length; ) {
      const len = out.readUInt32BE(pos)
      expect(src.includes(out.subarray(pos, pos + 12 + len))).toBe(true)
      pos += 12 + len
    }
  })

  it('plans no change for an already clean image', () => {
    const src = P.cleanPng()
    const r = allowed(src)
    expect(r.actions).toEqual([{ op: 'copy', span: { start: 0, end: src.length } }])
    expect(r.inventory.families).toEqual([])
  })

  it('accepts RGBA', () => {
    const src = P.png(P.ihdr(8, 8, 8, 6), ...P.idat(8, 8, 4), P.tEXt('Author', 'x'), P.iend())
    expect(outcome(src)).toBe('allow')
  })

  it('classifies legacy raw profiles', () => {
    const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), P.tiff(1)])
    const iptc = Buffer.from([0x1c, 0x02, 0x00, 0x00, 0x02, 0x00, 0x04])
    const r = allowed(P.png(P.ihdr(4, 4), P.rawProfile('exif', exif), P.rawProfile('iptc', iptc), ...P.idat(4, 4), P.iend()))
    expect(r.inventory.families).toEqual(['exif', 'iptc'])
  })
})

describe('PNG orientation policy', () => {
  for (let o = 1; o <= 8; o++) {
    const expected = o === 1 ? 'allow' : 'skip:ORIENTATION_DEPENDENT'
    it(`EXIF orientation ${o} → ${expected}`, () => {
      expect(outcome(P.png(P.ihdr(4, 4), P.eXIf(o), ...P.idat(4, 4), P.iend()))).toBe(expected)
    })
  }

  it('skips XMP orientation in attribute form', () => {
    expect(outcome(P.png(P.ihdr(4, 4), P.xmpChunk({ orientation: 6 }), ...P.idat(4, 4), P.iend()))).toBe(
      'skip:ORIENTATION_DEPENDENT',
    )
  })

  it('skips XMP orientation in element form', () => {
    const c = P.xmpChunk({ orientation: 8, form: 'element' })
    expect(outcome(P.png(P.ihdr(4, 4), c, ...P.idat(4, 4), P.iend()))).toBe('skip:ORIENTATION_DEPENDENT')
  })

  it('skips orientation inside a compressed XMP packet', () => {
    const c = P.iTXt('XML:com.adobe.xmp', P.xmp({ orientation: 3 }), true)
    expect(outcome(P.png(P.ihdr(4, 4), c, ...P.idat(4, 4), P.iend()))).toBe('skip:ORIENTATION_DEPENDENT')
  })

  it('skips orientation in a legacy raw EXIF profile', () => {
    const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), P.tiff(6)])
    expect(outcome(P.png(P.ihdr(4, 4), P.rawProfile('exif', exif), ...P.idat(4, 4), P.iend()))).toBe(
      'skip:ORIENTATION_DEPENDENT',
    )
  })

  it('skips an invalid orientation value', () => {
    expect(outcome(P.png(P.ihdr(4, 4), P.eXIf(9), ...P.idat(4, 4), P.iend()))).toBe('skip:ORIENTATION_DEPENDENT')
  })
})

describe('PNG rejections', () => {
  const base = (...extra: Buffer[]) => P.png(P.ihdr(4, 4), ...extra, ...P.idat(4, 4), P.iend())

  it('fails a corrupt CRC', () => {
    const src = P.metadataPng()
    const i = src.length - 20
    src[i] = (src[i] ?? 0) ^ 0xff
    expect(outcome(src)).toBe('fail:BAD_CHECKSUM')
  })

  it('fails trailing data after IEND', () => {
    expect(outcome(Buffer.concat([P.cleanPng(), Buffer.from('extra')]))).toBe('fail:TRAILING_DATA')
  })

  it('fails a missing IEND', () => {
    const src = P.cleanPng()
    expect(outcome(src.subarray(0, src.length - 12))).toBe('fail:MALFORMED')
  })

  it('fails non-contiguous IDAT', () => {
    const [a, b] = P.idat(4, 4, 3, 2)
    expect(outcome(P.png(P.ihdr(4, 4), a!, P.tEXt('Author', 'x'), b!, P.iend()))).toBe('fail:MALFORMED')
  })

  it('fails a colour chunk after IDAT', () => {
    expect(outcome(P.png(P.ihdr(4, 4), ...P.idat(4, 4), P.iCCP(), P.iend()))).toBe('fail:MALFORMED')
  })

  it('fails a DOCTYPE in XMP', () => {
    expect(outcome(base(P.xmpChunk({ doctype: true })))).toBe('fail:METADATA_MALFORMED')
  })

  it('fails a malformed C2PA store', () => {
    expect(outcome(base(P.chunk('caBX', Buffer.from('not a jumbf box'))))).toBe('fail:METADATA_MALFORMED')
    expect(outcome(base(P.caBX({ label: 'other' })))).toBe('fail:METADATA_MALFORMED')
  })

  it('skips two C2PA stores', () => {
    expect(outcome(base(P.caBX(), P.caBX()))).toBe('skip:C2PA_AMBIGUOUS')
  })

  it('skips animation', () => {
    expect(outcome(base(P.chunk('acTL', Buffer.alloc(8))))).toBe('skip:ANIMATED')
  })

  it('skips HDR colour chunks', () => {
    expect(outcome(base(P.chunk('cICP', Buffer.from([9, 16, 0, 1]))))).toBe('skip:HDR_UNSUPPORTED')
  })

  it('skips unknown private chunks', () => {
    expect(outcome(base(P.chunk('prVt', Buffer.from('secret'))))).toBe('skip:UNKNOWN_CHUNK')
  })

  it('skips an embedded legacy ICC profile', () => {
    expect(outcome(base(P.rawProfile('icc', Buffer.alloc(32, 1))))).toBe('skip:LEGACY_PROFILE_UNSUPPORTED')
  })

  it('fails invalid bit depths and transparency on alpha types', () => {
    expect(outcome(P.png(P.ihdr(4, 4, 4, 2), ...P.idat(4, 4), P.iend()))).toBe('fail:MALFORMED')
    expect(outcome(P.png(P.ihdr(4, 4, 16, 3), ...P.idat(4, 4), P.iend()))).toBe('fail:MALFORMED')
    expect(outcome(P.image({ colorType: 6, depth: 8, before: [P.chunk('tRNS', Buffer.from([0, 1]))] }))).toBe('fail:MALFORMED')
    expect(outcome(P.image({ colorType: 4, depth: 8, before: [P.chunk('tRNS', Buffer.from([0, 1]))] }))).toBe('fail:MALFORMED')
  })

  it('skips a decompression bomb in text', () => {
    const bomb = P.zTXt('Comment', Buffer.alloc(4096, 0x41))
    expect(outcome(base(bomb), { ...DEFAULT_LIMITS, maxExpandedMetadataBytes: 1024 })).toBe('skip:TOO_LARGE')
  })

  it('skips images over the megapixel limit', () => {
    expect(outcome(P.cleanPng(), { ...DEFAULT_LIMITS, maxMegapixels: 0.0001 })).toBe('skip:TOO_LARGE')
  })

  it('fails a non-PNG', () => {
    expect(outcome(Buffer.from('hello world, not an image'))).toBe('fail:MALFORMED')
  })
})
