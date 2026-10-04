#!/usr/bin/env node
// Material Symbols → Lucide codemod (round 4, user decision: Lucide line icons = Taiga's native `@tui.*` set).
//
//   node scripts/codemod-lucide.mjs            rewrite apps/web/src + packages/shared/src in place
//   node scripts/codemod-lucide.mjs --check    exit 1 if anything would change (CI / after a merge)
//   node scripts/codemod-lucide.mjs --list     print every icon name found per context (no writes)
//   node scripts/codemod-lucide.mjs <dir|file>…  limit the run to these paths
//
// The reviewed name map lives next to this file (codemod-lucide.map.mjs). Every target must exist as
// node_modules/@taiga-ui/icons/src/<name>.svg — checked before anything is written. Unmapped Material names are
// printed and the run fails WITHOUT writing any file. The run is idempotent: map targets are fixed points (a target
// that is also a source maps to itself), so a second run changes nothing — safe to re-run after merging branches.
//
// What it rewrites:
//   1. `@font.<material>`                    → `@tui.<lucide>` anywhere (templates, TS, SCSS, comments, docs)
//   2. `'@font.' + expr`, `` `@font.${…}` ``  → `'@tui.' + expr`, `` `@tui.${…}` `` (bare names built in TS)
//   3. bare names in icon contexts           → bare Lucide names (the registry / menus store names without prefix):
//        icon: 'school' · fooIcon: 'x'        object properties named icon / *Icon (literals in their value)
//        icon="cloud_off"                     static icon / iconStart / iconEnd attributes (ecms-empty-state …)
//        icon = input('tune')                 signal-input defaults named icon
//        STATUS_ICON = { a: 'check_circle' }  object literals assigned to an identifier containing "icon"
//        [icon]="meta.icon || 'inbox'"        string literals inside bound [icon] / [iconStart] / [iconEnd]
//        symbolIcon(x, 'inbox')               string literals inside symbolIcon(…) calls / its declaration
// Afterwards every `@tui.<name>` and every bare name in those contexts must resolve to an existing SVG.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import MAP from './codemod-lucide.map.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ICONS = resolve(ROOT, 'node_modules/@taiga-ui/icons/src');
const DEFAULT_PATHS = ['apps/web/src', 'packages/shared/src'];
const EXTS = new Set(['.ts', '.html', '.scss', '.css', '.md']);

const argv = process.argv.slice(2);
const CHECK = argv.includes('--check');
const LIST = argv.includes('--list');
const paths = argv.filter((a) => !a.startsWith('--'));

// ── 0. the map itself ───────────────────────────────────────────────────────────────────────────────────────────────
if (!existsSync(ICONS)) fail(`missing ${relative(ROOT, ICONS)} — run npm install`);
const lucideExists = (n) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(n) && existsSync(join(ICONS, `${n}.svg`));
const mapErrors = [];
for (const [from, to] of Object.entries(MAP)) {
  if (!/^[a-z0-9_]+$/.test(from)) mapErrors.push(`bad source name "${from}"`);
  if (!lucideExists(to)) mapErrors.push(`${from} → ${to}: node_modules/@taiga-ui/icons/src/${to}.svg does not exist`);
  if (to in MAP && MAP[to] !== to) mapErrors.push(`${from} → ${to}, but ${to} → ${MAP[to]} (targets must be fixed points)`);
}
if (mapErrors.length) fail(`codemod-lucide.map.mjs:\n  ${mapErrors.join('\n  ')}`);

// ── 1. rewrite rules ────────────────────────────────────────────────────────────────────────────────────────────────
const BARE = /^[a-z][a-z0-9_]*$/;
const unmapped = new Map(); // name → Set(file)
const seen = new Map(); // `${ctx} ${name}` → count (for --list)
const unknownTargets = new Map(); // `@tui.x` or bare x that is not an icon → Set(file)

function note(store, key, file) {
  if (!store.has(key)) store.set(key, new Set());
  store.get(key).add(file);
}

/** A Material name from `@font.<name>`: mapped or recorded as unmapped. */
function mapFont(name, file) {
  seen.set(`font ${name}`, (seen.get(`font ${name}`) ?? 0) + 1);
  if (name in MAP) return MAP[name];
  note(unmapped, name, file);
  return null;
}

/** A bare name in an icon context: Material → Lucide; already-Lucide names stay; anything else is unmapped. */
function mapBare(name, file, ctx) {
  seen.set(`${ctx} ${name}`, (seen.get(`${ctx} ${name}`) ?? 0) + 1);
  if (name in MAP) return MAP[name];
  if (lucideExists(name)) return name;
  note(unmapped, name, file);
  return name;
}

/** Rewrite every quoted bare literal inside `text` (an expression or an object body). */
function mapLiterals(text, file, ctx, { afterColon = false } = {}) {
  // a literal compared with ===/!== (c.sort === 'desc') is a value, not an icon name
  const re = afterColon
    ? /(:\s*)(['"])([a-z][a-z0-9_]*)\2/g
    : /(?<![=!]=\s*)()(['"])([a-z][a-z0-9_]*)\2(?!\s*[=!]==?)/g;
  return text.replace(re, (m, pre, q, name) => `${pre}${q}${mapBare(name, file, ctx)}${q}`);
}

/** Index of the brace that closes the one at `open` (flat object literals; strings with braces are not expected). */
function closingBrace(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

function rewrite(src, file) {
  let out = src;
  // 1. @font.<name>
  out = out.replace(/@font\.([a-z0-9_]+)/g, (m, name) => {
    const to = mapFont(name, file);
    return to ? `@tui.${to}` : m;
  });
  // 2. prefix built in code
  out = out.replace(/(['"])@font\.\1/g, '$1@tui.$1').replace(/`@font\.\$\{/g, '`@tui.${');

  // 3a. icon: 'name' / somethingIcon: 'name' / icon: cond === 'x' ? 'name' : 'other' (up to the next , ; or brace)
  out = out.replace(/(\b(?:icon|[a-z][A-Za-z0-9]*Icon)\s*:\s*)([^,;\n{}]+)/g,
    (m, pre, expr) => `${pre}${mapLiterals(expr, file, 'prop')}`);
  // 3b. static icon / iconStart / iconEnd attribute with a bare name
  out = out.replace(/(\s(?:icon|iconStart|iconEnd)=)"([a-z][a-z0-9_]*)"/g,
    (m, pre, name) => `${pre}"${mapBare(name, file, 'attr')}"`);
  // 3c. icon = input('name') / input<string>('name')
  out = out.replace(/(\bicon\s*=\s*input(?:<[^>()]*>)?\(\s*)(['"])([a-z][a-z0-9_]*)\2/g,
    (m, pre, q, name) => `${pre}${q}${mapBare(name, file, 'input')}${q}`);
  // 3d. object literals assigned to an identifier containing "icon" (STATUS_ICON, PHASE_ICON, ICONS, osIcon …)
  {
    const decl = /\b[A-Za-z_$]*(?:ICON|Icon|icon)[A-Za-z_$]*\s*(?::\s*[^=;{}()\n]+)?=\s*\{/g;
    let m;
    let result = '';
    let last = 0;
    while ((m = decl.exec(out))) {
      const open = m.index + m[0].length - 1;
      const close = closingBrace(out, open);
      if (close < 0) continue;
      result += out.slice(last, open) + mapLiterals(out.slice(open, close + 1), file, 'map', { afterColon: true });
      last = close + 1;
      decl.lastIndex = close + 1;
    }
    out = result + out.slice(last);
  }
  // 3e. literals inside bound [icon] / [iconStart] / [iconEnd] expressions
  out = out.replace(/(\[(?:icon|iconStart|iconEnd)\]=")([^"]*)"/g,
    (m, pre, expr) => `${pre}${mapLiterals(expr, file, 'bound')}"`);
  // 3f. literals inside symbolIcon(…) (calls and the helper's own default)
  out = out.replace(/(\bsymbolIcon\()((?:[^()]|\([^()]*\))*)\)/g, (m, pre, args) => `${pre}${mapLiterals(args, file, 'helper')})`);

  // Afterwards: every @tui.<name> must exist.
  for (const [, name] of out.matchAll(/@tui\.([a-z0-9-]+)(?![a-z0-9-]*\.)/g)) {
    if (!lucideExists(name)) note(unknownTargets, `@tui.${name}`, file);
  }
  return out;
}

// ── 2. walk ─────────────────────────────────────────────────────────────────────────────────────────────────────────
function* walk(p) {
  const st = statSync(p);
  if (st.isFile()) {
    if (EXTS.has(extname(p))) yield p;
    return;
  }
  for (const e of readdirSync(p)) {
    if (e === 'node_modules' || e === 'dist' || e.startsWith('.')) continue;
    yield* walk(join(p, e));
  }
}

const targets = (paths.length ? paths : DEFAULT_PATHS).map((p) => resolve(ROOT, p));
const changes = [];
for (const t of targets) {
  if (!existsSync(t)) fail(`no such path: ${relative(ROOT, t)}`);
  for (const file of walk(t)) {
    const src = readFileSync(file, 'utf8');
    const out = rewrite(src, relative(ROOT, file));
    if (out !== src) changes.push({ file, out });
  }
}

if (LIST) {
  const rows = [...seen.entries()].sort(([a], [b]) => a.localeCompare(b));
  for (const [k, n] of rows) {
    const [ctx, name] = k.split(' ');
    console.log(`${ctx.padEnd(7)} ${name.padEnd(28)} → ${(MAP[name] ?? (lucideExists(name) ? '(lucide)' : '??')).padEnd(24)} ×${n}`);
  }
}

if (unmapped.size || unknownTargets.size) {
  for (const [name, files] of unmapped) console.error(`unmapped: ${name}  (${[...files].join(', ')})`);
  for (const [name, files] of unknownTargets) console.error(`no such icon: ${name}  (${[...files].join(', ')})`);
  fail(`${unmapped.size} unmapped name(s), ${unknownTargets.size} unknown icon(s): add them to scripts/codemod-lucide.map.mjs. Nothing was written.`);
}

if (LIST) process.exit(0);
if (CHECK) {
  for (const c of changes) console.log(`would change ${relative(ROOT, c.file)}`);
  process.exit(changes.length ? 1 : 0);
}
for (const c of changes) writeFileSync(c.file, c.out);
console.log(`codemod-lucide: ${changes.length} file(s) rewritten${changes.length ? '' : ' (already migrated)'}`);
for (const c of changes) console.log(`  ${relative(ROOT, c.file)}`);

function fail(msg) {
  console.error(`codemod-lucide: ${msg}`);
  process.exit(1);
}
