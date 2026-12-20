# Changelog

All notable changes are recorded here. The project follows [Semantic Versioning](https://semver.org/).

## Unreleased

### Added

- PNG: every colour type (grayscale, RGB, palette, grayscale with alpha, RGBA) at every valid bit depth from 1 to 16, interlaced or not. Previously only 8-bit RGB and RGBA without interlacing were cleaned.
- CI on Linux, Windows and macOS with Node 22 and 24, and an end-to-end smoke test of the CLI.
- Works on Node.js 22.12 and later (previously 24 and later).
- Images are decoded for verification in a separate process with a time limit, one at a time.
- Copies get the original's read/write permissions once verified (previously always private).
- A note when temporary files from an interrupted run are found, or when one could not be removed.
- Independent integration tests with ExifTool, run in CI.
- `npm run fixtures` and `npm run demo` scripts, Dependabot, and documentation: troubleshooting for every code, privacy, testing and one page per format.

### Fixed

- Pixel verification now compares the image's native samples. Before, the decoder converted to 8-bit sRGB first, which dropped the low byte of 16-bit images and applied colour profiles, so a small pixel change could go unnoticed by that check. Protected-byte verification, which runs first, was not affected.

## 0.2.0 — 2026-12-20

### Added

- WebP support: remove EXIF, XMP and C2PA chunks from lossy, lossless and alpha still images, clear the matching VP8X flags and rewrite the RIFF size. Keeps the colour profile and alpha.
- Skip animated WebP, rotated images and unknown chunks.
- Demo GIF in the README.

## 0.1.0 — 2026-12-20

### Added

- JPEG support: remove EXIF, XMP and Extended XMP, metadata-only Photoshop/IPTC blocks, split C2PA (APP11), Ducky and comments from 8-bit baseline and progressive JPEGs, walking every scan. Keeps JFIF, the colour profile and the Adobe colour flag.
- Skip JPEGs that depend on rotation, rely on EXIF for colour, hold more than one picture or HDR gain map, have appended data, header thumbnails or unknown segments.
- Separate notices for images made with generative AI and images edited with it.
- PNG support: remove eXIf, tEXt, zTXt, iTXt, tIME and caBX (C2PA) from 8-bit RGB and RGBA images without re-encoding.
- Skip images that depend on rotation (EXIF, XMP or legacy profiles), animation, HDR colour chunks or unknown chunks.
- Independent verification of every copy: structure, protected bytes and decoded pixels.
- Safe output: private staging file, no-replace publishing, originals opened read-only.
- `inspect`, `clean` and `verify` commands with `--json`, `--dry-run`, `--recursive` and `--jobs`.
- Notices for Content Credentials, AI-generated labels, recorded watermarks and kept colour profiles.
- Project skeleton: TypeScript build, test setup and a basic `metastrip` command.
- Shared types and default resource limits.
- README, contributing guide and security policy.
