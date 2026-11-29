# Build assets

These files are used by `src/build.py` to produce the standalone `index.html`.

## KaTeX

- Version: 0.16.11
- Source: https://www.npmjs.com/package/katex
- License: MIT (see `katex/package/LICENSE`)

Only the distribution runtime, CSS, woff2 fonts and package metadata are kept here.
The build script inlines them into the final HTML.

## Computer Modern

- Source: https://www.npmjs.com/package/computer-modern (0.1.2-subsetting2)
- License: SIL Open Font License 1.1 (see `computer-modern/OFL.txt`)

The following faces are included:

- CMU Serif Regular / Italic / Bold / Bold Italic
- CMU Typewriter Regular (ASCII subset)
