# JPEG

A JPEG is a series of marker segments followed by entropy-coded scan data. metastrip walks every marker and every scan through to the end-of-image marker, removes whole metadata segments, and copies everything else byte for byte.

## Supported

Single-image 8-bit baseline, extended sequential and progressive JPEG with Huffman coding, in grayscale or three-component colour. Every scan of a progressive file is walked, including tables and segments between scans, stuffed bytes and restart markers.

## Removed

| Segment | Holds |
|---|---|
| APP1 `Exif` | EXIF, including GPS and embedded thumbnails |
| APP1 XMP and Extended XMP | XMP packets (extended parts are joined and checked before removal) |
| APP13 `Photoshop 3.0` | IPTC and other metadata-only Photoshop resources |
| APP11 `JP` | C2PA Content Credentials, possibly split over several segments |
| APP12 `Ducky` | Save-for-web settings and text |
| COM | Comments |

## Kept unchanged

SOI, frame headers, Huffman and quantization tables, restart intervals, every scan, EOI, a thumbnail-free JFIF header (APP0), the complete ICC profile (APP2) and the Adobe colour transform (APP14).

## Skipped

- Rotation in EXIF or XMP (`ORIENTATION_DEPENDENT`).
- Colour space given only by EXIF, with no ICC profile (`COLOR_DEPENDENT`).
- MPF, gain-map or motion-photo XMP (`MULTI_PICTURE`), and any data after the end of the image (`APPENDED_DATA`).
- JFIF or JFXX thumbnails (`THUMBNAIL_UNSUPPORTED`).
- Photoshop resources that are not metadata, such as paths or clipping paths (`PHOTOSHOP_RESOURCE_UNSUPPORTED`).
- Incomplete or reordered ICC profiles (`ICC_INCOMPLETE`).
- Unknown application segments, and APP11 data that is not C2PA (`UNKNOWN_SEGMENT`).
- CMYK, 12-bit, arithmetic, lossless and hierarchical JPEG (`JPEG_PROFILE_UNSUPPORTED`).

## Failed

Truncation, invalid segment lengths, unexpected or out-of-order restart markers, more than one frame, scans before the frame, and malformed EXIF, XMP (including any DTD), Extended XMP, Photoshop resources or C2PA.

## Verification

An independent walker checks the copy contains only allowed markers and APP segments and equals the original with exactly the removable segments taken out. Both files are then decoded in a separate process without colour conversion, and the samples must match.
