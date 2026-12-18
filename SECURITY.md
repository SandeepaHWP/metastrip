# Security policy

metastrip is in early development and has no supported release yet.

## Reporting a vulnerability

Please report security problems **privately** through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue.

Examples of security problems:

- metadata that survives cleaning while the tool reports success
- a copy whose image data differs from the original
- the original file being modified
- an output written outside the chosen folder, or an existing file overwritten
- a crafted file that crashes the tool, hangs it or uses unbounded memory
- any network access

## What to include

- metastrip version or commit, operating system and Node.js version
- the command you ran and the result you saw
- a **synthetic** file or a script that creates one

Do not send personal photos. If a problem only shows up with a real photo, describe its structure (format, which metadata blocks it has) instead of sharing the file.
