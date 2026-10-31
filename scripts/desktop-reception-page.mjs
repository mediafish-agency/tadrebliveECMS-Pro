#!/usr/bin/env node
// Copies a build of the offline reception page into the shell's frontend, apps/desktop/ui/reception (generated, not committed), where
// Tauri embeds it. Only the spike does this for now, so a normal desktop build has no such page (docs/DESKTOP-OFFLINE-PLAN.md §8).
//   node scripts/desktop-reception-page.mjs apps/web/dist/offline-selftest
import { cpSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const from = process.argv[2] ? resolve(process.argv[2]) : null;
if (!from || !existsSync(join(from, 'index.html'))) {
  console.error('usage: desktop-reception-page.mjs <a build of the offline page, with its index.html>');
  process.exit(2);
}
const to = join(root, 'apps/desktop/ui/reception');
rmSync(to, { recursive: true, force: true });
cpSync(from, to, { recursive: true });
console.log(`reception page: ${from} -> ${to}`);
