# Changelog

All notable changes are recorded here. The project follows [Semantic Versioning](https://semver.org/).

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
