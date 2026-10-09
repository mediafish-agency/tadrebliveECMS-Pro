import { describe, expect, it } from 'vitest';
import { cardPrices, daysText, livePrice, priceHistory, trialLine, yearNote, type PriceRow } from './plan-pricing';

const price = (id: number, period: PriceRow['period'], amountGross: number, active = true, validFrom: string | null = '2026-10-01'): PriceRow =>
  ({ id, period, amountGross, validFrom, active, odooProductCode: null });

describe('plan prices (A1 keeps one active price per plan and period)', () => {
  it('the live price of a period is its active row (the newest should two be active)', () => {
    const prices = [price(1, 'month', 950, false), price(2, 'month', 1140), price(3, 'year', 11400), price(4, 'year', 9999, true, '2027-01-01')];
    expect(livePrice(prices, 'month')!.id).toBe(2);
    expect(livePrice(prices, 'year')!.id).toBe(4);
    expect(livePrice([price(1, 'month', 950, false)], 'month')).toBeNull();
  });

  it('the history: newest row first, archived rows kept', () => {
    expect(priceHistory([price(1, 'month', 950, false), price(3, 'year', 11400), price(2, 'month', 1140)]).map((p) => p.id)).toEqual([3, 2, 1]);
  });

  it('the pricing card: VAT-included prices, the yearly saving computed from both, the yearly price per month and the net', () => {
    const c = cardPrices([price(2, 'month', 1140), price(3, 'year', 11400)]);
    expect(c).toMatchObject({ month: 1140, year: 11400, savingPct: 17, yearPerMonth: 950, monthNet: 1000, yearNet: 10000 });
    expect(cardPrices([])).toEqual({ month: null, year: null, savingPct: 0, yearPerMonth: null, monthNet: null, yearNet: null });
    expect(cardPrices([price(3, 'year', 11400)]).savingPct).toBe(0);
  });
});

describe('the card texts that depend on a number', () => {
  it('Arabic day counts take the right noun', () => {
    expect(daysText(1, 'ar')).toBe('يوم واحد');
    expect(daysText(2, 'ar')).toBe('يومان');
    expect(daysText(7, 'ar')).toBe('7 أيام');
    expect(daysText(10, 'ar')).toBe('10 أيام');
    expect(daysText(14, 'ar')).toBe('14 يومًا');
    expect(daysText(14, 'en')).toBe('14 days');
    expect(daysText(1, 'en')).toBe('1 day');
  });

  it('the trial line and the yearly note', () => {
    expect(trialLine(14, 'ar')).toBe('تجربة مجانية 14 يومًا، دون بيانات دفع');
    expect(trialLine(7, 'ar')).toBe('تجربة مجانية 7 أيام، دون بيانات دفع');
    expect(trialLine(14, 'en')).toBe('14-day free trial, no payment details');
    expect(yearNote('950', 17, 'ar')).toBe('يعادل 950 ج.م شهريًا. التوفير: \u206617%\u2069 مقارنة بالدفع الشهري.');
    expect(yearNote('950', 0, 'en')).toBe('Works out at EGP 950 a month.');
  });
});
