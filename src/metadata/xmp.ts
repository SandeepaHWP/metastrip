import { SaxesParser } from 'saxes'
import { fail, Reject, skip } from '../core/errors'
import type { Limits } from '../core/types'
import { ORIENTATION_INVALID } from './tiff'

const NS_TIFF = 'http://ns.adobe.com/tiff/1.0/'
const NS_XMP_NOTE = 'http://ns.adobe.com/xmp/note/'

/** Namespaces whose presence means the file holds more than one picture or an HDR reconstruction. */
export const NS_MULTI_PICTURE = [
  'http://ns.adobe.com/hdr-gain-map/1.0/',
  'http://ns.google.com/photos/1.0/container/',
  'http://ns.google.com/photos/1.0/container/item/',
  'http://ns.google.com/photos/1.0/camera/',
  'http://ns.apple.com/HDRGainMap/1.0/',
]

export interface XmpFacts {
  readonly orientations: number[]
  readonly namespaces: ReadonlySet<string>
  /** GUID of an Extended XMP packet that this packet refers to. */
  readonly extendedGuid: string | null
}

function parseOrientation(text: string): number {
  const m = /^\s*([1-8])\s*$/.exec(text)
  return m?.[1] ? Number(m[1]) : ORIENTATION_INVALID
}

/**
 * Read the display-relevant facts of an XMP packet. Matches properties by
 * namespace URI in attribute or element form. Rejects DTDs.
 */
export function readXmpFacts(xml: string, limits: Pick<Limits, 'maxRecords' | 'maxDepth'>): XmpFacts {
  const orientations: number[] = []
  const namespaces = new Set<string>()
  let extendedGuid: string | null = null
  const parser = new SaxesParser({ xmlns: true })
  let depth = 0
  let events = 0
  let collecting: { local: string; text: string[] } | null = null

  const property = (uri: string, local: string, value: string): void => {
    if (uri === NS_TIFF && local === 'Orientation') orientations.push(parseOrientation(value))
    if (uri === NS_XMP_NOTE && local === 'HasExtendedXMP') extendedGuid = value.trim()
  }

  parser.on('doctype', () => {
    throw fail('METADATA_MALFORMED')
  })
  parser.on('opentag', (tag) => {
    depth++
    events++
    if (depth > limits.maxDepth || events > limits.maxRecords) throw skip('TOO_LARGE')
    if (tag.uri) namespaces.add(tag.uri)
    for (const attr of Object.values(tag.attributes)) {
      if (attr.uri && attr.prefix !== 'xmlns') namespaces.add(attr.uri)
      property(attr.uri, attr.local, attr.value)
    }
    if ((tag.uri === NS_TIFF && tag.local === 'Orientation') || (tag.uri === NS_XMP_NOTE && tag.local === 'HasExtendedXMP')) {
      collecting = { local: tag.local, text: [] }
    }
  })
  parser.on('text', (text) => {
    collecting?.text.push(text)
  })
  parser.on('closetag', (tag) => {
    depth--
    if (collecting && collecting.local === tag.local && (tag.uri === NS_TIFF || tag.uri === NS_XMP_NOTE)) {
      property(tag.uri, tag.local, collecting.text.join(''))
      collecting = null
    }
  })

  try {
    parser.write(xml).close()
  } catch (err) {
    if (err instanceof Reject) throw err
    throw fail('METADATA_MALFORMED')
  }
  return { orientations, namespaces, extendedGuid }
}

/** tiff:Orientation values in an XMP packet. */
export function readXmpOrientations(xml: string, limits: Pick<Limits, 'maxRecords' | 'maxDepth'>): number[] {
  return readXmpFacts(xml, limits).orientations
}
