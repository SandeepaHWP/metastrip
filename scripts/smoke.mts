/*
 * End-to-end smoke test of the built CLI on synthetic files.
 * Run after `npm run build`:  node scripts/smoke.mts
 * Exits non-zero on the first failed check.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as J from '../tests/helpers/jpeg.mts'
import * as P from '../tests/helpers/png.mts'
import * as W from '../tests/helpers/webp.mts'

const root = join(import.meta.dirname, '..')
const cliPath = join(root, 'dist', 'cli', 'index.js')
const work = mkdtempSync(join(tmpdir(), 'metastrip-smoke-'))
const input = join(work, 'in')
const out = join(work, 'out')
let failures = 0

function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n      ${detail}`}`)
  if (!ok) failures++
}

function cli(...args: string[]) {
  return spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8' })
}

function cliWithEnv(env: Record<string, string>, ...args: string[]) {
  return spawnSync(process.execPath, [cliPath, ...args], { encoding: 'utf8', env: { ...process.env, ...env } })
}

const sha = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex')

try {
  if (!existsSync(cliPath)) throw new Error('dist/cli/index.js is missing: run `npm run build` first')

  // Synthetic inputs: three cleanable, one rotated, one damaged.
  const files: Record<string, Buffer> = {
    'photo.jpg': J.withSegments(await J.baseJpeg(), J.jfif(), J.exif(), J.comment('Synthetic'), ...J.app11(J.c2paStore(), 2)),
    'poster.png': P.metadataPng(),
    'sticker.webp': W.extended(await W.baseWebp({ alpha: true }), { width: 32, height: 24 }, [W.exif(), W.xmpChunk(W.xmp())]),
    'rotated.jpg': J.withSegments(await J.baseJpeg(), J.exif({ orientation: 6 })),
    'damaged.png': (() => {
      const b = P.cleanPng()
      b[20] = (b[20] ?? 0) ^ 0xff
      return b
    })(),
  }
  mkdirSync(input)
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(input, name), bytes)
  const before = Object.fromEntries(Object.keys(files).map((n) => [n, sha(join(input, n))]))

  check('version prints', cli('--version').status === 0)

  const dry = cli('clean', input, '--out', out, '--dry-run')
  check('dry run exits 1 (has a skip and a failure)', dry.status === 1, dry.stderr)
  check('dry run writes nothing', !existsSync(out))

  const run = cli('clean', input, '--out', out, '--json', '--jobs', '2')
  check('clean exits 1 (has a skip and a failure)', run.status === 1, run.stderr)
  const results = run.stdout.trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>)
  const byName = new Map(results.filter((r) => typeof r.input === 'string').map((r) => [String(r.input).split(/[\\/]/).pop(), r]))
  for (const name of ['photo.jpg', 'poster.png', 'sticker.webp']) {
    check(`${name} verified`, byName.get(name)?.status === 'verified', JSON.stringify(byName.get(name)))
  }
  check('rotated.jpg skipped', byName.get('rotated.jpg')?.code === 'ORIENTATION_DEPENDENT')
  check('damaged.png failed', byName.get('damaged.png')?.status === 'failed')

  const written = existsSync(out) ? readdirSync(out).sort() : []
  check('only verified copies are written', JSON.stringify(written) === JSON.stringify(['photo.clean.jpg', 'poster.clean.png', 'sticker.clean.webp']), written.join(', '))

  for (const [src, copy] of [['photo.jpg', 'photo.clean.jpg'], ['poster.png', 'poster.clean.png'], ['sticker.webp', 'sticker.clean.webp']] as const) {
    const v = cli('verify', join(input, src), join(out, copy))
    check(`verify ${copy}`, v.status === 0, v.stdout + v.stderr)
  }

  check('originals unchanged', Object.keys(files).every((n) => sha(join(input, n)) === before[n]))

  const again = cli('clean', join(input, 'photo.jpg'), '--out', out, '--json')
  check('existing output is never overwritten', again.status === 1 && again.stdout.includes('OUTPUT_EXISTS'))

  // A decode that runs past its time limit is killed; nothing is published.
  const slowOut = join(work, 'slow')
  const slow = cliWithEnv({ METASTRIP_DECODE_TIMEOUT_MS: '1' }, 'clean', join(input, 'photo.jpg'), '--out', slowOut, '--json')
  check('timed-out decode fails the file', slow.status === 1 && slow.stdout.includes('DECODE_FAILED'), slow.stdout + slow.stderr)
  check('timed-out decode publishes nothing', !existsSync(slowOut) || readdirSync(slowOut).length === 0)

  check('missing --out is a usage error (2)', cli('clean', input).status === 2)
  check('bad --jobs is a usage error (2)', cli('clean', input, '--out', out, '--jobs', '9').status === 2)
} catch (err) {
  check('smoke test ran', false, String(err))
} finally {
  rmSync(work, { recursive: true, force: true })
}

if (failures > 0) {
  console.error(`\n${failures} smoke check(s) failed`)
  process.exit(1)
}
console.log('\nAll smoke checks passed')
