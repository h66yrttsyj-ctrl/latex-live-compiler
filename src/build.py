#!/usr/bin/env python3
"""Build the standalone index.html.

Inlines KaTeX and Computer Modern fonts so the resulting HTML works offline.
"""
from __future__ import annotations

import base64
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent
WORKSPACE = ROOT.parent
DIST = WORKSPACE / "build" / "katex" / "package" / "dist"
CM_FONTS = WORKSPACE / "build" / "computer-modern"
OUT = WORKSPACE / "index.html"


def data_uri(path: pathlib.Path) -> str:
    raw = path.read_bytes()
    return "data:font/woff2;base64," + base64.b64encode(raw).decode("ascii")


def inline_cm_fonts() -> str:
    """Inline Computer Modern Unicode faces used by the typeset document."""
    faces = [
        ("CMU Serif", 400, "normal", "cmu-serif-500-roman.woff2"),
        ("CMU Serif", 400, "italic", "cmu-serif-500-italic.woff2"),
        ("CMU Serif", 700, "normal", "cmu-serif-700-roman.woff2"),
        ("CMU Serif", 700, "italic", "cmu-serif-700-italic.woff2"),
        ("CMU Typewriter", 400, "normal", "cmu-typewriter-text-500-roman-subset.woff2"),
    ]
    rules = []
    for family, weight, style, filename in faces:
        font = CM_FONTS / filename
        if not font.exists():
            raise FileNotFoundError(font)
        rules.append(
            "@font-face{"
            f'font-family:"{family}";'
            f"font-style:{style};font-weight:{weight};font-display:block;"
            f"src:url({data_uri(font)}) format(\"woff2\");"
            "}"
        )
    note = "/* Computer Modern Unicode — SIL Open Font License 1.1 */"
    return f'<style id="cm-fonts">\n{note}\n' + "\n".join(rules) + "\n</style>"


def inline_katex_css() -> str:
    css = (DIST / "katex.min.css").read_text(encoding="utf-8")
    fonts_dir = DIST / "fonts"

    def repl(match: re.Match[str]) -> str:
        rel = match.group(1)
        font = fonts_dir / pathlib.Path(rel).name
        if not font.exists():
            raise FileNotFoundError(font)
        return 'src:url(' + data_uri(font) + ') format("woff2")'

    css, count = re.subn(
        r'src:url\((fonts/[^)]+\.woff2)\)\s*format\("woff2"\),\s*'
        r'url\([^)]+\)\s*format\("woff"\),\s*'
        r'url\([^)]+\)\s*format\("truetype"\)',
        repl,
        css,
    )
    if count == 0:
        raise RuntimeError("No KaTeX @font-face blocks were rewritten")
    # Drop the remaining woff/ttf fallbacks (all references should be gone).
    css = re.sub(
        r',\s*url\([^)]+\.(?:woff|ttf)\)\s*format\("(?:woff|truetype)"\)',
        "",
        css,
    )
    css = "/* KaTeX v0.16.11 — MIT License — https://katex.org */\n" + css
    return f'<style id="katex-css">\n{css}\n</style>'


def inline_katex_js() -> str:
    js = (DIST / "katex.min.js").read_text(encoding="utf-8")
    if "</script" in js.lower():
        raise RuntimeError("KaTeX JS unexpectedly contains a closing script tag")
    return f'<script id="katex-js">/* KaTeX v0.16.11 — MIT License */\n{js}\n</script>'


def main() -> int:
    shell = (ROOT / "shell.html").read_text(encoding="utf-8")
    app = (ROOT / "app.js").read_text(encoding="utf-8")
    templates = (ROOT / "templates.html").read_text(encoding="utf-8")

    if "</script" in app.lower():
        raise RuntimeError("app.js contains a closing script tag")

    html = shell.replace("<!-- CM_FONTS -->", inline_cm_fonts())
    html = html.replace("<!-- KATEX_CSS -->", inline_katex_css())
    html = html.replace("<!-- TEMPLATES -->", templates)
    html = html.replace("<!-- KATEX_JS -->", inline_katex_js())
    html = html.replace("<!-- APP_JS -->", "<script id=\"texflow-app\">\n" + app + "\n</script>")

    OUT.write_text(html, encoding="utf-8")
    print(f"Wrote {OUT} ({len(html):,} chars, {OUT.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
