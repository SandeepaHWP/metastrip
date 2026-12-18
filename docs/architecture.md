# Architecture

metastrip has one engine written in TypeScript for Node.js. The command-line tool and the planned desktop app both call it.

## Pipeline

```
input file
  → inspect   read the structure and list every block
  → policy    allow, skip or fail
  → plan      byte ranges to copy, omit or patch
  → stage     write a private temporary file in the output folder
  → verify    re-read the copy and check it independently
  → publish   give it its final name without replacing anything
```

Every input gets exactly one result: **verified**, **already clean**, **skipped** or **failed**. One bad file never stops the rest of a batch.

## Key rules

- **Copy, don't re-encode.** A plan is a list of byte ranges. Image data is always copied unchanged. The only edits allowed are small header fixes, such as a WebP size field or a PNG checksum.
- **Verify independently.** The verifier walks the output with its own code, not the planner's decisions. It checks the structure, confirms no metadata blocks remain, compares the protected image bytes and decodes both files to compare pixels.
- **Skip when appearance depends on metadata.** If a file needs a rotation tag or other removable data to display correctly, it is skipped with a reason.
- **Protect files.** Originals are opened read-only and never changed. Outputs are written to a temporary file first and published only after every check passes. Existing files are never overwritten.
- **Stay offline.** The engine contains no network code.

## Shared types

```ts
type Span = { start: number; end: number }  // half-open byte range
type Action =
  | { op: 'copy' | 'omit'; span: Span }
  | { op: 'patch'; span: Span; bytes: Uint8Array }
type Decision =
  | { kind: 'allow'; actions: Action[] }
  | { kind: 'skip' | 'fail'; code: string }
```

See `src/core/types.ts` for the current definitions.

## Default limits

| Resource | Limit |
|---|---|
| Input file | 128 MiB, 40 megapixels |
| Metadata inspected | 16 MiB (32 MiB after decompression) |
| Records and nesting | 10,000 records, depth 32 |
| Time | 30 seconds per step |
| Parallel jobs | 2 |
