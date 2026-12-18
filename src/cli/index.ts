#!/usr/bin/env node
import { Command } from 'commander'

const EXIT_USAGE = 2

const program = new Command()
  .name('metastrip')
  .description(
    'Strip EXIF, XMP, IPTC and C2PA from JPEG, PNG and WebP files offline without re-encoding the image data.',
  )
  .version('0.1.0')
  .exitOverride()

program.parseAsync(process.argv).catch((err: { exitCode?: number }) => {
  process.exitCode = typeof err.exitCode === 'number' && err.exitCode !== 0 ? EXIT_USAGE : 0
})
