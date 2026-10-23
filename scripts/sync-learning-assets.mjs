// «التعلّم» math assets (L-W1; docs/PHASE9-LMS-PLAN.md §7.4–§7.6; CONTRACTS «Phase 9 — step 0 / S», S1 / S2): copies
// KaTeX 0.19.0's stylesheet and its woff2 fonts from node_modules into apps/web/public/media/katex/ (gitignored), so the
// build serves them as /media/katex/katex.min.css and /media/katex/fonts/*.woff2 (font-src 'self'; LRN_MATH_ASSETS).
// MathLive 0.111.0's fonts are the same files byte for byte, so MathfieldElement.fontsDirectory points at the same
// folder (one copy, one cache) — checked here: a MathLive whose fonts differ from KaTeX's fails the sync. The .ttf /
// .woff fallbacks are not copied (every supported browser takes woff2). Runs before every web build / serve, next to
// sync-taiga-icons.mjs (Angular assets must live inside the workspace; npm workspaces hoist the packages to the root).
// Phase 9b (player-embeds, W4): also hls.js's worker (node_modules/hls.js/dist/hls.worker.js, the version the player's
// lazy chunk bundles) → apps/web/public/media/hls/hls.worker.js (gitignored): the player's `workerPath` — a file under
// worker-src 'self', never a blob: worker (CONTRACTS «Phase 9b — step 0 / S», S3).
//   node scripts/sync-learning-assets.mjs [--check]     --check: verify only (exit 1 when missing or stale)
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const katexDist = resolve(root, 'node_modules/katex/dist');
const mathliveFonts = resolve(root, 'node_modules/mathlive/fonts');
const dest = resolve(root, 'apps/web/public/media/katex');
const hlsWorker = resolve(root, 'node_modules/hls.js/dist/hls.worker.js');
const hlsDest = resolve(root, 'apps/web/public/media/hls');
const checkOnly = process.argv.includes('--check');

for (const p of [katexDist, mathliveFonts, hlsWorker]) if (!existsSync(p)) throw new Error(`missing ${p} — run npm ci`);

const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const woff2 = (dir) => readdirSync(dir).filter((f) => f.endsWith('.woff2')).sort();

// MathLive must reuse KaTeX's fonts (fontsDirectory = /media/katex/fonts)
const katexFonts = woff2(join(katexDist, 'fonts'));
const mismatch = woff2(mathliveFonts).filter((f) => !katexFonts.includes(f) || sha(join(mathliveFonts, f)) !== sha(join(katexDist, 'fonts', f)));
if (mismatch.length) throw new Error(`MathLive's fonts differ from KaTeX's (${mismatch.join(', ')}): fontsDirectory cannot share /media/katex/fonts`);

/** Is the copy there and identical? */
function upToDate() {
  if (!existsSync(join(dest, 'katex.min.css')) || sha(join(dest, 'katex.min.css')) !== sha(join(katexDist, 'katex.min.css'))) return false;
  if (!existsSync(join(dest, 'fonts'))) return false;
  const have = woff2(join(dest, 'fonts'));
  return have.length === katexFonts.length && katexFonts.every((f) => have.includes(f) && sha(join(dest, 'fonts', f)) === sha(join(katexDist, 'fonts', f)));
}

/** hls.js's worker, byte for byte the installed version's. */
const hlsUpToDate = () => existsSync(join(hlsDest, 'hls.worker.js')) && sha(join(hlsDest, 'hls.worker.js')) === sha(hlsWorker);

if (checkOnly) {
  if (!upToDate() || !hlsUpToDate()) {
    console.error('learning assets missing or stale: node scripts/sync-learning-assets.mjs');
    process.exit(1);
  }
  console.log('learning assets up to date');
} else if (upToDate() && hlsUpToDate()) {
  console.log('learning assets up to date');
} else {
  if (!hlsUpToDate()) {
    rmSync(hlsDest, { recursive: true, force: true });
    mkdirSync(hlsDest, { recursive: true });
    cpSync(hlsWorker, join(hlsDest, 'hls.worker.js'));
    console.log('learning assets: hls.worker.js synced');
  }
}
if (!checkOnly && !upToDate()) {
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(join(dest, 'fonts'), { recursive: true });
  cpSync(join(katexDist, 'katex.min.css'), join(dest, 'katex.min.css'));
  for (const f of katexFonts) cpSync(join(katexDist, 'fonts', f), join(dest, 'fonts', f));
  console.log(`learning assets synced (katex.min.css + ${katexFonts.length} woff2 fonts)`);
}
