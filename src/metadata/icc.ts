import { fail, skip } from '../core/errors'

export interface IccFragment {
  readonly sequence: number
  readonly total: number
  readonly data: Buffer
}

/**
 * Join ICC_PROFILE fragments that appear in file order and check the result
 * is a complete profile with a valid header. Missing, repeated or
 * out-of-order pieces skip the file; a bad header fails it.
 */
export function assembleIccProfile(fragments: readonly IccFragment[], maxBytes: number): Buffer {
  const total = fragments[0]?.total ?? 0
  if (total === 0 || fragments.length !== total) throw skip('ICC_INCOMPLETE')
  fragments.forEach((f, i) => {
    if (f.total !== total || f.sequence !== i + 1) throw skip('ICC_INCOMPLETE')
  })
  const size = fragments.reduce((n, f) => n + f.data.length, 0)
  if (size > maxBytes) throw skip('TOO_LARGE')
  const profile = Buffer.concat(fragments.map((f) => f.data))
  if (profile.length < 128 || profile.readUInt32BE(0) !== profile.length) throw fail('METADATA_MALFORMED')
  if (profile.toString('latin1', 36, 40) !== 'acsp') throw fail('METADATA_MALFORMED')
  return profile
}
