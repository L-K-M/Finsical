#!/usr/bin/env node
// Regenerate web/assets/osmium-charcoal-12.ttf.
//
// The web pages get the Osmium Charcoal 12 bitmap font at runtime:
// installOsmium() (node_modules/osmium-ui/src/install.ts) turns the
// strike data into a binary pixel font and registers it with the
// FontFaceSet. crashed.html must render without the bundle, so it
// @font-face's this file instead. The font below is the same strike,
// built by the same buildPixelFont(), so the two render identically.
//
// Usage: node scripts/make-crash-font.mjs   (needs the npm install in
// place, like the build itself). Re-run after bumping the osmium-ui pin
// in package.json.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const osmiumSrc = join(root, "node_modules/osmium-ui/src");
const out = join(root, "web/assets/osmium-charcoal-12.ttf");

// Bundle a throwaway entry that imports the strike data and the font
// writer (both pure functions over bytes), then run it with the output
// path as argv[2].
const entry = `
import { writeFileSync } from "node:fs";
import { CHARCOAL_12 } from ${JSON.stringify(join(osmiumSrc, "fonts/charcoal12.js"))};
import { strikeGlyphs } from ${JSON.stringify(join(osmiumSrc, "bitmapfont.js"))};
import { buildPixelFont } from ${JSON.stringify(join(osmiumSrc, "ttf.js"))};
writeFileSync(process.argv[2], buildPixelFont({
  family: CHARCOAL_12.family, bold: false, sizePx: CHARCOAL_12.sizePx,
  ascent: CHARCOAL_12.ascent, descent: CHARCOAL_12.descent,
  glyphs: strikeGlyphs(CHARCOAL_12),
}));
`;
const dir = mkdtempSync(join(tmpdir(), "make-crash-font-"));
try {
  const gen = join(dir, "gen.cjs");
  writeFileSync(gen, buildSync({
    stdin: { contents: entry, resolveDir: root, loader: "ts" },
    bundle: true, platform: "node", format: "cjs", write: false,
  }).outputFiles[0].text);
  process.argv[2] = out;
  await import(pathToFileURL(gen).href);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log("wrote", out);
