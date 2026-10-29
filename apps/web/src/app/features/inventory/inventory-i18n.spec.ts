/**
 * The `inventory` translation scope («الكتب والمذكرات»): Arabic and English hold the same keys, none empty, and every
 * literal 'inventory.<key>' of the admin screens and the printed slip exists (a key ending in «.» is built from a value:
 * its values are listed below).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { INV_CASH_SALE_KINDS, INV_COUNT_STATES, INV_REPORTS, LABEL_LAYOUTS } from '@ecms/shared';

const HERE = dirname(fileURLToPath(import.meta.url));
const I18N = resolve(HERE, '../../../../public/i18n/inventory');
const load = (lang: string) => JSON.parse(readFileSync(join(I18N, `${lang}.json`), 'utf8')) as Record<string, unknown>;
/** the admin screens and the slip (the student panel brings its own checks) */
const DIRS = ['item', 'labels', 'receive', 'counts', 'reports', 'order', 'slip'];

function keys(o: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') && !p.endsWith('.spec.ts') ? [p] : [];
  });
}

/** keys built from a value: the prefix → its values */
const BUILT: Record<string, readonly string[]> = {
  'adjust.kind.': ['adjust', 'write_off'],
  'adjust.kindHint.': ['adjust', 'write_off'],
  'adjust.qtyHint.': ['adjust', 'write_off'],
  'counts.state.': INV_COUNT_STATES,
  'labels.error.': ['notFound', 'forbidden', 'failed'],
  'labels.hint.': LABEL_LAYOUTS,
  'labels.layout.': LABEL_LAYOUTS,
  'order.cashKind.': INV_CASH_SALE_KINDS,
  'reports.kind.': INV_REPORTS,
  'slip.title.': ['handover', 'walk_in', 'walk_in_return'],
};

describe('the inventory i18n scope', () => {
  const ar = load('ar');
  const en = load('en');

  it('Arabic and English hold the same keys, none empty', () => {
    expect(keys(ar).sort()).toEqual(keys(en).sort());
    const get = (o: Record<string, unknown>, k: string) => k.split('.').reduce<unknown>((x, p) => (x as Record<string, unknown>)[p], o);
    for (const k of keys(ar)) {
      expect(String(get(ar, k)).trim(), `ar ${k}`).not.toBe('');
      expect(String(get(en, k)).trim(), `en ${k}`).not.toBe('');
    }
  });

  it('every key the screens use exists', () => {
    const have = new Set(keys(ar));
    const used = new Set<string>();
    for (const d of DIRS) {
      for (const f of files(join(HERE, d))) {
        for (const m of readFileSync(f, 'utf8').matchAll(/'inventory\.([a-zA-Z0-9_.]+)'/g)) used.add(m[1]!);
        // the slip document reads its keys relative to `inventory.slip` (*transloco read)
        if (f.endsWith('book-slip-document.ts')) for (const m of readFileSync(f, 'utf8').matchAll(/t\('([a-zA-Z0-9_.]+)'/g)) used.add(`slip.${m[1]}`);
      }
    }
    const missing: string[] = [];
    for (const k of used) {
      if (k.endsWith('.')) {
        for (const v of BUILT[k] ?? ['<unlisted>']) if (!have.has(`${k}${v}`)) missing.push(`${k}${v}`);
      } else if (!have.has(k) && ![...have].some((h) => h.startsWith(`${k}.`))) missing.push(k); // a namespace (*transloco read) is fine
    }
    expect(missing).toEqual([]);
  });
});
