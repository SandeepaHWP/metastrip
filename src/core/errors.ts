/** Stable reason codes. Each has a short explanation for people. */
export const REASONS = {
  // Skips: a recognised feature that is not supported, or would change appearance.
  FORMAT_UNSUPPORTED: "This file type isn't supported yet.",
  PNG_PROFILE_UNSUPPORTED: 'Only 8-bit RGB and RGBA PNG images without interlacing are supported so far.',
  JPEG_PROFILE_UNSUPPORTED:
    'Only 8-bit baseline and progressive JPEG images in grayscale or colour are supported so far.',
  UNKNOWN_SEGMENT: "The file contains a data block metastrip can't identify, so it can't promise a clean copy.",
  THUMBNAIL_UNSUPPORTED: "The file's header includes a preview image, which isn't supported yet.",
  MULTI_PICTURE: 'The file contains more than one picture (such as an HDR gain map or motion photo).',
  APPENDED_DATA: 'The file has extra data after the image, such as a second picture or video.',
  ICC_INCOMPLETE: 'The colour profile is split into pieces that are missing or out of order.',
  COLOR_DEPENDENT: 'Removing the metadata may change the colours. Export with an embedded colour profile first.',
  PHOTOSHOP_RESOURCE_UNSUPPORTED: 'The file contains Photoshop data, such as a clipping path, that may affect how it is used.',
  ANIMATED: "Animated images aren't supported yet.",
  HDR_UNSUPPORTED: "This image uses HDR colour information that isn't supported yet.",
  ORIENTATION_DEPENDENT: 'This photo relies on rotation or mirroring. Export an upright copy first.',
  UNKNOWN_CHUNK: "The file contains data metastrip can't identify, so it can't promise a clean copy.",
  LEGACY_PROFILE_UNSUPPORTED: "The file stores metadata in an older format that isn't supported yet.",
  C2PA_AMBIGUOUS: 'The file contains more than one set of Content Credentials.',
  TOO_LARGE: 'The file or its metadata is larger than the safety limits allow.',
  NOT_REGULAR_FILE: 'Only regular files are processed. Links and special files are skipped.',
  OUTPUT_EXISTS: 'A file with the output name already exists. Nothing was overwritten.',
  OUTPUT_COLLISION: 'Two inputs would produce the same output name.',

  // Failures: damaged input or a check that did not pass.
  MALFORMED: 'The file is damaged or is not a valid image.',
  BAD_CHECKSUM: 'The file is damaged: a checksum does not match.',
  TRAILING_DATA: 'The file has extra data after the end of the image.',
  METADATA_MALFORMED: "The file's metadata is damaged or could not be read safely.",
  READ_FAILED: 'The file could not be read.',
  SOURCE_CHANGED: 'The file changed while it was being processed.',
  DECODE_FAILED: 'The image could not be decoded for verification.',
  VERIFY_FAILED: 'The cleaned copy did not pass verification, so it was discarded.',
  WRITE_FAILED: 'The output file could not be written.',
  PUBLISH_UNSUPPORTED: "The output folder's file system can't safely publish files without overwriting.",
  CANCELLED: 'Cancelled before the copy was published.',
  INTERNAL_ERROR: 'An unexpected error occurred. Nothing was published.',
} as const

export type ReasonCode = keyof typeof REASONS

/** Thrown by parsers and checks to stop work on one file with a stable code. */
export class Reject extends Error {
  constructor(
    readonly kind: 'skip' | 'fail',
    readonly code: ReasonCode,
  ) {
    super(code)
    this.name = 'Reject'
  }
}

export const skip = (code: ReasonCode): Reject => new Reject('skip', code)
export const fail = (code: ReasonCode): Reject => new Reject('fail', code)
