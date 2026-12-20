#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Command, CommanderError } from 'commander'
import { EXIT_INTERRUPTED, EXIT_USAGE, runClean, runInspect, runVerify, UsageError } from './commands'

/** Version from the package.json shipped next to dist/. */
const version = (JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8')) as { version: string }).version

const controller = new AbortController()
process.on('SIGINT', () => {
  if (controller.signal.aborted) process.exit(EXIT_INTERRUPTED)
  controller.abort()
  process.stderr.write('\nStopping. Nothing more will be published. Press Ctrl-C again to quit now.\n')
})

const env = { signal: controller.signal }
const finish = (code: number): void => {
  process.exitCode = controller.signal.aborted ? EXIT_INTERRUPTED : code
}

const program = new Command()
  .name('metastrip')
  .description(
    'Strip EXIF, XMP, IPTC and C2PA from JPEG, PNG and WebP files offline without re-encoding the image data.',
  )
  .version(version)
  .exitOverride()

program
  .command('inspect')
  .description('List the metadata found in each file and whether it can be cleaned. Writes nothing.')
  .argument('<paths...>', 'files or folders')
  .option('-r, --recursive', 'include subfolders')
  .option('--json', 'one JSON object per file on stdout')
  .action(async (paths: string[], opts: unknown) => finish(await runInspect(paths, opts, env)))

program
  .command('clean')
  .description('Write verified copies without metadata. Originals are never changed.')
  .argument('<paths...>', 'files or folders')
  .requiredOption('-o, --out <dir>', 'folder for the cleaned copies')
  .option('-r, --recursive', 'include subfolders')
  .option('-n, --dry-run', 'check everything but write nothing')
  .option('--json', 'one JSON object per file on stdout')
  .option('-j, --jobs <n>', 'files to process at once (1 or 2)', '1')
  .action(async (paths: string[], opts: unknown) => finish(await runClean(paths, opts, env)))

program
  .command('verify')
  .description('Check that a copy is a clean, pixel-identical version of its original. Writes nothing.')
  .argument('<original>', 'the original file')
  .argument('<copy>', 'the cleaned copy')
  .option('--json', 'one JSON object on stdout')
  .action(async (original: string, copy: string, opts: unknown) => finish(await runVerify(original, copy, opts, env)))

program.parseAsync(process.argv).catch((err: unknown) => {
  if (err instanceof CommanderError) {
    process.exitCode = err.exitCode === 0 ? 0 : EXIT_USAGE
  } else if (err instanceof UsageError) {
    process.stderr.write(`metastrip: ${err.message}\n`)
    process.exitCode = EXIT_USAGE
  } else {
    process.stderr.write('metastrip: unexpected error\n')
    process.exitCode = EXIT_USAGE
  }
})
