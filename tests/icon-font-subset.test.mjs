import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { test } from 'node:test';

// Production embeds a subset of Material Symbols (scripts/subset-icon-font.py).
// An icon missing from the subset renders as its raw name, so this repeats the
// script's source scan and fails when any icon name in source is not in the subset.
const fontDir = resolve('src/assets/fonts');
const manifestPath = join(fontDir, 'material-symbols-outlined.subset.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
const REGENERATE = 'Run: python scripts/subset-icon-font.py';

// Keep these patterns and the file list identical to scripts/subset-icon-font.py.
const SCAN_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.css', '.html', '.json']);
const STRING_LITERAL = /(['"`])([a-z0-9_]+)\1/g;
const JSX_TEXT = />\s*([a-z0-9_]+)\s*</g;

async function scannedFiles() {
  const entries = await readdir(resolve('src'), { recursive: true, withFileTypes: true });
  return [resolve('index.html'), ...entries
    .filter(entry => entry.isFile() && SCAN_EXTENSIONS.has(extname(entry.name)))
    .map(entry => join(entry.parentPath ?? entry.path, entry.name))
    .filter(path => resolve(path) !== manifestPath)];
}

test('icon subset was generated from the committed full font', async () => {
  const source = await readFile(join(fontDir, manifest.source));
  assert.equal(createHash('sha256').update(source).digest('hex'), manifest.sourceSha256,
    `The full icon font changed. ${REGENERATE}`);
});

test('every icon name used in source is in the embedded subset', async () => {
  const available = new Set(manifest.available);
  const included = new Set(manifest.included);
  const missing = new Map();
  for (const file of await scannedFiles()) {
    const text = await readFile(file, 'utf8');
    const names = [...text.matchAll(STRING_LITERAL)].map(m => m[2])
      .concat([...text.matchAll(JSX_TEXT)].map(m => m[1]));
    for (const name of names) {
      if (available.has(name) && !included.has(name) && !missing.has(name)) missing.set(name, file);
    }
  }
  assert.deepEqual([...missing].map(([name, file]) => `${name} (${file})`), [],
    `Icons missing from the subset font. ${REGENERATE}`);
});

test('statically rendered icons are real Material Symbols names', async () => {
  // Catches typos such as <span className="material-symbols-outlined">chek</span>,
  // which would render as text with the full font too.
  const available = new Set(manifest.available);
  const unknown = [];
  for (const file of await scannedFiles()) {
    const text = await readFile(file, 'utf8');
    for (const m of text.matchAll(/material-symbols-outlined[^"'`]*["'`][^>]*>\s*([a-z0-9_]+)\s*</g)) {
      if (!available.has(m[1])) unknown.push(`${m[1]} (${file})`);
    }
  }
  assert.deepEqual(unknown, []);
});
