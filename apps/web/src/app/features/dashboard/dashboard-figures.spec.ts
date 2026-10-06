import { describe, expect, it } from 'vitest';
import { netCollections } from './dashboard-figures';

describe('netCollections: the chart shows what the center kept', () => {
  it('collected − refunded per month (refunded missing = 0)', () => {
    expect(netCollections([
      { month: '2026-09', amount: 1000, refunded: 250.5 },
      { month: '2026-10', amount: 300 },
      { month: '2026-11', amount: 0, refunded: 100 },
    ])).toEqual([{ month: '2026-09', amount: 749.5 }, { month: '2026-10', amount: 300 }, { month: '2026-11', amount: -100 }]);
  });
});
