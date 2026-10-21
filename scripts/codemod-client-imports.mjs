#!/usr/bin/env node
// P8-C (docs/PHASE8-APPS-PLAN.md §3; docs/CONTRACTS.md «Phase 8»): moves the web's Taiga-free services and state into
// packages/client (`@ecms/client`, a source package both apps compile through tsconfig `paths`) and rewrites every
// import of them. A pure move: `git mv` (history kept), then only module specifiers change —
//   - a web file importing a moved module → `@ecms/client/<area>/<file>`;
//   - a moved file importing another moved file → the new relative path inside packages/client/src;
//   - a moved file importing anything else of the web → refused (the package never imports the web).
// A spec moves with its module when everything it imports relatively moves too; otherwise it stays in the web and only
// its import lines change. FIXUPS are the few path strings that are not import specifiers (a spec reading a file).
//
//   node scripts/codemod-client-imports.mjs           apply (refuses when a destination already exists)
//   node scripts/codemod-client-imports.mjs --dry     print what would move and change, write nothing
//
// Kept in the repo: a later move of another Taiga-free module adds a MOVES row and runs it again.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(ROOT, 'apps/web/src/app');
const CLIENT = join(ROOT, 'packages/client/src');
const PKG = '@ecms/client';
const DRY = process.argv.includes('--dry');

/** [from apps/web/src/app, to packages/client/src] — module paths without `.ts` (plan §3's table + what they import). */
const MOVES = [
  // scan / POS
  ['features/pos/scan-router', 'pos/scan-router'],
  ['features/pos/beep', 'pos/beep'],
  ['features/pos/wake-lock', 'pos/wake-lock'],
  ['features/pos/kiosk.state', 'pos/kiosk.state'],
  ['features/pos/pos-api', 'pos/pos-api'],
  ['features/pos/pos.state', 'pos/pos.state'],
  ['features/pos/terminal-settings', 'pos/terminal-settings'], // pos.state's defaults
  ['features/pos/unconfirmed-payment', 'pos/unconfirmed-payment'], // pos.state's store
  ['features/payments/collect-submission', 'payments/collect-submission'],
  ['features/payments/fifo', 'payments/fifo'],
  ['features/payments/payment-mismatch', 'payments/payment-mismatch'],
  // attendance
  ['features/attendance/attendance-api', 'attendance/attendance-api'],
  ['features/attendance/attendance-sheet.state', 'attendance/attendance-sheet.state'],
  ['features/attendance/session-phase', 'attendance/session-phase'],
  // portal
  ['features/portal/portal-api', 'portal/portal-api'],
  ['features/portal/portal-errors', 'portal/portal-errors'],
  ['features/portal/portal-data', 'portal/portal-data'],
  ['features/portal/portal-config', 'portal/portal-config'],
  ['features/portal/portal-link', 'portal/portal-link'],
  ['core/http/portal-link-early', 'portal/portal-link-early'], // portal-link's re-exports (the web's startup imports it too)
  ['features/portal/ui/portal-format', 'portal/portal-format'],
  ['features/portal/home/portal-home.store', 'portal/portal-home.store'],
  // chat
  ['features/chat/chat-api', 'chat/chat-api'],
  ['features/chat/chat.model', 'chat/chat.model'],
  // notifications
  ['core/notifications/sse', 'notifications/sse'],
  ['core/notifications/notification-text', 'notifications/notification-text'],
  ['core/notifications/nav-badges', 'notifications/nav-badges'],
  // i18n and format
  ['core/i18n/i18n.service', 'i18n/i18n.service'],
  ['core/i18n/ltr-number', 'i18n/ltr-number'],
  ['core/i18n/transloco-loader', 'i18n/transloco-loader'],
  ['shared/forms/time12', 'format/time12'],
  ['core/api/access-402', 'http/access-402'],
];

/**
 * The port injection lines (plan §3: the only code change of the move) — a moved file that used a web singleton injects
 * its port instead (packages/client/src/portal/portal-session.port.ts; written before the move). [from apps/web/src/app,
 * text, replacement]; applied before the specifiers are rewritten (the port's path is already the package's).
 */
const PORTS = [
  ['features/portal/portal-api.ts', "import { PortalSession, X_ECMS, endReason } from './portal-session';", "import { PortalSessionPort, X_ECMS, endReason } from './portal-session.port';"],
  ['features/portal/portal-api.ts', 'private session = inject(PortalSession);', 'private session = inject(PortalSessionPort);'],
  ['features/portal/portal-data.ts', "import { PortalSession } from './portal-session';", "import { PortalSessionPort } from './portal-session.port';"],
  ['features/portal/portal-data.ts', 'private session = inject(PortalSession);', 'private session = inject(PortalSessionPort);'],
];

/** Path strings that are not module specifiers, per moved spec (relative to the repo): [spec, from, to]. */
const FIXUPS = [
  // the real core translations, read from the spec's own folder
  ['packages/client/src/notifications/notification-text.spec.ts', "resolve(__dirname, '../../../../public/i18n')", "resolve(__dirname, '../../../../apps/web/public/i18n')"],
  // the early module's source, read by the web's startup spec
  ['apps/web/src/app/portal-preload.spec.ts', "new URL('./core/http/portal-link-early.ts', import.meta.url)", "new URL('../../../../packages/client/src/portal/portal-link-early.ts', import.meta.url)"],
];

const posix = (p) => p.split(sep).join('/');
const tsFiles = (dir) => (existsSync(dir) ? readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? tsFiles(p) : p.endsWith('.ts') ? [p] : [];
}) : []);

/** static imports / re-exports, side-effect imports, dynamic imports and vi.mock() — the quote kept */
const SPEC_RE = /((?:\bfrom\s+|\bimport\s+|\bimport\s*\(\s*|\bvi\.(?:mock|doMock|importActual)\s*\(\s*))(['"])([^'"\n]+)\2/g;

/** The module a relative specifier names (a `.ts` file or a folder's index.ts), or null (a JSON, a style, a package). */
function resolveTs(fromFile, spec) {
  if (!spec.startsWith('.')) return null;
  const base = resolve(dirname(fromFile), spec);
  for (const c of [`${base}.ts`, join(base, 'index.ts'), base]) if (c.endsWith('.ts') && existsSync(c)) return c;
  return null;
}

// old absolute path → new absolute path, for the modules and the specs that move with them
const moved = new Map();
for (const [from, to] of MOVES) {
  const src = join(WEB, `${from}.ts`);
  const dest = join(CLIENT, `${to}.ts`);
  if (existsSync(dest)) throw new Error(`already applied: ${posix(relative(ROOT, dest))} exists`);
  if (!existsSync(src)) throw new Error(`missing ${posix(relative(ROOT, src))}`);
  moved.set(src, dest);
}
const specs = [];
for (const [src, dest] of [...moved]) {
  const spec = src.replace(/\.ts$/, '.spec.ts');
  if (!existsSync(spec)) continue;
  const relImports = [...readFileSync(spec, 'utf8').matchAll(SPEC_RE)].map((m) => resolveTs(spec, m[3])).filter(Boolean);
  if (relImports.every((t) => moved.has(t))) specs.push([spec, dest.replace(/\.ts$/, '.spec.ts')]);
  else console.log(`stays in the web (it imports web code too): ${posix(relative(ROOT, spec))}`);
}
for (const [s, d] of specs) moved.set(s, d);

const inClient = (p) => p.startsWith(CLIENT + sep);
const noExt = (p) => p.replace(/\.ts$/, '').replace(/\/index$/, '');

/** Rewrites one file's specifiers as they read from its new place. */
function rewrite(oldPath, text) {
  const newPath = moved.get(oldPath) ?? oldPath;
  const errors = [];
  const out = text.replace(SPEC_RE, (all, lead, q, spec) => {
    const target = resolveTs(oldPath, spec);
    if (!target) return all;
    const dest = moved.get(target) ?? target;
    if (inClient(newPath) && !inClient(dest)) {
      errors.push(`${posix(relative(ROOT, oldPath))}: '${spec}' stays in the web`);
      return all;
    }
    let next;
    if (inClient(dest) && !inClient(newPath)) next = `${PKG}/${noExt(posix(relative(CLIENT, dest)))}`;
    else if (dest === target && newPath === oldPath) return all; // web → web: untouched
    else {
      next = noExt(posix(relative(dirname(newPath), dest)));
      if (!next.startsWith('.')) next = `./${next}`;
    }
    return next === spec ? all : `${lead}${q}${next}${q}`;
  });
  return { newPath, out, errors };
}

const files = [...tsFiles(join(ROOT, 'apps/web/src')), ...tsFiles(CLIENT)];
const writes = [];
const errors = [];
for (const f of files) {
  let text = readFileSync(f, 'utf8');
  const original = text;
  for (const [file, from, to] of PORTS) {
    if (join(WEB, file) !== f) continue;
    if (!text.includes(from)) throw new Error(`port line not found in ${file}: ${from}`);
    text = text.replace(from, to);
  }
  const r = rewrite(f, text);
  errors.push(...r.errors);
  if (r.out !== original || r.newPath !== f) writes.push([f, r.newPath, r.out]);
}
if (errors.length) {
  console.error(`refused — a moved file imports web code:\n  ${errors.join('\n  ')}`);
  process.exit(1);
}

const git = (...args) => execFileSync('git', ['-c', 'safe.directory=*', '-C', ROOT, ...args], { stdio: 'inherit' });
for (const [from, to] of moved) {
  console.log(`move ${posix(relative(ROOT, from))} → ${posix(relative(ROOT, to))}`);
  if (!DRY) {
    mkdirSync(dirname(to), { recursive: true });
    git('mv', relative(ROOT, from), relative(ROOT, to));
  }
}
let changed = 0;
for (const [, to, out] of writes) {
  const before = DRY ? null : readFileSync(to, 'utf8');
  if (DRY || before !== out) {
    changed++;
    if (!DRY) writeFileSync(to, out);
  }
}
let fixed = 0;
for (const [file, from, to] of FIXUPS) {
  const p = join(ROOT, file);
  if (DRY) continue;
  const text = readFileSync(p, 'utf8');
  if (!text.includes(from)) throw new Error(`fixup not found in ${file}: ${from}`);
  writeFileSync(p, text.replace(from, to));
  fixed++;
}
console.log(`${moved.size} files moved, ${changed} files rewritten, ${fixed} path fixups${DRY ? ' (dry run: nothing written)' : ''}`);
