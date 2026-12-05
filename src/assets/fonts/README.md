# Material Symbols Outlined

The icon font is bundled locally so icons work without access to Google Fonts from
the SAP network.

Source: Google Fonts, Material Symbols Outlined, version 377:
https://fonts.gstatic.com/s/materialsymbolsoutlined/v377/kJEhBvYX7BgnkSrUwT8OhrdQw4oELdPIeeII9v6oFsI.woff2

License: Apache 2.0, included in public/licenses/LICENSE.material-symbols.txt from
https://github.com/google/material-design-icons/blob/master/LICENSE

## Files

- `material-symbols-outlined.woff2`: the complete variable font (4 MB, about 4,300
  icons). This is the source only. It is not bundled.
- `material-symbols-outlined.subset.woff2`: what the app ships (about 23 KB). It is
  pinned to the one style the app renders (FILL 0, wght 400, GRAD 0, opsz 24) and
  keeps only icons whose names appear in source.
- `material-symbols-outlined.subset.json`: the list of icons in the subset and in the
  full font, and the hash of the full font the subset was built from.

## Adding an icon

Write the icon name as a string literal anywhere in `src` (for example
`icon: 'rocket_launch'`) or as JSX text (`>rocket_launch<`), then regenerate:

    python -m pip install fonttools brotli
    python scripts/subset-icon-font.py

The scan includes every whole-word string literal that matches an icon name, so icons
chosen at runtime from literal tables are covered. Names built at runtime (for example
`` `${kind}_circle` ``) are not. Write those names out in full.

`npm test` (tests/icon-font-subset.test.mjs) fails if source uses an icon name that is
missing from the subset, so a stale subset cannot ship unnoticed.

Production builds embed the subset in CSS via the Vite assetsInlineLimit callback.
There is no separate WOFF2 upload or request. Keep font-src data: allowed if the host
enforces Content Security Policy. BSP tests verify that the embedded bytes exactly match
the subset file.
