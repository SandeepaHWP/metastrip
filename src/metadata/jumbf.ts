import { fail } from '../core/errors'

/** C2PA manifest store description type, "c2pa" + ISO suffix. */
const UUID_STORE = Buffer.from('6332706100110010800000AA00389B71', 'hex')
/** Standard ("c2ma") and update ("c2um") manifest description types. */
const UUID_MANIFESTS = [
  Buffer.from('63326D6100110010800000AA00389B71', 'hex'),
  Buffer.from('6332756D00110010800000AA00389B71', 'hex'),
]

interface Box {
  readonly type: string
  readonly payloadStart: number
  readonly end: number
}

function readBoxes(data: Buffer, start: number, end: number, maxBoxes: number): Box[] {
  const boxes: Box[] = []
  let pos = start
  while (pos < end) {
    if (boxes.length >= maxBoxes) throw fail('METADATA_MALFORMED')
    if (pos + 8 > end) throw fail('METADATA_MALFORMED')
    let size = data.readUInt32BE(pos)
    const type = data.toString('latin1', pos + 4, pos + 8)
    let header = 8
    if (size === 1) {
      if (pos + 16 > end) throw fail('METADATA_MALFORMED')
      const big = data.readBigUInt64BE(pos + 8)
      if (big > BigInt(end - pos)) throw fail('METADATA_MALFORMED')
      size = Number(big)
      header = 16
    } else if (size === 0) {
      size = end - pos
    }
    if (size < header || pos + size > end) throw fail('METADATA_MALFORMED')
    boxes.push({ type, payloadStart: pos + header, end: pos + size })
    pos += size
  }
  return boxes
}

interface Description {
  readonly uuid: Buffer
  readonly label: string | null
}

function readDescription(data: Buffer, box: Box): Description {
  if (box.type !== 'jumd' || box.end - box.payloadStart < 17) throw fail('METADATA_MALFORMED')
  const uuid = data.subarray(box.payloadStart, box.payloadStart + 16)
  const toggles = data[box.payloadStart + 16] ?? 0
  let label: string | null = null
  if (toggles & 0x02) {
    const from = box.payloadStart + 17
    const nul = data.indexOf(0, from)
    if (nul < 0 || nul >= box.end) throw fail('METADATA_MALFORMED')
    label = data.toString('utf8', from, nul)
  }
  return { uuid, label }
}

/** Description of the first child of a superbox, or null if it has none. */
function describeSuperbox(data: Buffer, box: Box, maxBoxes: number): Description | null {
  if (box.type !== 'jumb') return null
  const children = readBoxes(data, box.payloadStart, box.end, maxBoxes)
  const first = children[0]
  return first ? readDescription(data, first) : null
}

/**
 * True if the data starts with a JUMBF superbox whose description declares a
 * C2PA manifest store. Used to tell C2PA apart from other JUMBF uses
 * (such as JPEG XT) before validating it.
 */
export function looksLikeC2paStore(data: Buffer): boolean {
  if (data.length < 16) return false
  const header = data.readUInt32BE(0) === 1 ? 16 : 8
  if (data.toString('latin1', 4, 8) !== 'jumb') return false
  const desc = header
  if (data.length < desc + 8 + 16) return false
  if (data.toString('latin1', desc + 4, desc + 8) !== 'jumd') return false
  return data.subarray(desc + 8, desc + 24).equals(UUID_STORE)
}

export interface C2paFacts {
  /** IPTC source type "trainedAlgorithmicMedia": made by generative AI. */
  readonly aiGenerated: boolean
  /** IPTC source type "compositeWithTrainedAlgorithmicMedia": edited with generative AI. */
  readonly aiEdited: boolean
  /** The credentials record that a watermark was applied to the pixels. */
  readonly watermarkRecorded: boolean
}

/**
 * Validate a C2PA manifest store (a JUMBF superbox labelled "c2pa") that
 * fills the whole carrier, with at least one manifest. Throws if malformed.
 * The AI and watermark facts are informational byte searches, not a
 * validation of the signed claims.
 */
export function inspectC2paStore(data: Buffer, maxBoxes: number): C2paFacts {
  const top = readBoxes(data, 0, data.length, maxBoxes)
  const root = top[0]
  if (top.length !== 1 || !root || root.type !== 'jumb') throw fail('METADATA_MALFORMED')

  const children = readBoxes(data, root.payloadStart, root.end, maxBoxes)
  const [descBox, ...rest] = children
  if (!descBox) throw fail('METADATA_MALFORMED')
  const desc = readDescription(data, descBox)
  if (!desc.uuid.equals(UUID_STORE) || desc.label !== 'c2pa') throw fail('METADATA_MALFORMED')

  const manifests = rest.filter((box) => {
    const d = describeSuperbox(data, box, maxBoxes)
    return d !== null && UUID_MANIFESTS.some((u) => u.equals(d.uuid))
  })
  if (manifests.length === 0) throw fail('METADATA_MALFORMED')

  const text = data.toString('latin1').toLowerCase()
  return {
    aiGenerated: text.includes('/trainedalgorithmicmedia'),
    aiEdited: text.includes('compositewithtrainedalgorithmicmedia'),
    watermarkRecorded: text.includes('c2pa.watermarked'),
  }
}
