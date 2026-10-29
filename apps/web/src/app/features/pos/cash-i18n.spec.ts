/**
 * The `pos` translation scope's «الحسابات» parts (the shift, the cash panel, the vouchers, the shift report): Arabic and
 * English hold the same keys, none empty, and every literal t('<key>') of those components exists under the prefix they
 * read (a key built from a value is listed in BUILT).
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const I18N = resolve(HERE, '../../../../public/i18n/pos');
const load = (lang: string) => JSON.parse(readFileSync(join(I18N, `${lang}.json`), 'utf8')) as Record<string, unknown>;

function keys(o: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
}

/** each component and the prefix its template reads (`*transloco="let t; read: '…'"`) */
const FILES: Record<string, string> = {
  'shift-open.dialog.ts': 'shift', 'shift-close.dialog.ts': 'shift', 'shift-cash.ts': 'shift', 'shift-chip.ts': '',
  'cash-panel.dialog.ts': 'cash', 'cash-voucher.ts': 'voucher', 'shift-report.ts': 'shiftReport',
};
/** keys built from a value: the prefix → its values */
const BUILT: Record<string, readonly string[]> = {
  'shift.rows.': ['openingFloat', 'receipts', 'refunds', 'walkIns', 'walkInReturns', 'otherIncome', 'expenses', 'pendingExpenses', 'rejectedExpenses', 'cashIn', 'cashOut', 'vendorPayments', 'other'],
  'shiftReport.rows.': ['openingFloat', 'receipts', 'refunds', 'walkIns', 'walkInReturns', 'otherIncome', 'expenses', 'pendingExpenses', 'rejectedExpenses', 'cashIn', 'cashOut', 'vendorPayments', 'other'],
  'shiftReport.kind.': ['payment', 'refund', 'walk_in', 'walk_in_return', 'income', 'expense', 'cash_in', 'cash_out', 'vendor_payment'],
  'cash.actions.': ['income', 'expense', 'in', 'out'],
  'cash.hints.': ['income', 'expense', 'in', 'out'],
  'voucher.': ['expense', 'income', 'in', 'out', 'transfer', 'pending', 'void'],
};

describe('the pos i18n scope (accounting)', () => {
  const ar = load('ar');
  const en = load('en');
  const all = new Set(keys(ar));

  it('Arabic and English hold the same keys, none empty', () => {
    expect(keys(ar).sort()).toEqual(keys(en).sort());
    const get = (o: Record<string, unknown>, k: string) => k.split('.').reduce<unknown>((x, p) => (x as Record<string, unknown>)[p], o);
    for (const k of keys(ar)) {
      expect(String(get(ar, k)).trim(), `ar ${k}`).not.toBe('');
      expect(String(get(en, k)).trim(), `en ${k}`).not.toBe('');
    }
  });

  it('every literal key of the shift / cash components exists', () => {
    const missing: string[] = [];
    for (const [file, prefix] of Object.entries(FILES)) {
      const src = readFileSync(join(HERE, file), 'utf8');
      for (const m of src.matchAll(/(?<![.\w])t\('([A-Za-z0-9_.]+)'/g)) {
        const k = prefix ? `${prefix}.${m[1]}` : m[1]!;
        if (k.endsWith('.')) continue;
        if (!all.has(k)) missing.push(`${file}: ${k}`);
      }
    }
    for (const [p, values] of Object.entries(BUILT)) for (const v of values) if (!all.has(`${p}${v}`)) missing.push(`built ${p}${v}`);
    // the page's own: the header, the banner, the dialog titles
    for (const k of ['header.shiftNone', 'header.shiftExpected', 'header.cash', 'header.shiftReport', 'shift.required', 'shift.openAction',
      'shift.closeAction', 'shift.openTitle', 'shift.closeTitle', 'shiftReport.title', 'cash.title', 'shift.opened', 'shift.closed', 'cash.done',
      'cash.whereDrawer', 'cash.whereMain', 'shift.countedRequired', 'shift.reasonRequired', 'shift.handoverExceeds']) {
      if (!all.has(k)) missing.push(`page ${k}`);
    }
    expect(missing).toEqual([]);
  });
});
