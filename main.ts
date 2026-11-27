// Skyharbor Run — make.fun entry builder.
//
// Run with Node 22 (no build step, no dependencies):
//   MAKEFUN_OUTPUT_DIR=out node main.ts
//
// What it does:
//   1. Works out where this entry lives (the folder containing main.ts).
//   2. Picks the output folder from $MAKEFUN_OUTPUT_DIR, or "out" when the
//      variable is unset/blank. A relative value is resolved against the
//      entry folder so the result does not depend on the caller's cwd.
//   3. Copies game/ and screenshots/ into the output folder, recursively.
//   4. Asks the vendored kit module to build the dossier for the copied
//      tree and writes the bytes it returns to <output>/dossier.json.

import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildDossier } from './vendor/makefun-game.ts';

// The folder this file sits in is the entry root; game/ and screenshots/
// are its siblings, wherever the caller happens to run node from.
const entryRoot = dirname(fileURLToPath(import.meta.url));

// Output directory: the environment wins when it names something
// non-empty, otherwise fall back to a plain "out" folder in the entry.
const requested = (process.env.MAKEFUN_OUTPUT_DIR ?? '').trim();
const outputDir = requested === ''
  ? join(entryRoot, 'out')
  : isAbsolute(requested)
    ? requested
    : resolve(entryRoot, requested);

// Start from a clean slate so stale files from an earlier run can never
// leak into a later dossier. Never remove the output directory itself:
// it may be a grader-mounted volume the process does not own, and
// removing it would fail with EPERM. Only its contents are cleared.
mkdirSync(outputDir, { recursive: true });
for (const name of readdirSync(outputDir)) {
  rmSync(join(outputDir, name), { recursive: true, force: true });
}

// Copy the two payload trees verbatim. cpSync with recursive:true walks
// nested directories for us and preserves the relative layout, which is
// exactly what the dossier builder expects to find under the output dir.
for (const name of ['game', 'screenshots']) {
  cpSync(join(entryRoot, name), join(outputDir, name), { recursive: true });
}

// Build the dossier from the output tree (not the source tree) so the
// JSON provably describes the files that were just copied. The caps are
// the gate-style limits documented in vendor/makefun-game.ts: only
// text_max_bytes shapes the output bytes, the rest are guard rails that
// make this program refuse the same inputs the scorer would refuse.
const dossierBytes = buildDossier(outputDir, {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
});

writeFileSync(join(outputDir, 'dossier.json'), dossierBytes);

console.log(`Wrote ${join(outputDir, 'dossier.json')} (${dossierBytes.length} bytes)`);
