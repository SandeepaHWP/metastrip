# Privacy

## What metastrip removes

From supported JPEG, PNG and WebP files: EXIF (camera, date, GPS, thumbnails), XMP (editing history, creator, AI tool records), IPTC and Photoshop metadata, C2PA Content Credentials, comments and timestamps. See the [format pages](formats/) for the exact list.

## What it keeps on purpose

- **The image data**, byte for byte.
- **Display information** the picture needs to look right: colour profiles, transparency, palettes, pixel density, the JPEG JFIF header and Adobe colour flag. A colour profile can contain text such as a device or software name. metastrip tells you when it keeps one.

## What it cannot remove

- **Anything in the picture itself**: faces, signs, screens, reflections.
- **Invisible watermarks** embedded in the pixels by some AI image tools. Removing the C2PA label does not remove the watermark.
- **Copies elsewhere**: files you already shared, cloud backups, sidecar files, and records held by the service that made the image.
- **Your operating system's history**, such as recent-file lists and thumbnail caches.

## How it handles your files

- **Offline.** No network requests, telemetry, crash reports or update checks.
- **Originals are never modified.** They are opened read-only, and metastrip checks they did not change while it worked.
- **Copies are written privately, then published.** Each copy is written to a temporary file readable only by you, verified, and only then given its final name and the original's read/write permissions. Existing files are never overwritten.
- **Untrusted images are decoded in a separate process** with a time limit.
- **No metadata values in output.** `inspect`, `clean` and their JSON output report which kinds of metadata were found, never their contents.

## Content Credentials (C2PA)

C2PA is a signed record of where an image came from and how it was edited, including whether AI was used. Removing it from a copy means that copy can no longer prove its history. The original keeps its credentials. Keep your original if you might need that record, and check the terms of the tool that produced the image.
