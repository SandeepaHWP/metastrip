# Troubleshooting

Every file gets one result. **Skipped** means metastrip recognised something it will not clean safely. **Failed** means the file is damaged or a check did not pass. In both cases nothing is written for that file, the original is untouched, and the rest of the batch continues.

`metastrip inspect` shows the same codes without writing anything.

## Skipped

| Code | What it means | What to do |
|---|---|---|
| `ORIENTATION_DEPENDENT` | The photo is stored sideways or mirrored, and a metadata tag tells viewers to turn it. Removing the tag would show it the wrong way round. | Export an upright copy from your editor or phone (for example, rotate and save, or "export" rather than "share original"), then clean that. |
| `COLOR_DEPENDENT` | Only EXIF says which colour space the JPEG uses (Adobe RGB or "uncalibrated"). Without it, colours would shift. | Export with an embedded colour profile (ICC), then clean that. |
| `MULTI_PICTURE` | The file holds more than one picture, such as an HDR gain map, a motion photo, or an MPF preview. | Export a plain single image (for example, turn off HDR or Live/Motion photo for the export). |
| `APPENDED_DATA` | Extra data follows the end of the JPEG, often a video or second image. | Export a plain JPEG. |
| `THUMBNAIL_UNSUPPORTED` | The JPEG header (JFIF/JFXX) carries a preview image. | Re-export without a thumbnail. |
| `ICC_INCOMPLETE` | The colour profile is split into pieces, and some are missing or out of order. | Re-export the image. |
| `PHOTOSHOP_RESOURCE_UNSUPPORTED` | The Photoshop block contains more than metadata, such as a clipping path. | Save a copy without paths from Photoshop, then clean that. |
| `UNKNOWN_SEGMENT` | A JPEG application segment metastrip does not recognise. It cannot promise to remove what it cannot identify. | Re-export from a standard editor, or open an issue describing the tool that made it. |
| `UNKNOWN_CHUNK` | A PNG or WebP chunk metastrip does not recognise. | As above. |
| `LEGACY_PROFILE_UNSUPPORTED` | An old ImageMagick-style text block holds data metastrip does not handle, such as an embedded colour profile. | Re-export the PNG. |
| `C2PA_AMBIGUOUS` | More than one set of Content Credentials is embedded. | Re-export the image. |
| `JPEG_PROFILE_UNSUPPORTED` | CMYK, 12-bit, arithmetic-coded, lossless or hierarchical JPEG. | Export an ordinary 8-bit RGB or grayscale JPEG. |
| `ANIMATED` | Animated PNG or WebP. | Not supported yet. |
| `HDR_UNSUPPORTED` | The PNG uses HDR colour chunks (`cICP`, `mDCV`, `cLLI`). | Export a standard dynamic range PNG. |
| `FORMAT_UNSUPPORTED` | Not a JPEG, PNG or WebP file (checked by content, not by name). | Convert it in an editor first. |
| `TOO_LARGE` | Over the safety limits: 128 MiB, 40 megapixels, or very large metadata. | Resize or re-export. |
| `NOT_REGULAR_FILE` | A link or special file. metastrip never follows links. | Point metastrip at the real file. |
| `OUTPUT_EXISTS` | A file with the output name already exists. metastrip never overwrites. | Use a new `--out` folder or remove the old copy. |
| `OUTPUT_COLLISION` | Two inputs would produce the same output name (for example, names that differ only by case). | Rename one input or clean them separately. |

## Failed

| Code | What it means | What to do |
|---|---|---|
| `MALFORMED` | The file is damaged or not a valid image. | Re-export or re-download it. |
| `BAD_CHECKSUM` | A PNG checksum does not match: the file is damaged. | Re-export or re-download it. |
| `TRAILING_DATA` | A PNG or WebP has extra bytes after the image. | Re-export the image. |
| `METADATA_MALFORMED` | The metadata itself is damaged or could not be read safely, so metastrip cannot tell whether it affects the image. | Re-export the image. |
| `DECODE_FAILED` | The image could not be decoded for verification, or decoding took too long and was stopped. | Check the file opens in a viewer. If it does, please report it. |
| `VERIFY_FAILED` | The cleaned copy did not pass verification and was discarded. | Please report this: it should not happen. |
| `SOURCE_CHANGED` | The original changed while metastrip was working. | Run again when nothing else is writing the file. |
| `READ_FAILED` | The file could not be read (missing, or no permission). | Check the path and permissions. |
| `WRITE_FAILED` | The copy could not be written (no permission or no space). | Check the output folder. |
| `PUBLISH_UNSUPPORTED` | The output folder's file system cannot publish a file without risking an overwrite (for example, some FAT or exFAT drives). | Use an output folder on your main drive. |
| `CANCELLED` | You pressed Ctrl-C before this copy was published. | Run again. |
| `INTERNAL_ERROR` | Something unexpected went wrong. Nothing was published. | Please report it with the steps to reproduce. |

## Notes

- **"Temporary files … were left in the output folder"**: an earlier run was interrupted. Files named `.metastrip-*.tmp` are incomplete copies and are safe to delete.
- **"Colour profile kept"**: colour profiles are needed for correct colours. They can contain descriptive text such as a device or software name.
- **Content Credentials notes**: the copy loses its embedded credentials. If the credentials record an invisible watermark, that watermark is part of the pixels and stays in the copy.

When reporting a problem, please describe the file's structure or share a synthetic file. Do not upload personal photos.
