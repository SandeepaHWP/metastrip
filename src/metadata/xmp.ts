import { SaxesParser } from 'saxes'
import { fail, Reject, skip } from '../core/errors'
import type { Limits } from '../core/types'
import { ORIENTATION_INVALID } from './tiff'

const NS_TIFF = 'http://ns.adobe.com/tiff/1.0/'

function parseOrientation(text: string): number {
  const m = /^\s*([1-8])\s*$/.exec(text)
  return m?.[1] ? Number(m[1]) : ORIENTATION_INVALID
}

/**
 * Find tiff:Orientation values in an XMP packet, in attribute or element form.
 * Matches by namespace URI, not prefix. Rejects DTDs and entity declarations.
 */
export function readXmpOrientations(xml: string, limits: Pick<Limits, 'maxRecords' | 'maxDepth'>): number[] {
  const values: number[] = []
  const parser = new SaxesParser({ xmlns: true })
  let depth = 0
  let events = 0
  let collecting: string[] | null = null

  parser.on('doctype', () => {
    throw fail('METADATA_MALFORMED')
  })
  parser.on('opentag', (tag) => {
    depth++
    events++
    if (depth > limits.maxDepth || events > limits.maxRecords) throw skip('TOO_LARGE')
    for (const attr of Object.values(tag.attributes)) {
      if (attr.uri === NS_TIFF && attr.local === 'Orientation') values.push(parseOrientation(attr.value))
    }
    if (tag.uri === NS_TIFF && tag.local === 'Orientation') collecting = []
  })
  parser.on('text', (text) => {
    collecting?.push(text)
  })
  parser.on('closetag', (tag) => {
    depth--
    if (collecting && tag.uri === NS_TIFF && tag.local === 'Orientation') {
      values.push(parseOrientation(collecting.join('')))
      collecting = null
    }
  })

  try {
    parser.write(xml).close()
  } catch (err) {
    if (err instanceof Reject) throw err
    throw fail('METADATA_MALFORMED')
  }
  return values
}
