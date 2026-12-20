# metastrip

[![CI](https://github.com/SandeepaHWP/metastrip/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/SandeepaHWP/metastrip/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/metastrip)](https://www.npmjs.com/package/metastrip)

Strip EXIF, XMP, IPTC and C2PA from JPEG, PNG and WebP files offline without re-encoding the image data.

metastrip keeps your original, verifies each copy and explains when a photo depends on metadata for its appearance.

![metastrip inspecting, cleaning and verifying synthetic photos](docs/demo.gif)

> **Status: early release (0.2.0).** PNG, JPEG and WebP cleaning work for the profiles in the table below. Check the skip reasons and keep your originals.

## Why

Photos carry more than pixels. A camera or phone file can include your GPS location, device model, exact capture time and time zone. Editors add the original filename, edit history and software names. Some tools add signed Content Credentials (C2PA). Most of this travels with the file when you share it.

Many "metadata removers" decode the image and save it again. That re-compresses it and quietly changes the pixels. metastrip takes a different approach: it removes the metadata blocks and copies the image data byte for byte.

## How it works

1. **Read** the file structure: JPEG segments, PNG chunks or WebP RIFF chunks.
2. **Classify** every block as image data, display information (such as a colour profile) or metadata.
3. **Decide** whether the file can be cleaned safely. If a photo relies on metadata to look right, such as a rotation tag, metastrip skips it and explains why.
4. **Write** a new copy without the metadata blocks, to a separate output folder.
5. **Verify** the copy: the structure is valid, no metadata remains, the image bytes are identical and both files decode to exactly the same pixels.
6. **Publish** the copy only if every check passes. Your original is never modified.

## Install

You need [Node.js](https://nodejs.org/) 22.12 or later.

```sh
npm install -g metastrip
metastrip --help
```

Or run it once without installing:

```sh
npx metastrip inspect ./photos
```

## Support

| Format | Removes | Keeps | Skips (v1) |
|---|---|---|---|
| PNG | eXIf, tEXt, zTXt, iTXt, tIME, caBX (C2PA) | Image data, transparency, palette, colour profile, density. Every colour type and bit depth (1–16), interlaced or not | Animated PNG, HDR colour chunks, unknown private chunks |
| JPEG | EXIF, XMP and Extended XMP (APP1), Photoshop/IPTC (APP13), C2PA (APP11), Ducky (APP12), comments | Image data, every scan, tables, JFIF header, colour profile, Adobe colour flag | Rotated photos, colours that rely on EXIF, multi-picture files and HDR gain maps, appended data, header thumbnails, CMYK, 12-bit, arithmetic and lossless coding |
| WebP | EXIF, XMP, C2PA | Image data, alpha, colour profile, VP8X header (only the EXIF and XMP flags and the RIFF size change) | Rotated photos, animation, unknown chunks |

PNG, JPEG and WebP work now. A desktop app comes next.

## Usage

```sh
metastrip inspect ./photos --recursive
metastrip clean ./photos --out ./copies --recursive --dry-run
metastrip clean ./photos --out ./copies --recursive
metastrip verify ./photos/beach.jpg ./copies/beach.clean.jpg
```

- `inspect` lists the format, size and metadata families found. It never prints metadata values.
- `clean` writes `name.clean.ext` copies into the output folder and refuses to overwrite existing files.
- `verify` checks a copy against its original.

| Exit code | Meaning |
|---|---|
| 0 | Every file succeeded |
| 1 | At least one file was skipped or failed |
| 2 | Invalid usage or nothing to process |
| 130 | Interrupted |

## Documentation

- [Troubleshooting](docs/troubleshooting.md): what every skip and failure code means and what to do.
- [Privacy](docs/privacy.md): what is removed, kept and out of reach.
- Formats: [JPEG](docs/formats/jpeg.md), [PNG](docs/formats/png.md), [WebP](docs/formats/webp.md).
- [Architecture](docs/architecture.md) and [testing](docs/testing.md) for contributors.

## What metastrip does not do

- **It does not change pixels.** Anything visible in the picture, such as faces, signs or screens, stays in the picture.
- **It does not remove invisible watermarks.** Some AI image tools embed a watermark in the pixels themselves. Removing the C2PA label does not remove that watermark.
- **It does not reach copies elsewhere.** Files you already shared, cloud backups, sidecar files and online records are out of its reach.
- **It keeps the colour profile.** Colour profiles are needed for correct colours, and they can contain descriptive text. metastrip reports when it keeps one.

Removing C2PA Content Credentials removes the signed record of where the image came from. Keep your original if you might need that record, and check the terms of the tool that produced the image.

## Privacy

metastrip runs entirely on your computer. It makes no network requests, sends no telemetry or crash reports and does not check for updates. Logs stay in memory and never include file names, paths or metadata values.

## Development

You need Node.js 22.12 or later (development uses the version in `.nvmrc`).

```sh
nvm use        # reads .nvmrc
npm ci
npm run typecheck
npm test
npm run build
npm run cli -- --help
```

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Report security issues as described in [SECURITY.md](SECURITY.md), not in public issues.

## License

[MIT](LICENSE)
