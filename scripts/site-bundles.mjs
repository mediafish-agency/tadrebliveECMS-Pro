#!/usr/bin/env node
/**
 * The site bundles under their content's address (Phase 7 P7-Q; docs/OPS.md §3): site.js and
 * site-tags.js carry an SRI on the marketing pages, so the URL ecms-site links must ALWAYS answer the bytes its
 * integrity names. `/site.js?v=<sha8>` cannot promise that: Caddy serves whatever `current/web/site.js` holds, whatever
 * the `v`, and between scripts/deploy.sh's switch and ecms-site's restart the old process still links the old hash —
 * the browser then blocks site.js (and keeps the wrong bytes a year under that immutable URL). So the web build also
 * holds `site-<sha8>.js` / `site-tags-<sha8>.js` (the first 8 hex of the sha256 of the bytes), ecms-site links those
 * when they are there (apps/api/src/site/assets.ts), and deploy.sh copies the live release's two into the next release
 * before the switch: an address never names other bytes, and an old page's bundle stays reachable.
 *
 * Usage: node scripts/site-bundles.mjs <web dir>     (apps/web's postbuild; scripts/release.sh on .deploy/web)
 * Idempotent: an existing copy with the same name holds the same bytes by construction.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** The bundles that get an address (the ones an SRI pins). */
export const ADDRESSED_BUNDLES = /** @type {const} */ (['site.js', 'site-tags.js']);

/** `site.js` + its bytes → `site-<sha8>.js` */
export function addressedName(file, bytes) {
  const sha8 = createHash('sha256').update(bytes).digest('hex').slice(0, 8);
  return file.replace(/\.js$/, `-${sha8}.js`);
}

const dir = process.argv[2];
if (dir) {
  const web = resolve(dir);
  for (const file of ADDRESSED_BUNDLES) {
    const src = resolve(web, file);
    if (!existsSync(src)) continue; // site-tags.js only once its source exists (release.sh checks the build)
    const name = addressedName(file, readFileSync(src));
    copyFileSync(src, resolve(web, name));
    console.log(`site bundle: ${file} → ${name}`);
  }
}
