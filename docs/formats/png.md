# PNG

A PNG is a signature followed by chunks. Each chunk has a length, a four-letter type, its data and a CRC checksum. metastrip removes whole metadata chunks and copies every other chunk byte for byte, so no checksum needs to change.

## Supported

Still images of every colour type (grayscale, RGB, palette, grayscale with alpha, RGBA) at every valid bit depth from 1 to 16, interlaced or not.

## Removed

| Chunk | Holds |
|---|---|
| `eXIf` | EXIF |
| `tEXt`, `zTXt`, `iTXt` | Text, including XMP (`XML:com.adobe.xmp`) and legacy ImageMagick profiles (`Raw profile type exif`, `iptc`, `8bim`, `xmp`) |
| `tIME` | Last-modified time |
| `caBX` | C2PA Content Credentials |

## Kept unchanged

`IHDR`, `PLTE`, every `IDAT`, `IEND`, and display chunks: `tRNS`, `iCCP`, `sRGB`, `gAMA`, `cHRM`, `sBIT`, `bKGD`, `pHYs`, `hIST`.

## Skipped

- Rotation in EXIF, XMP or a legacy EXIF profile (`ORIENTATION_DEPENDENT`).
- Animated PNG: `acTL`, `fcTL`, `fdAT` (`ANIMATED`).
- HDR colour chunks: `cICP`, `mDCV`, `cLLI` (`HDR_UNSUPPORTED`).
- Any other chunk, including private ones (`UNKNOWN_CHUNK`).
- Legacy profiles that are not metadata, such as an embedded ICC profile in text (`LEGACY_PROFILE_UNSUPPORTED`).
- More than one C2PA store (`C2PA_AMBIGUOUS`).

## Failed

Bad signature, chunk lengths or CRCs, a missing or non-empty `IEND`, data after `IEND`, `IDAT` chunks that are not contiguous, display chunks after `IDAT`, invalid bit depths, `tRNS` on types that already have alpha, and malformed XMP (including any DTD), EXIF or C2PA.

## Verification

An independent reader checks the copy has only allowed chunks, valid CRCs and nothing after `IEND`, and that it equals the original's kept chunks exactly. Both files are then decoded in a separate process at their native bit depth, without colour conversion, and the samples must match.
