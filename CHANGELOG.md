# Changelog

All notable changes are recorded here. The project follows [Semantic Versioning](https://semver.org/).

## Unreleased

### Added

- PNG support: remove eXIf, tEXt, zTXt, iTXt, tIME and caBX (C2PA) from 8-bit RGB and RGBA images without re-encoding.
- Skip images that depend on rotation (EXIF, XMP or legacy profiles), animation, HDR colour chunks or unknown chunks.
- Independent verification of every copy: structure, protected bytes and decoded pixels.
- Safe output: private staging file, no-replace publishing, originals opened read-only.
- `inspect`, `clean` and `verify` commands with `--json`, `--dry-run`, `--recursive` and `--jobs`.
- Notices for Content Credentials, AI-generated labels, recorded watermarks and kept colour profiles.
- Project skeleton: TypeScript build, test setup and a basic `metastrip` command.
- Shared types and default resource limits.
- README, contributing guide and security policy.
