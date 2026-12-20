/*
 * Write a set of synthetic sample images to tests/fixtures/generated/
 * (ignored by git) for trying the CLI by hand:
 *
 *   npm run fixtures
 *   npm run cli -- inspect tests/fixtures/generated
 *
 * Every file is generated. Never add real photos here.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as J from '../tests/helpers/jpeg.mts'
import * as P from '../tests/helpers/png.mts'
import * as W from '../tests/helpers/webp.mts'

const dir = join(import.meta.dirname, '..', 'tests', 'fixtures', 'generated')
mkdirSync(dir, { recursive: true })

const jpeg = await J.baseJpeg({ width: 64, height: 48, icc: true })
const webp = await W.baseWebp({ width: 64, height: 48, alpha: true })
const damaged = P.cleanPng()
damaged[20] = (damaged[20] ?? 0) ^ 0xff

const files: Record<string, Buffer> = {
  'normal.png': P.metadataPng(64, 48),
  'clean.png': P.cleanPng(64, 48),
  'rotated.png': P.png(P.ihdr(48, 64), P.eXIf(6), ...P.idat(48, 64), P.iend()),
  'bad-crc.png': damaged,
  'palette.png': P.image({ colorType: 3, depth: 4, transparency: true, before: [P.tEXt('Author', 'Synthetic author')] }),
  'photo.jpg': J.withSegments(jpeg, J.jfif(), J.exif(), J.xmpSegment(J.xmp({ orientation: 1 })), J.photoshop([{ id: 0x0404, data: J.iptc() }]), ...J.app11(J.c2paStore({ aiEdited: true }), 2), J.comment('Synthetic')),
  'rotated.jpg': J.withSegments(jpeg, J.exif({ orientation: 6 })),
  'sticker.webp': W.extended(webp, { width: 64, height: 48 }, [W.exif(), W.xmpChunk(W.xmp()), W.c2pa({ ai: true, watermark: true })]),
}
for (const [name, bytes] of Object.entries(files)) writeFileSync(join(dir, name), bytes)
console.log(`Wrote ${Object.keys(files).length} synthetic files to ${dir}`)
