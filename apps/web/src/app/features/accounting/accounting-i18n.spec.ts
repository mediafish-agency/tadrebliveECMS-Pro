/**
 * The `accounting` translation scope («الحسابات»): Arabic and English hold the same keys, none empty, and every literal
 * 'accounting.<key>' of the back-office screens (and the goods receipt's «تم الدفع من») exists — a key ending in «.» is
 * built from a value: its values are listed below.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ACC_REPORTS, ACC_TYPES, AGING_BUCKETS, TREASURY_KINDS } from '@ecms/shared';

const HERE = dirname(fileURLToPath(import.meta.url));
const I18N = resolve(HERE, '../../../../public/i18n/accounting');
const load = (lang: string) => JSON.parse(readFileSync(join(I18N, `${lang}.json`), 'utf8')) as Record<string, unknown>;

function keys(o: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : (p.endsWith('.ts') || p.endsWith('.html')) && !p.endsWith('.spec.ts') ? [p] : [];
  });
}

const KINDS = ['expense', 'income'];
/** keys built from a value: the prefix → its values */
const BUILT: Record<string, readonly string[]> = {
  'chart.category.': ['expense', 'income'],
  'chart.categoryShort.': ['expense', 'income'],
  'doc.done.': KINDS,
  'doc.list.': KINDS,
  'doc.new.': KINDS,
  'doc.newHint.': KINDS,
  'doc.save.': KINDS,
  'docState.': ['pending', 'posted', 'void'],
  'entryKind.': ['auto', 'sync', 'manual', 'reversal'],
  'reports.checks.': ['balanced', 'students_ar', 'student_credit', 'inventory', 'ap_vendors', 'grni', 'drawers', 'queue'],
  'reports.kind.': ACC_REPORTS,
  'settings.backfill.': ['pending', 'running', 'done', 'failed'],
  'notLive.': ['history', 'opening', 'live', 'unknown'],
  'shift.': ['open', 'closed'],
  'shift.lineKind.': ['payment', 'refund', 'walk_in', 'walk_in_return', 'income', 'expense', 'cash_in', 'cash_out', 'vendor_payment'],
  // ACC-2
  'bill.kinds.': ['receipt', 'expense'],
  'bill.invalid.': ['vendor', 'receipts', 'amount', 'lines', 'due'],
  'pay.invalid.': ['vendor', 'amount', 'exceeds', 'total'],
  'aging.kind.': ['ap', 'ar'],
  'aging.bucket.': AGING_BUCKETS,
  'aging.empty.': ['ap', 'ar'],
  'aging.hint.': ['ap', 'ar'],
  'bs.total.': ['assets', 'liabilities', 'equity'],
  'lock.error.': ['future', 'notLater', 'notLive'],
  'lock.actions.': ['lock', 'unlock'],
  'opening.invalid.': ['date', 'vendor', 'line', 'empty', 'unbilled'],
  'treasuryKind.': TREASURY_KINDS,
  'type.': ACC_TYPES,
  'voucher.title.': ['expense', 'income', 'in', 'out', 'transfer'],
};

describe('the accounting i18n scope', () => {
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
    for (const f of [...files(HERE), join(HERE, '../inventory/receive/receive.page.ts')]) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/'accounting\.([a-zA-Z0-9_.-]+)'/g)) used.add(m[1]!);
      // template-literal keys: `accounting.reports.byOption.${b}` / `accounting.treasuryKind.${k}` / `accounting.doc.done.${…}`
      for (const m of src.matchAll(/`accounting\.([a-zA-Z0-9_.-]+)\.\$\{/g)) used.add(`${m[1]}.`);
    }
    BUILT['reports.byOption.'] = ['group', 'teacher', 'subject'];
    const missing: string[] = [];
    for (const k of used) {
      if (k.endsWith('.')) {
        for (const v of BUILT[k] ?? ['<unlisted>']) if (!have.has(`${k}${v}`)) missing.push(`${k}${v}`);
      } else if (!have.has(k) && ![...have].some((h) => h.startsWith(`${k}.`))) missing.push(k);
    }
    expect(missing).toEqual([]);
  });
});
