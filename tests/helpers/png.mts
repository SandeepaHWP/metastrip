/*
 * Builds synthetic PNG files byte by byte, independent of any image encoder.
 * Used by tests and by scripts/fixtures.mts. Never use real photos.
 */
import { crc32, deflateSync } from 'node:zlib'

export const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export function chunk(type: string, data: Uint8Array = Buffer.alloc(0)): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, crc])
}

export function png(...chunks: Buffer[]): Buffer {
  return Buffer.concat([SIGNATURE, ...chunks])
}

export function ihdr(width: number, height: number, depth = 8, colorType = 2, interlace = 0): Buffer {
  const d = Buffer.alloc(13)
  d.writeUInt32BE(width, 0)
  d.writeUInt32BE(height, 4)
  d[8] = depth
  d[9] = colorType
  d[10] = 0
  d[11] = 0
  d[12] = interlace
  return chunk('IHDR', d)
}

/** Deterministic high-frequency RGB(A) pattern, split into `parts` IDAT chunks. */
export function idat(width: number, height: number, channels = 3, parts = 1): Buffer[] {
  const rows: Buffer[] = []
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * channels)
    for (let x = 0; x < width; x++) {
      const o = 1 + x * channels
      row[o] = (17 * x + 3 * y) & 0xff
      row[o + 1] = (5 * x + 13 * y) & 0xff
      row[o + 2] = (x * x + 7 * y) & 0xff
      if (channels === 4) row[o + 3] = (x * 11 + y * 2) & 0xff
    }
    rows.push(row)
  }
  const z = deflateSync(Buffer.concat(rows))
  const size = Math.ceil(z.length / parts)
  const out: Buffer[] = []
  for (let i = 0; i < z.length; i += size) out.push(chunk('IDAT', z.subarray(i, i + size)))
  return out
}

export const iend = (): Buffer => chunk('IEND')

/** Minimal little-endian TIFF with IFD0: Orientation and Artist. */
export function tiff(orientation: number | null, artist = 'Synthetic author'): Buffer {
  const text = Buffer.from(`${artist}\0`, 'latin1')
  const entries: Buffer[] = []
  const count = (orientation === null ? 0 : 1) + 1
  const dataOffset = 8 + 2 + count * 12 + 4
  if (orientation !== null) {
    const e = Buffer.alloc(12)
    e.writeUInt16LE(0x0112, 0)
    e.writeUInt16LE(3, 2)
    e.writeUInt32LE(1, 4)
    e.writeUInt16LE(orientation, 8)
    entries.push(e)
  }
  const a = Buffer.alloc(12)
  a.writeUInt16LE(0x013b, 0)
  a.writeUInt16LE(2, 2)
  a.writeUInt32LE(text.length, 4)
  a.writeUInt32LE(dataOffset, 8)
  entries.push(a)
  const head = Buffer.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0])
  const n = Buffer.alloc(2)
  n.writeUInt16LE(count, 0)
  return Buffer.concat([head, n, ...entries, Buffer.alloc(4), text])
}

export function xmp(options: { orientation?: number; form?: 'attribute' | 'element'; doctype?: boolean } = {}): string {
  const { orientation, form = 'attribute', doctype = false } = options
  const attr = orientation !== undefined && form === 'attribute' ? ` tiff:Orientation="${orientation}"` : ''
  const elem = orientation !== undefined && form === 'element' ? `<tiff:Orientation>${orientation}</tiff:Orientation>` : ''
  return [
    doctype ? '<!DOCTYPE x [<!ENTITY e "x">]>' : '',
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    `<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:tiff="http://ns.adobe.com/tiff/1.0/"${attr}>`,
    `<dc:creator><rdf:Seq><rdf:li>Synthetic author</rdf:li></rdf:Seq></dc:creator>${elem}`,
    '</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>',
  ].join('')
}

export const tEXt = (keyword: string, text: string): Buffer =>
  chunk('tEXt', Buffer.concat([Buffer.from(`${keyword}\0`, 'latin1'), Buffer.from(text, 'latin1')]))

export const zTXt = (keyword: string, text: string | Buffer): Buffer =>
  chunk('zTXt', Buffer.concat([Buffer.from(`${keyword}\0\0`, 'latin1'), deflateSync(Buffer.from(text))]))

export function iTXt(keyword: string, text: string, compressed = false): Buffer {
  const body = compressed ? deflateSync(Buffer.from(text, 'utf8')) : Buffer.from(text, 'utf8')
  return chunk('iTXt', Buffer.concat([Buffer.from(`${keyword}\0`, 'latin1'), Buffer.from([compressed ? 1 : 0, 0, 0, 0]), body]))
}

export const xmpChunk = (opts?: Parameters<typeof xmp>[0]): Buffer => iTXt('XML:com.adobe.xmp', xmp(opts))

export const eXIf = (orientation: number | null): Buffer => chunk('eXIf', tiff(orientation))

export const tIME = (): Buffer => chunk('tIME', Buffer.from([0x07, 0xea, 12, 18, 12, 0, 0]))

/** ImageMagick-style "Raw profile type" text payload. */
export function rawProfile(kind: string, data: Buffer): Buffer {
  const hex = data.toString('hex').replace(/(.{72})/g, '$1\n')
  return zTXt(`Raw profile type ${kind}`, `\n${kind}\n${String(data.length).padStart(8)}\n${hex}\n`)
}

function box(type: string, payload: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(8 + payload.length, 0)
  head.write(type, 4, 'latin1')
  return Buffer.concat([head, payload])
}

function jumd(uuidHex: string, label: string): Buffer {
  return box('jumd', Buffer.concat([Buffer.from(uuidHex, 'hex'), Buffer.from([0x03]), Buffer.from(`${label}\0`, 'utf8')]))
}

/** Synthetic C2PA manifest store. Not signed: structure only. */
export function c2paStore(options: { ai?: boolean; aiEdited?: boolean; watermark?: boolean; label?: string } = {}): Buffer {
  const source = 'digitalSourceType http://cv.iptc.org/newscodes/digitalsourcetype/'
  const claims = [
    'c2pa.actions.v2',
    options.ai ? `${source}trainedAlgorithmicMedia` : 'c2pa.edited',
    options.aiEdited ? `${source}compositeWithTrainedAlgorithmicMedia` : '',
    options.watermark ? 'c2pa.watermarked.unbound' : '',
  ].join(' ')
  const assertion = box('jumb', Buffer.concat([jumd('6A736F6E00110010800000AA00389B71', 'c2pa.assertions'), box('json', Buffer.from(claims))]))
  const manifest = box('jumb', Buffer.concat([jumd('63326D6100110010800000AA00389B71', 'urn:c2pa:synthetic'), assertion]))
  return box('jumb', Buffer.concat([jumd('6332706100110010800000AA00389B71', options.label ?? 'c2pa'), manifest]))
}

export const caBX = (opts?: Parameters<typeof c2paStore>[0]): Buffer => chunk('caBX', c2paStore(opts))

/** sRGB colour profile stand-in: an iCCP chunk with a tiny compressed payload. */
export const iCCP = (): Buffer => chunk('iCCP', Buffer.concat([Buffer.from('Synthetic ICC\0\0', 'latin1'), deflateSync(Buffer.alloc(128, 7))]))

/** A small clean RGB image. */
export function cleanPng(width = 24, height = 16): Buffer {
  return png(ihdr(width, height), ...idat(width, height), iend())
}

/** Image with every supported carrier, normal orientation, and a colour profile. */
export function metadataPng(width = 24, height = 16): Buffer {
  return png(
    ihdr(width, height),
    iCCP(),
    eXIf(1),
    xmpChunk({ orientation: 1 }),
    tEXt('Author', 'Synthetic author'),
    zTXt('Comment', 'Synthetic comment'),
    caBX({ ai: true, watermark: true }),
    ...idat(width, height, 3, 2),
    tIME(),
    iend(),
  )
}

const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const

/** Deterministic sample value for pixel (x, y), channel c, at the given depth. */
function sample(x: number, y: number, c: number, depth: number, colorType: number): number {
  const max = colorType === 3 ? Math.min(256, 2 ** depth) : 2 ** depth
  return (17 * x + 3 * y + 31 * c + x * y * 7 + (depth === 16 ? x * 257 : 0)) % max
}

/** Pack one row of samples into bytes, MSB first, with a leading filter byte 0. */
function packRow(samples: number[], depth: number): Buffer {
  const bytes = Math.ceil((samples.length * depth) / 8)
  const row = Buffer.alloc(1 + bytes)
  if (depth === 16) {
    samples.forEach((v, i) => row.writeUInt16BE(v, 1 + i * 2))
  } else if (depth === 8) {
    samples.forEach((v, i) => (row[1 + i] = v))
  } else {
    samples.forEach((v, i) => {
      const bit = i * depth
      const at = 1 + (bit >> 3)
      row[at] = (row[at] ?? 0) | (v << (8 - depth - (bit & 7)))
    })
  }
  return row
}

/** Raw (unfiltered, uncompressed) image data, Adam7-ordered when interlaced. */
function rawImage(width: number, height: number, colorType: number, depth: number, interlace: number): Buffer {
  const channels = CHANNELS[colorType] as number
  const rowsFor = (xs: number, ys: number, dx: number, dy: number): Buffer[] => {
    const rows: Buffer[] = []
    for (let y = ys; y < height; y += dy) {
      const samples: number[] = []
      for (let x = xs; x < width; x += dx) for (let c = 0; c < channels; c++) samples.push(sample(x, y, c, depth, colorType))
      if (samples.length > 0) rows.push(packRow(samples, depth))
    }
    return rows
  }
  if (interlace === 0) return Buffer.concat(rowsFor(0, 0, 1, 1))
  return Buffer.concat(ADAM7.flatMap(([xs, ys, dx, dy]) => (xs < width ? rowsFor(xs, ys, dx, dy) : [])))
}

export interface ImageOptions {
  readonly width?: number
  readonly height?: number
  readonly colorType: 0 | 2 | 3 | 4 | 6
  readonly depth: 1 | 2 | 4 | 8 | 16
  readonly interlace?: 0 | 1
  /** Add a tRNS chunk (palette alpha, or a transparent grey/RGB key). */
  readonly transparency?: boolean
  /** Extra chunks inserted before IDAT (display or metadata). */
  readonly before?: readonly Buffer[]
  /** Extra chunks inserted after IDAT. */
  readonly after?: readonly Buffer[]
}

/** A valid PNG of any colour type, bit depth and interlace method. */
export function image(options: ImageOptions): Buffer {
  const { width = 13, height = 11, colorType, depth, interlace = 0, transparency = false } = options
  const chunks: Buffer[] = [ihdr(width, height, depth, colorType, interlace)]
  chunks.push(...(options.before ?? []))
  if (colorType === 3) {
    const entries = Math.min(256, 2 ** depth)
    const plte = Buffer.alloc(entries * 3)
    for (let i = 0; i < entries; i++) {
      plte[i * 3] = (i * 37) & 0xff
      plte[i * 3 + 1] = (i * 91) & 0xff
      plte[i * 3 + 2] = (255 - i * 13) & 0xff
    }
    chunks.push(chunk('PLTE', plte))
    if (transparency) chunks.push(chunk('tRNS', Buffer.from(Array.from({ length: entries }, (_, i) => (i * 53) & 0xff))))
  } else if (transparency && colorType === 0) {
    chunks.push(chunk('tRNS', Buffer.from([0, 1])))
  } else if (transparency && colorType === 2) {
    chunks.push(chunk('tRNS', Buffer.from([0, 1, 0, 2, 0, 3])))
  }
  chunks.push(chunk('IDAT', deflateSync(rawImage(width, height, colorType, depth, interlace))))
  chunks.push(...(options.after ?? []), iend())
  return png(...chunks)
}

/** Every valid (colour type, bit depth) pair in PNG. */
export const VALID_PROFILES: readonly { colorType: 0 | 2 | 3 | 4 | 6; depth: 1 | 2 | 4 | 8 | 16 }[] = [
  ...([1, 2, 4, 8, 16] as const).map((depth) => ({ colorType: 0 as const, depth })),
  ...([8, 16] as const).map((depth) => ({ colorType: 2 as const, depth })),
  ...([1, 2, 4, 8] as const).map((depth) => ({ colorType: 3 as const, depth })),
  ...([8, 16] as const).map((depth) => ({ colorType: 4 as const, depth })),
  ...([8, 16] as const).map((depth) => ({ colorType: 6 as const, depth })),
]
