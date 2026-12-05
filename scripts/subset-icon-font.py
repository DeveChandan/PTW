"""Build the Material Symbols subset that production embeds in CSS.

Run from the project root after adding or renaming icons:

    python -m pip install fonttools brotli
    python scripts/subset-icon-font.py

The full variable font (src/assets/fonts/material-symbols-outlined.woff2) is the
source. This script:

1. pins every variation axis to the style the app renders (FILL 0, wght 400,
   GRAD 0, opsz 24 -- the font defaults, see .material-symbols-outlined in
   src/index.css), which drops the variation tables;
2. keeps only the icons whose names appear in source as a whole string literal
   ('name', "name", `name`) or as JSX text (>name<). This deliberately over-
   includes common words so icons chosen at runtime from literal tables
   (tab icons, permit type icons, toast icons) are never lost.

It writes the subset font and a manifest. tests/icon-font-subset.test.mjs repeats
the same scan with the manifest's name list and fails when the subset is stale.
"""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = Path(__file__).resolve().parent.parent
FONT_DIR = ROOT / 'src' / 'assets' / 'fonts'
SOURCE = FONT_DIR / 'material-symbols-outlined.woff2'
OUTPUT = FONT_DIR / 'material-symbols-outlined.subset.woff2'
MANIFEST = FONT_DIR / 'material-symbols-outlined.subset.json'

# Keep these two patterns and the file list identical to tests/icon-font-subset.test.mjs.
SCAN_EXTENSIONS = {'.ts', '.tsx', '.js', '.jsx', '.mjs', '.css', '.html', '.json'}
STRING_LITERAL = re.compile(r"""(['"`])([a-z0-9_]+)\1""")
JSX_TEXT = re.compile(r'>\s*([a-z0-9_]+)\s*<')
# Characters the ligatures are spelled with; they stay mapped so any kept icon name still shapes.
SPELLING_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789_ '


def scanned_files() -> list[Path]:
    files = [ROOT / 'index.html']
    files += [p for p in (ROOT / 'src').rglob('*') if p.is_file() and p.suffix in SCAN_EXTENSIONS
              and p != MANIFEST]
    return sorted(files)


def source_tokens() -> set[str]:
    tokens: set[str] = set()
    for path in scanned_files():
        text = path.read_text(encoding='utf-8', errors='ignore')
        tokens.update(m.group(2) for m in STRING_LITERAL.finditer(text))
        tokens.update(m.group(1) for m in JSX_TEXT.finditer(text))
    return tokens


def ligature_names(font: TTFont) -> dict[str, str]:
    """Map each icon name (the text that triggers the ligature) to its glyph."""
    reverse_cmap = {glyph: chr(code) for code, glyph in font.getBestCmap().items()}
    names: dict[str, str] = {}
    for lookup in font['GSUB'].table.LookupList.Lookup:
        for sub in lookup.SubTable:
            table = sub.ExtSubTable if lookup.LookupType == 7 else sub
            for first, ligatures in getattr(table, 'ligatures', {}).items():
                for lig in ligatures:
                    components = [first] + list(lig.Component)
                    if all(c in reverse_cmap for c in components):
                        names[''.join(reverse_cmap[c] for c in components)] = lig.LigGlyph
    return names


def main() -> None:
    source_bytes = SOURCE.read_bytes()
    font = TTFont(SOURCE)
    available = ligature_names(font)
    used = sorted(source_tokens() & available.keys())

    axes = {axis.axisTag: axis.defaultValue for axis in font['fvar'].axes}
    assert axes == {'FILL': 0, 'GRAD': 0, 'opsz': 24, 'wght': 400}, axes
    static = instancer.instantiateVariableFont(font, axes)

    cmap = static.getBestCmap()
    glyphs = {'.notdef'} | {cmap[ord(ch)] for ch in SPELLING_CHARS if ord(ch) in cmap}
    glyphs |= {available[name] for name in used}

    options = subset.Options()
    options.flavor = 'woff2'
    options.layout_features = ['rlig', 'liga', 'rclt']
    # Without closure the letters would pull in every ligature they spell (all 4,000+ icons).
    options.layout_closure = False
    options.notdef_outline = True
    options.name_IDs = ['*']
    options.name_languages = ['*']
    subsetter = subset.Subsetter(options)
    subsetter.populate(glyphs=sorted(glyphs))
    subsetter.subset(static)
    static.flavor = 'woff2'
    static.save(OUTPUT)

    MANIFEST.write_text(json.dumps({
        'source': SOURCE.name,
        'sourceSha256': hashlib.sha256(source_bytes).hexdigest(),
        'generator': 'scripts/subset-icon-font.py',
        'included': used,
        'available': sorted(available),
    }, indent=0) + '\n', encoding='utf-8')

    print(f'{len(used)} of {len(available)} icons kept; '
          f'{len(source_bytes):,} -> {OUTPUT.stat().st_size:,} bytes ({OUTPUT.name})')


if __name__ == '__main__':
    main()
