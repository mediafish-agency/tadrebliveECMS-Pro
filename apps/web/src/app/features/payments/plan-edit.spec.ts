import { describe, expect, it } from 'vitest';
import { computed, signal } from '@angular/core';
import type { PlanEditCharge, PlanEditResult, PlanEditTerms } from '@ecms/shared';
import {
  buildPlanEditRequest, creditMoved, editChangesNothing, planEditError, planEditFormOf, planEditKey, planEditPreview, planEditPreviewFor,
  planEditRows, planTermsOf, payStatusAfter, type PlanEditFormValue,
} from './plan-edit';

const TERMS: PlanEditTerms = { amount: 600, discountType: 'none', discountValue: 0, discountReason: null, discountNote: null };
const form = (patch: Partial<PlanEditFormValue> = {}): PlanEditFormValue => ({ ...planEditFormOf(TERMS), ...patch });

const side = (amount: number, discountAmount: number, paidAmount: number, state = 'open') => ({
  amount, discountAmount, paidAmount, residual: Math.max(0, amount - discountAmount - paidAmount), state,
});
const charge = (id: number, before: PlanEditCharge['before'], after: PlanEditCharge['after']): PlanEditCharge => ({
  installmentId: id, periodMonth: '2026-11-01', groupName: 'الثالث الثانوي - أ', before, after,
});
const result = (patch: Partial<PlanEditResult> = {}): PlanEditResult => ({
  studentPlanId: 9, studentId: 4, before: TERMS, after: TERMS, charges: [], released: 0, creditBefore: 0, creditAfter: 0,
  lms: { settled: [], unsettled: [] }, balance: { dueNow: 0, overdue: 0, totalOpen: 0, nextDue: null, credit: 0 },
  ...patch,
});

describe('plan card → the form’s first value', () => {
  it('reads the card’s raw values (numbers from strings, unknown discount type = none)', () => {
    expect(planTermsOf({ amount: '600', discountType: 'percent', discountValue: '10', discountReason: 'siblings', discountNote: ' أخوان ' })).toEqual({
      amount: 600, discountType: 'percent', discountValue: 10, discountReason: 'siblings', discountNote: ' أخوان ',
    });
    expect(planTermsOf({ amount: 500, discountType: 'none', discountValue: 50, discountReason: 'other', discountNote: null })).toEqual({
      amount: 500, discountType: 'none', discountValue: 0, discountReason: null, discountNote: null,
    });
    expect(planTermsOf({ amount: null, discountType: 'weird' })).toEqual({ ...TERMS, amount: 0 });
  });

  it('prefills the form from the terms (no discount: empty value, reason and note)', () => {
    expect(planEditFormOf({ amount: 600, discountType: 'fixed', discountValue: 100, discountReason: 'orphan', discountNote: 'x' })).toEqual({
      amount: 600, discountType: 'fixed', discountValue: 100, discountReason: 'orphan', discountNote: 'x',
    });
    expect(planEditFormOf(TERMS)).toEqual({ amount: 600, discountType: 'none', discountValue: null, discountReason: null, discountNote: null });
  });
});

describe('form → request', () => {
  it('the unchanged form sends the plan’s own terms', () => {
    expect(buildPlanEditRequest(form())).toEqual({ amount: 600, discountType: 'none', discountValue: 0, discountReason: null, discountNote: null });
  });

  it('a discount needs a value above zero; without one the plan has none (no reason, no note)', () => {
    expect(buildPlanEditRequest(form({ discountType: 'percent', discountValue: 0, discountReason: 'siblings', discountNote: 'n' }))).toEqual({
      amount: 600, discountType: 'none', discountValue: 0, discountReason: null, discountNote: null,
    });
    expect(buildPlanEditRequest(form({ amount: 500.005, discountType: 'fixed', discountValue: 50, discountReason: 'staff', discountNote: '  ابن موظف ' }))).toEqual({
      amount: 500.01, discountType: 'fixed', discountValue: 50, discountReason: 'staff', discountNote: 'ابن موظف',
    });
    expect(buildPlanEditRequest(form({ discountType: 'percent', discountValue: 10, discountNote: '   ' }))?.discountNote).toBeNull();
  });

  it('no request without a price, or with a discount the server would refuse', () => {
    expect(planEditError(form({ amount: null }))).toBe('amount');
    expect(planEditError(form({ amount: -1 }))).toBe('amount');
    expect(planEditError(form({ discountType: 'percent', discountValue: 101 }))).toBe('percent');
    expect(planEditError(form({ discountType: 'fixed', discountValue: 600.01 }))).toBe('fixed');
    expect(planEditError(form({ discountType: 'fixed', discountValue: 600 }))).toBeNull();
    expect(planEditError(form({ amount: 0 }))).toBeNull(); // a free month is a price
    for (const v of [form({ amount: null }), form({ discountType: 'fixed', discountValue: 700 }), form({ discountType: 'percent', discountValue: 150 })]) {
      expect(buildPlanEditRequest(v)).toBeNull();
    }
  });
});

describe('the preview is tied to the request it was generated for', () => {
  it('changing the price or the discount hides the preview and disables Confirm (the dialog wiring)', () => {
    const value = signal(form());
    const previewed = signal<ReturnType<typeof planEditPreview> | null>(null);
    const busy = signal(false);
    const request = computed(() => buildPlanEditRequest(value()));
    const preview = computed(() => planEditPreviewFor(previewed(), request()));
    const canConfirm = computed(() => !busy() && preview() !== null && !editChangesNothing(preview()!));

    expect(canConfirm()).toBe(false); // nothing previewed yet
    const repriced = result({ after: { ...TERMS, amount: 500 }, charges: [charge(1, side(600, 0, 600, 'paid'), side(500, 0, 500, 'paid'))], released: 100 });
    value.set(form({ amount: 500 }));
    previewed.set(planEditPreview(request()!, repriced));
    expect(canConfirm()).toBe(true);

    value.set(form({ amount: 450 })); // the price changed after the preview
    expect(preview()).toBeNull();
    expect(canConfirm()).toBe(false);

    value.set(form({ amount: 500 })); // back to what was previewed
    expect(preview()).toBe(repriced);
    busy.set(true);
    expect(canConfirm()).toBe(false);
  });

  it('a response for an older request never shows as current; the key covers every field', () => {
    const sent = buildPlanEditRequest(form({ discountType: 'percent', discountValue: 10 }))!;
    const p = planEditPreview(sent, result());
    expect(planEditPreviewFor(p, sent)).not.toBeNull();
    for (const patch of [{ discountValue: 15 }, { discountReason: 'siblings' }, { discountNote: 'x' }, { discountType: 'fixed' as const }, { amount: 601 }]) {
      expect(planEditPreviewFor(p, buildPlanEditRequest(form({ discountType: 'percent', discountValue: 10, ...patch })))).toBeNull();
    }
    expect(planEditPreviewFor(p, null)).toBeNull();
    expect(planEditPreviewFor(null, sent)).toBeNull();
    expect(planEditKey(sent)).toBe(planEditKey({ ...sent }));
  });
});

describe('what the preview shows', () => {
  it('nothing to confirm only when the terms stay and no month changes', () => {
    expect(editChangesNothing(result())).toBe(true);
    // unchanged terms that still re-price a month kept at an older price (the live case): a real edit
    expect(editChangesNothing(result({ charges: [charge(1, side(600, 0, 0), side(600, 60, 0))] }))).toBe(false);
    // new terms, no month to re-price (e.g. this month was refunded): the coming months change
    expect(editChangesNothing(result({ after: { ...TERMS, amount: 500 } }))).toBe(false);
  });

  it('one row per re-priced month, before → after, with the status after', () => {
    const r = result({
      charges: [
        charge(1, side(600, 0, 600, 'paid'), side(600, 120, 480, 'paid')), // a 20% discount: 120 back to credit
        charge(2, side(500, 0, 500, 'paid'), side(600, 0, 500, 'open')), // dearer: reopens
      ],
    });
    expect(planEditRows(r)).toEqual([
      {
        installmentId: 1, periodMonth: '2026-11-01', groupName: 'الثالث الثانوي - أ',
        amount: { before: 600, after: 600 }, discount: { before: 0, after: 120 }, paid: { before: 600, after: 480 }, residual: 0, status: 'paid',
      },
      {
        installmentId: 2, periodMonth: '2026-11-01', groupName: 'الثالث الثانوي - أ',
        amount: { before: 500, after: 600 }, discount: { before: 0, after: 0 }, paid: { before: 500, after: 500 }, residual: 100, status: 'partial',
      },
    ]);
  });

  it('the status after a change', () => {
    expect(payStatusAfter(side(600, 0, 600, 'paid'))).toBe('paid');
    expect(payStatusAfter(side(600, 0, 100))).toBe('partial');
    expect(payStatusAfter(side(600, 0, 0))).toBe('due');
    expect(payStatusAfter(side(600, 600, 0))).toBe('paid'); // a 100% discount settles the month
    expect(payStatusAfter(side(600, 0, 0, 'cancelled'))).toBe('cancelled');
  });

  it('the credit line shows when money went back to credit or the credit moved', () => {
    expect(creditMoved({ released: 0, creditBefore: 0, creditAfter: 0 })).toBe(false);
    expect(creditMoved({ released: 100, creditBefore: 0, creditAfter: 0 })).toBe(true); // released then spent on open dues
    expect(creditMoved({ released: 0, creditBefore: 200, creditAfter: 50 })).toBe(true);
  });
});
