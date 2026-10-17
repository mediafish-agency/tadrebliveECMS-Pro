/**
 * RESERVED_SLUGS feeds TLS: tls-ask refuses a reserved slug, so a live center whose slug became reserved would lose its
 * certificate (docs/SAAS-DESIGN.md §2.6). No live, seeded or fixture slug used anywhere in the repo may be reserved; the
 * API's startup self-check (platform/startup-checks.ts) raises an ops_alert for the same mistake in a real database.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RESERVED_SLUGS, SLUG_RE } from '../src/api.js';

const ROOT = resolve(__dirname, '../../..');
/** The two live centers (production) and the local demo center. */
const LIVE = ['demo', 'ibrahiemel-tatawy', 'uidemo'];
/** Where fixtures, seeds and e2e hosts live (docs are left out: they quote reserved names on purpose). */
const DIRS = ['e2e', 'apps/api/test', 'apps/api/src/cli', 'apps/api/src/db', 'scripts', 'apps/web/src/app/features/platform-admin'];
const SLUG_LITERAL = /slug: ?['"]([a-z][a-z0-9-]{2,30})['"]/g;
const CENTER_HOST = /\b([a-z][a-z0-9-]{2,30})\.ecms\.(?:localhost|tadreb\.live)\b/g;
/**
 * The platform's own host aliases, reserved, never a center: www.ecms… (→ 308 to the platform; the Caddy specs use it)
 * and the console's own host (Phase 7, CONSOLE_HOST: admin.ecms…; its label must be reserved — `console` is the specs'
 * other valid choice).
 */
const PLATFORM_ALIASES = ['www', 'admin', 'console'];
/**
 * Reserved on purpose and provisioned in development only, through DEV_ALLOW_RESERVED_SLUGS (Phase 7): the showcase's
 * example center «مركز النور التعليمي» (the marketing pages' alnour.ecms.tadreb.live). Never a live center.
 */
const DEV_ONLY = ['alnour'];

function files(dir: string): string[] {
  const out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...files(p));
    else if (/\.(ts|mjs|js|sh|py|json)$/.test(name)) out.push(p);
  }
  return out;
}

function slugsInRepo(): Map<string, string> {
  const found = new Map<string, string>();
  for (const dir of DIRS) {
    for (const f of files(join(ROOT, dir))) {
      const text = readFileSync(f, 'utf8');
      for (const re of [SLUG_LITERAL, CENTER_HOST]) {
        for (const m of text.matchAll(re)) if (!found.has(m[1]!)) found.set(m[1]!, f.slice(ROOT.length + 1));
      }
    }
  }
  return found;
}

describe('RESERVED_SLUGS', () => {
  it('never reserves a live center', () => {
    for (const s of LIVE) {
      expect(SLUG_RE.test(s), s).toBe(true);
      expect(RESERVED_SLUGS, s).not.toContain(s);
    }
  });

  it('never reserves a slug that fixtures, seeds or e2e hosts use', () => {
    const found = slugsInRepo();
    expect(found.size).toBeGreaterThan(3); // the scan really finds the fixtures (test, demo, uidemo, lms-test…)
    const clashes = [...found].filter(([s]) => RESERVED_SLUGS.includes(s) && !PLATFORM_ALIASES.includes(s) && !DEV_ONLY.includes(s)).map(([s, f]) => `${s} (${f})`);
    expect(clashes).toEqual([]);
  });

  it('holds the sales & marketing names (§2.6), all of slug shape', () => {
    for (const s of ['blog', 'pricing', 'signup', 'signin', 'login', 'portal', 'billing', 'pay', 'files', 'media', 'assets', 'support', 'account',
      'dashboard', 'sites', 'preview', 'docs', 'console', 'sandbox', 'odoo', 'tadreb', 'sales', 'subscription']) {
      expect(RESERVED_SLUGS, s).toContain(s);
    }
    // the example center the marketing pages show (alnour.ecms.tadreb.live) can never be a real center
    expect(RESERVED_SLUGS).toContain('alnour');
    for (const s of [...PLATFORM_ALIASES, ...DEV_ONLY]) expect(RESERVED_SLUGS, s).toContain(s);
    expect(LIVE.filter((s) => DEV_ONLY.includes(s))).toEqual([]);
    for (const s of RESERVED_SLUGS) expect(SLUG_RE.test(s), s).toBe(true);
    expect(new Set(RESERVED_SLUGS).size).toBe(RESERVED_SLUGS.length);
  });
});
