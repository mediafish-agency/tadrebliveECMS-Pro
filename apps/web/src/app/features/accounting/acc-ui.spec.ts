import { describe, expect, it } from 'vitest';
import type { AccAccountDto } from '@ecms/shared';
import { depths, treeOrder } from './acc-ui';
import { journalTotals } from './journal/journal-lines';

const acc = (id: number, code: string, parentId: number | null, isGroup = false): AccAccountDto => ({
  id, code, nameAr: code, nameEn: null, type: 'asset', parentId, isGroup, systemKey: null, treasuryKind: null, category: null, posVisible: false, active: true, balance: null,
});

describe('the chart in tree order', () => {
  const list = [acc(5, '1105', 1), acc(2, '1102', 1, true), acc(1, '1', null, true), acc(3, '110201', 2), acc(4, '2', null, true), acc(6, '1101', 1)];
  it('each heading before its accounts, siblings by code', () => {
    expect(treeOrder(list).map((a) => a.code)).toEqual(['1', '1101', '1102', '110201', '1105', '2']);
  });
  it('depth from the class', () => {
    const d = depths(list);
    expect([d.get(1), d.get(2), d.get(3), d.get(4)]).toEqual([0, 1, 2, 0]);
  });
});

describe('a manual journal\'s totals', () => {
  const line = (debit: string, credit: string) => ({ key: 0, accountId: 1, debit, credit, memo: '' });
  it('balances only when both sides are equal and above zero (Arabic digits read too)', () => {
    expect(journalTotals([line('100', ''), line('', '100')])).toEqual({ debit: 100, credit: 100, diff: 0, balanced: true });
    expect(journalTotals([line('١٠٠', ''), line('', '99.5')])).toMatchObject({ diff: 0.5, balanced: false });
    expect(journalTotals([line('', ''), line('', '')]).balanced).toBe(false);
  });
});
