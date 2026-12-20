# WebP

A WebP is a RIFF container of chunks. Each chunk has a four-character code, a size and its data, padded to an even length. metastrip removes whole metadata chunks with their padding.

## Supported

Still images: lossy (`VP8 `), lossy with alpha (`ALPH` + `VP8 `) and lossless (`VP8L`), in the simple or extended (`VP8X`) layout.

## Removed

| Chunk | Holds |
|---|---|
| `EXIF` | EXIF, with or without a leading `Exif\0\0` |
| `XMP ` | XMP (the code ends with a space) |
| `C2PA` | C2PA Content Credentials |

## Kept unchanged

`VP8X`, `ICCP`, `ALPH`, `VP8 `, `VP8L`.

## The only bytes that change

- The EXIF (`0x08`) and XMP (`0x04`) flags in the `VP8X` header are cleared. Every other flag and the canvas size stay as they are.
- The RIFF size field is rewritten for the shorter file.

An extended file stays extended even when no metadata remains.

## Skipped

- Rotation in any EXIF or XMP chunk (`ORIENTATION_DEPENDENT`).
- Animation: the animation flag, `ANIM` or `ANMF` (`ANIMATED`).
- Unknown chunks, metadata in a simple-layout file, and `C2PA` chunks that are not C2PA (`UNKNOWN_CHUNK`).
- Gain-map or motion-photo XMP (`MULTI_PICTURE`) and more than one C2PA store (`C2PA_AMBIGUOUS`).

## Failed

A RIFF size that does not match the file, data after the RIFF size (`TRAILING_DATA`), non-zero padding, a `VP8X` of the wrong size, an ICC flag without an `ICCP` chunk (or the reverse), a canvas that does not match the image, `ALPH` in the wrong place, and malformed EXIF, XMP or C2PA.

## Verification

An independent reader checks the RIFF size, padding and allowed chunks, that the EXIF and XMP flags are clear and the ICC flag matches, and that the copy equals the original's kept chunks with those two fields updated. Both files are then decoded in a separate process and the samples must match.
