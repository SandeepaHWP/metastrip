# Contributing to metastrip

Thanks for helping. metastrip is a privacy tool, so a few rules are stricter than in most projects.

## Never commit real photos

- Use only **synthetic** test images that you generate with a script, or images you have a clear license for.
- Do not commit, attach or paste personal photos, EXIF dumps, file paths from your machine, or keys. This applies to pull requests, issues and comments too.
- Generated fixtures go in `tests/fixtures/generated/`, which is ignored by git. Add the script that generates them, not the files.

## Setup

You need Node.js 24 LTS. With nvm:

```sh
nvm install
nvm use
npm ci
```

## Checks

Run these before opening a pull request:

```sh
npm run typecheck
npm test
npm run build
```

`npm run test:integration` runs tests that call independent tools such as `exiftool` and `c2patool`. Install those first, and run the tests with network access blocked.

## Rules for changes

- **Never re-encode image data.** metastrip copies image bytes exactly. A change that decodes and saves pixels will not be accepted.
- **Every format change needs three tests:** a file that is cleaned correctly, a file that is rejected, and a comparison showing the protected image bytes are unchanged.
- **Fail closed.** If a file has something the code does not understand, skip it with a clear reason. Do not guess.
- **No network code** in the engine or the app. No analytics, update checks or remote lookups.
- **No metadata values in logs or output.** Report counts and families, not contents.
- Keep pull requests small and focused on one change.

## Commit messages

Use [Conventional Commits](https://www.conventionalcommits.org/), for example:

```
feat(png): remove caBX chunks
fix(jpeg): reject truncated APP11 fragments
docs: explain skipped rotated photos
```

## Project layout

| Folder | Contents |
|---|---|
| `src/core` | Shared types, limits and decision rules |
| `src/formats` | JPEG, PNG and WebP parsers |
| `src/metadata` | TIFF/EXIF, XMP, IPTC, C2PA (JUMBF) and ICC readers |
| `src/verify` | Independent checks of each output |
| `src/io` | Reading inputs and safely writing outputs |
| `src/jobs` | Batch queue and redacted reports |
| `src/cli` | Command-line interface |
| `src/desktop` | Electron app (planned) |
| `tests` | Unit, property and integration tests |

See [docs/architecture.md](docs/architecture.md) for how the pieces fit together.
