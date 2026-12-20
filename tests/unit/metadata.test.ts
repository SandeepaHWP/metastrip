import { describe, expect, it } from 'vitest'
import { DEFAULT_LIMITS } from '../../src/core/limits'
import { applyPlan, assertPlanCoverage } from '../../src/core/plan'
import { inspectC2paStore } from '../../src/metadata/jumbf'
import { readTiffOrientations } from '../../src/metadata/tiff'
import { readXmpOrientations } from '../../src/metadata/xmp'
import * as P from '../helpers/png.mts'

describe('TIFF orientation', () => {
  it('reads orientation in little- and big-endian TIFF', () => {
    expect(readTiffOrientations(P.tiff(6), 100)).toEqual([6])
    const be = Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 8, 0, 0, 0, 0, 0, 0])
    expect(readTiffOrientations(be, 100)).toEqual([8])
  })

  it('returns nothing when absent and accepts an Exif prefix', () => {
    expect(readTiffOrientations(P.tiff(null), 100)).toEqual([])
    expect(readTiffOrientations(Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), P.tiff(3)]), 100)).toEqual([3])
  })

  it('rejects truncated or invalid headers', () => {
    expect(() => readTiffOrientations(Buffer.from('II*'), 100)).toThrow()
    expect(() => readTiffOrientations(P.tiff(1).subarray(0, 14), 100)).toThrow()
    expect(() => readTiffOrientations(Buffer.from('XX*\0\x08\0\0\0\0\0\0\0\0\0'), 100)).toThrow()
  })
})

describe('XMP orientation', () => {
  it('matches by namespace URI, not prefix', () => {
    const xml = '<r xmlns:t="http://ns.adobe.com/tiff/1.0/" t:Orientation="5"/>'
    expect(readXmpOrientations(xml, DEFAULT_LIMITS)).toEqual([5])
    const other = '<r xmlns:tiff="urn:not-tiff" tiff:Orientation="5"/>'
    expect(readXmpOrientations(other, DEFAULT_LIMITS)).toEqual([])
  })

  it('rejects DTDs and malformed XML', () => {
    expect(() => readXmpOrientations(P.xmp({ doctype: true }), DEFAULT_LIMITS)).toThrow()
    expect(() => readXmpOrientations('<a><b></a>', DEFAULT_LIMITS)).toThrow()
  })

  it('enforces depth limits', () => {
    const deep = '<a>'.repeat(50) + '</a>'.repeat(50)
    expect(() => readXmpOrientations(deep, { maxRecords: 1000, maxDepth: 32 })).toThrow()
  })
})

describe('C2PA store', () => {
  it('detects AI and watermark records', () => {
    expect(inspectC2paStore(P.c2paStore({ ai: true, watermark: true }), 100)).toEqual({
      aiGenerated: true,
      aiEdited: false,
      watermarkRecorded: true,
    })
    expect(inspectC2paStore(P.c2paStore(), 100)).toEqual({ aiGenerated: false, aiEdited: false, watermarkRecorded: false })
  })

  it('tells AI-edited apart from AI-generated', () => {
    expect(inspectC2paStore(P.c2paStore({ aiEdited: true }), 100)).toEqual({
      aiGenerated: false,
      aiEdited: true,
      watermarkRecorded: false,
    })
  })

  it('rejects a store with trailing bytes or a wrong label', () => {
    expect(() => inspectC2paStore(Buffer.concat([P.c2paStore(), Buffer.alloc(4)]), 100)).toThrow()
    expect(() => inspectC2paStore(P.c2paStore({ label: 'nope' }), 100)).toThrow()
  })
})

describe('plan coverage', () => {
  it('rejects gaps, overlaps and short plans', () => {
    expect(() => assertPlanCoverage([{ op: 'copy', span: { start: 1, end: 4 } }], 4)).toThrow()
    expect(() => assertPlanCoverage([{ op: 'copy', span: { start: 0, end: 3 } }], 4)).toThrow()
    expect(() =>
      assertPlanCoverage(
        [
          { op: 'copy', span: { start: 0, end: 3 } },
          { op: 'omit', span: { start: 2, end: 4 } },
        ],
        4,
      ),
    ).toThrow()
  })

  it('applies copy, omit and patch', () => {
    const out = applyPlan(Buffer.from('abcdef'), [
      { op: 'copy', span: { start: 0, end: 2 } },
      { op: 'omit', span: { start: 2, end: 4 } },
      { op: 'patch', span: { start: 4, end: 6 }, bytes: Buffer.from('XY') },
    ])
    expect(out.toString()).toBe('abXY')
  })
})
