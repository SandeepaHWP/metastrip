/*
 * Child process that decodes one untrusted image and reports only its
 * dimensions and a hash of its samples. Started by isolated.ts. A crash or
 * hang here cannot take the main process with it.
 */
import { createHash } from 'node:crypto'
import { decodeRaw } from './decode'

interface Request {
  readonly bytes: Uint8Array
  readonly maxMegapixels: number
}

process.once('message', (message: Request) => {
  decodeRaw(Buffer.from(message.bytes), { maxMegapixels: message.maxMegapixels })
    .then((d) => ({
      ok: true,
      summary: {
        width: d.width,
        height: d.height,
        channels: d.channels,
        depth: d.depth,
        sha256: createHash('sha256').update(d.data).digest('hex'),
      },
    }))
    .catch(() => ({ ok: false }))
    .then((reply) => process.send?.(reply, () => process.disconnect?.()))
})
