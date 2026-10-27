import { describe, expect, it } from 'vitest';
import { addItem, lineValid, parseCost, parseQty, receiptLines, receiveTotals, type ReceiveLine } from './receive-lines';

const item = (id: number) => ({ id, name: `صنف ${id}`, barcode: `29000000000${id}`, code: `IT0000${id}`, available: 0 });

describe('«استلام بضاعة» lines', () => {
  it('an item once; scanning it again adds a copy', () => {
    let lines: ReceiveLine[] = [];
    lines = addItem(lines, item(1));
    lines = addItem(lines, item(2));
    lines = addItem(lines, item(1));
    expect(lines.map((l) => [l.item.id, l.qty])).toEqual([[1, '2'], [2, '1']]);
  });

  it('quantities and costs: Arabic digits, empty cost = none, invalid ones block the request', () => {
    expect(parseQty('٣')).toBe(3);
    expect(parseQty('0')).toBeNull();
    expect(parseQty('1.5')).toBeNull();
    expect(parseCost('')).toBeNull();
    expect(parseCost('١٢٫٥')).toBe(12.5);
    expect(parseCost('-1')).toBeUndefined();
    expect(parseCost('abc')).toBeUndefined();
    const ok: ReceiveLine[] = [{ item: item(1), qty: '10', cost: '20' }, { item: item(2), qty: '٥', cost: '' }];
    expect(receiptLines(ok)).toEqual([{ itemId: 1, qty: 10, unitCost: 20 }, { itemId: 2, qty: 5, unitCost: null }]);
    expect(receiveTotals(ok)).toEqual({ qty: 15, cost: 200 });
    expect(lineValid({ item: item(3), qty: 'x', cost: '' })).toBe(false);
    expect(receiptLines([...ok, { item: item(3), qty: '1', cost: 'x' }])).toBeNull();
    expect(receiptLines([])).toBeNull();
  });
});
