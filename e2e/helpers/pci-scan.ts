/**
 * The PCI scan of the cart e2e (docs/PCI.md §5; docs/CART-PAYMENTS-PLAN.md §D `e2e/subscription-cart.spec.ts`): after the
 * card flows ran through the real stack, search the API's log and a data-only `pg_dump` of the platform database (and,
 * optionally, center databases) for any trace of the test cards:
 *   - the PAN as typed (`4000000000000002`), spaced in groups of 4, dashed, and its last 12 digits;
 *   - the CVV, only as a value (a quoted / `=` / `:` token, so `123` inside a timestamp or an id is no hit).
 * Answers every hit with where it was found and a redacted excerpt (never the needle itself: the report may be printed).
 *
 *   const r = pciScan({ cards: [{ pan: '4000000000000002', cvv: '739' }], logFiles: [`${STATE}/api.log`], databases: ['ecms_platform_cae2e'] });
 *   expect(r.hits).toEqual([]);
 *
 * The dump runs through the local docker compose service `db` (the e2e stack's Postgres); `PCI_SCAN_DUMP=0` skips it.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

export interface PciCard {
  pan: string;
  cvv: string;
}

export interface PciHit {
  /** `log:<file>` or `db:<database>` */
  where: string;
  /** which form matched: pan, pan_spaced, pan_dashed, pan_last12, cvv */
  form: string;
  /** the line, with the match replaced by `[…]` */
  excerpt: string;
}

export interface PciScanResult {
  scanned: string[];
  hits: PciHit[];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The regexes of one card: every way its number or CVV could have been written down. */
export function pciNeedles(c: PciCard): { form: string; re: RegExp }[] {
  const pan = c.pan.replace(/\D/g, '');
  const groups = pan.match(/.{1,4}/g) ?? [pan];
  return [
    { form: 'pan', re: new RegExp(escape(pan), 'g') },
    { form: 'pan_spaced', re: new RegExp(groups.map(escape).join('\\s+'), 'g') },
    { form: 'pan_dashed', re: new RegExp(groups.map(escape).join('-'), 'g') },
    { form: 'pan_last12', re: new RegExp(`(?<![0-9])${escape(pan.slice(-12))}`, 'g') },
    // a CVV is short: only as a value — "739", '739', =739, : 739 — followed by a quote, a comma, a brace or the end
    { form: 'cvv', re: new RegExp(`(?:["'=]|:\\s*)${escape(c.cvv)}(?=["',}\\]\\s&]|$)`, 'g') },
  ];
}

/** Every hit of the cards' needles in `text` (one per line and form). */
export function scanText(where: string, text: string, cards: readonly PciCard[]): PciHit[] {
  const hits: PciHit[] = [];
  const lines = text.split('\n');
  for (const card of cards) {
    for (const { form, re } of pciNeedles(card)) {
      for (const line of lines) {
        re.lastIndex = 0;
        if (re.test(line)) {
          re.lastIndex = 0;
          hits.push({ where, form, excerpt: line.replace(re, '[…]').slice(0, 300) });
        }
      }
    }
  }
  return hits;
}

/** A data-only dump of one database (plain SQL) through the e2e stack's docker Postgres. */
export function dumpDatabase(db: string): string {
  if (!/^ecms_[a-z0-9_]+$/.test(db)) throw new Error(`refusing to dump ${db}: not an ecms_ database`);
  return execFileSync('docker', ['compose', '-f', resolve(ROOT, 'docker-compose.yml'), 'exec', '-T', 'db', 'pg_dump', '-U', 'ecms_app', '--data-only', '--no-owner', '-d', db], {
    encoding: 'utf8', maxBuffer: 512 * 1024 * 1024,
  });
}

export function pciScan(o: { cards: readonly PciCard[]; logFiles?: readonly string[]; databases?: readonly string[]; extraTexts?: Record<string, string> }): PciScanResult {
  const scanned: string[] = [];
  const hits: PciHit[] = [];
  for (const f of o.logFiles ?? []) {
    if (!existsSync(f)) continue;
    scanned.push(`log:${f}`);
    hits.push(...scanText(`log:${f}`, readFileSync(f, 'utf8'), o.cards));
  }
  if (process.env['PCI_SCAN_DUMP'] !== '0') {
    for (const db of o.databases ?? []) {
      scanned.push(`db:${db}`);
      hits.push(...scanText(`db:${db}`, dumpDatabase(db), o.cards));
    }
  }
  for (const [where, text] of Object.entries(o.extraTexts ?? {})) {
    scanned.push(where);
    hits.push(...scanText(where, text, o.cards));
  }
  return { scanned, hits };
}
