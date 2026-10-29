import { describe, expect, it } from 'vitest';
import type { InvCountLineDto } from '@ecms/shared';
import { changedLines, countedText, filterLines, parseCounted, scanIntoDraft } from './count-draft';

const line = (id: number, counted: number | null, barcode = `29000000000${id}`): InvCountLineDto =>
  ({ id, itemId: id, name: `مذكرة ${id}`, barcode, expected: 5, counted, delta: null });

describe('the counted boxes of «الجرد»', () => {
  it('empty = not counted; whole numbers; Arabic digits; anything else invalid', () => {
    expect(parseCounted('')).toBeNull();
    expect(parseCounted(' ٧ ')).toBe(7);
    expect(parseCounted('0')).toBe(0);
    expect(parseCounted('1.5')).toBeUndefined();
    expect(parseCounted('-1')).toBeUndefined();
  });

  it('only changed boxes are sent; an invalid one blocks the save', () => {
    const lines = [line(1, null), line(2, 4), line(3, 2)];
    expect(countedText(lines[1]!, {})).toBe('4');
    expect(changedLines(lines, { 1: '3', 2: '4', 3: '' })).toEqual([{ lineId: 1, counted: 3 }, { lineId: 3, counted: null }]);
    expect(changedLines(lines, { 1: 'x' })).toBeNull();
    expect(changedLines(lines, {})).toEqual([]);
  });

  it('a scan adds one copy to its line; an unknown barcode changes nothing; the filter', () => {
    const lines = [line(1, null, '9780306406157'), line(2, 4, '96385074')];
    expect(scanIntoDraft(lines, {}, '96385074')).toEqual({ lineId: 2, draft: { 2: '5' } });
    expect(scanIntoDraft(lines, { 1: '2' }, '9780306406157')).toEqual({ lineId: 1, draft: { 1: '3' } });
    expect(scanIntoDraft(lines, {}, '4006381333931')).toBeNull();
    expect(filterLines(lines, 'مذكرة 2').map((l) => l.id)).toEqual([2]);
    expect(filterLines(lines, '978').map((l) => l.id)).toEqual([1]);
    expect(filterLines(lines, '  ')).toHaveLength(2);
  });
});
