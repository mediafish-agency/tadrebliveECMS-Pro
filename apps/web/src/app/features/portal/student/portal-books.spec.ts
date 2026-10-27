/**
 * «كتبي» (inventory.ts PortalBooksResponse): the leak check of what the tab shows — names, quantities, free or not, the
 * status; prices only while the center shows money (the API leaves `price` / `amount` out otherwise) — every order
 * status has its tone and its text in both languages, and the tab reads nothing outside the DTO's whitelist.
 */
import '@angular/compiler'; // JIT: the tab module is an Angular component (no TestBed in these node tests)
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { INV_ORDER_STATUSES, forbiddenPortalKeys, type PortalBooksResponse } from '@ecms/shared';
import { BOOK_STATUS_TONE } from './portal-books.tab';

const HERE = dirname(fileURLToPath(import.meta.url));
const I18N = resolve(HERE, '../../../../../public/i18n/portal');
const load = (lang: string) => JSON.parse(readFileSync(join(I18N, `${lang}.json`), 'utf8')) as { tabs: Record<string, string>; books: { status: Record<string, string> } };

const withMoney: PortalBooksResponse = {
  orders: [{ orderNo: 'BO-2026-000001', date: '2026-10-27', status: 'ready', amount: 70, lines: [{ name: 'كتاب', qty: 1, free: false, price: 70 }, { name: 'مذكرة', qty: 1, free: true, price: 0 }] }],
  given: [{ name: 'مذكرة', date: '2026-10-27' }],
};
const { amount: _a, ...order } = withMoney.orders[0]!;
const withoutMoney: PortalBooksResponse = { orders: [{ ...order, lines: order.lines.map(({ price: _p, ...l }) => l) }], given: withMoney.given };

describe('portal «كتبي»', () => {
  it('the leak check: no forbidden key; the money keys exactly price / amount, only with showMoney', () => {
    expect(forbiddenPortalKeys(withoutMoney, { money: false })).toEqual([]);
    expect(forbiddenPortalKeys(withMoney, { money: true })).toEqual([]);
    expect(forbiddenPortalKeys(withMoney, { money: false })).toEqual(['orders[0].amount', 'orders[0].lines[0].price', 'orders[0].lines[1].price']);
  });

  it('every order status has a tone and a text in Arabic and English; the tab has its title', () => {
    expect(Object.keys(BOOK_STATUS_TONE).sort()).toEqual([...INV_ORDER_STATUSES].sort());
    for (const lang of ['ar', 'en']) {
      const t = load(lang);
      expect(t.tabs['books'], lang).toBeTruthy();
      for (const s of INV_ORDER_STATUSES) expect(t.books.status[s], `${lang} ${s}`).toBeTruthy();
    }
  });

  it('the tab reads only the DTO\'s fields (no phone, address, note or staff name)', () => {
    const src = readFileSync(join(HERE, 'portal-books.tab.ts'), 'utf8');
    const read = new Set([...src.matchAll(/\b(?:o|l|g|d)\.([a-zA-Z]+)/g)].map((m) => m[1]!));
    const allowed = new Set(['orders', 'given', 'orderNo', 'date', 'status', 'lines', 'amount', 'name', 'qty', 'free', 'price', 'length']);
    expect([...read].filter((k) => !allowed.has(k))).toEqual([]);
  });
});
