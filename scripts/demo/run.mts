/*
 * Re-record docs/demo.gif from real metastrip output on synthetic photos.
 * Needs a build (npm run build) and Python 3 with Pillow (set PYTHON to choose one).
 *
 *   npm run demo
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as J from '../../tests/helpers/jpeg.mts'
import * as P from '../../tests/helpers/png.mts'
import * as W from '../../tests/helpers/webp.mts'

const root = join(import.meta.dirname, '..', '..')
const work = mkdtempSync(join(tmpdir(), 'metastrip-demo-'))
const photos = join(work, 'photos')
mkdirSync(photos)

const icc = J.extractIcc(await J.baseJpeg({ icc: true, width: 64, height: 48 }))
writeFileSync(
  join(photos, 'beach.jpg'),
  J.withSegments(
    await J.baseJpeg({ width: 64, height: 48 }),
    J.jfif(),
    J.exif(),
    J.xmpSegment(J.xmp({ orientation: 1 })),
    ...J.iccSegments(icc, 1),
    J.photoshop([{ id: 0x0404, data: J.iptc() }]),
    ...J.app11(J.c2paStore({ aiEdited: true }), 2),
    J.comment('Synthetic'),
  ),
)
writeFileSync(join(photos, 'portrait.jpg'), J.withSegments(await J.baseJpeg({ width: 48, height: 64 }), J.exif({ orientation: 6 })))
writeFileSync(
  join(photos, 'poster.png'),
  P.png(P.ihdr(64, 48), P.tEXt('Author', 'Synthetic author'), P.xmpChunk({ orientation: 1 }), P.caBX({ ai: true, watermark: true }), ...P.idat(64, 48), P.iend()),
)
const webp = await W.baseWebp({ width: 64, height: 48, lossless: true, alpha: true })
writeFileSync(join(photos, 'sticker.webp'), W.extended(webp, { width: 64, height: 48 }, [W.exif(), W.xmpChunk(W.xmp())]))

const cli = join(root, 'dist', 'cli', 'index.js')
const capture = (file: string, args: string[], withStderr = false): void => {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd: work, encoding: 'utf8' })
  writeFileSync(join(work, file), r.stdout + (withStderr ? r.stderr : ''))
}
capture('inspect.txt', ['inspect', 'photos'])
capture('clean.txt', ['clean', 'photos', '--out', 'clean'], true)
capture('verify.txt', ['verify', 'photos/beach.jpg', 'clean/beach.clean.jpg'])

const gif = join(root, 'docs', 'demo.gif')
const py = spawnSync(process.env.PYTHON ?? 'python3', [join(import.meta.dirname, 'make_gif.py'), gif], { cwd: work, stdio: 'inherit' })
rmSync(work, { recursive: true, force: true })
process.exit(py.status ?? 1)
