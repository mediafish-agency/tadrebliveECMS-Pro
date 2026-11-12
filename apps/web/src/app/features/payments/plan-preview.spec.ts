import { describe, expect, it } from 'vitest';
import { computed, signal } from '@angular/core';
import type { InstallmentPreview } from '@ecms/shared';
import {
  buildPlanRequest, currentMonthDues, generalPlanWarning, keepsCurrentMonth, planPreview, planRequestKey, previewFor, soleActiveEnrollment,
  type PlanFormValue,
} from './plan-preview';

const TODAY = new Date(2026, 9, 3, 12);
const form = (patch: Partial<PlanFormValue> = {}): PlanFormValue => ({
  enrollmentId: null,
  startDate: new Date(2026, 9, 1, 12),
  discountType: 'none',
  discountValue: null,
  discountReason: null,
  ...patch,
});
const rows = (amount: number, n = 1): InstallmentPreview[] =>
  Array.from({ length: n }, (_, i) => ({ seqNo: i + 1, kind: 'monthly', dueDate: '2026-10-01', amount, discountAmount: 0 }) as unknown as InstallmentPreview);

describe('assign-plan preview is tied to the request it was generated for (#29)', () => {
  it('changing the plan hides the previous plan’s preview and disables Confirm', () => {
    // the dialog wiring: plan picker signal (outside the FormGroup) + form value → request → matching preview
    const plan = signal<{ id: number } | null>({ id: 1 });
    const value = signal(form());
    const previewed = signal<ReturnType<typeof planPreview> | null>(null);
    const busy = signal(false);
    const request = computed(() => buildPlanRequest(plan()?.id, value(), TODAY));
    const preview = computed(() => previewFor(previewed(), request()));
    const canConfirm = computed(() => !busy() && preview() !== null);

    expect(canConfirm()).toBe(false); // nothing previewed yet
    previewed.set(planPreview(request()!, rows(300, 3))); // «Preview» for plan A
    expect(preview()).toHaveLength(3);
    expect(canConfirm()).toBe(true);

    plan.set({ id: 2 }); // user switches to plan B
    expect(preview()).toBeNull();
    expect(canConfirm()).toBe(false);

    previewed.set(planPreview(request()!, rows(1200))); // re-preview B
    expect(preview()?.[0]?.amount).toBe(1200);
    expect(canConfirm()).toBe(true);
    expect(request()?.planId).toBe(2);
  });

  it('start date, discount and group changes also invalidate the preview', () => {
    const base = buildPlanRequest(1, form(), TODAY)!;
    const p = planPreview(base, rows(300));
    expect(previewFor(p, base)).not.toBeNull();
    expect(previewFor(p, buildPlanRequest(1, form({ startDate: new Date(2026, 10, 1, 12) }), TODAY))).toBeNull();
    expect(previewFor(p, buildPlanRequest(1, form({ discountType: 'percent', discountValue: 10 }), TODAY))).toBeNull();
    expect(previewFor(p, buildPlanRequest(1, form({ enrollmentId: 7 }), TODAY))).toBeNull();
    expect(previewFor(p, null)).toBeNull();
  });

  it('a response for an older request never shows as current (inputs changed while it loaded)', () => {
    const sent = buildPlanRequest(1, form(), TODAY)!;
    const nowReq = buildPlanRequest(1, form({ discountType: 'fixed', discountValue: 50 }), TODAY);
    expect(previewFor(planPreview(sent, rows(300)), nowReq)).toBeNull();
  });

  it('changes that do not alter the request keep the preview (discount value without a discount type)', () => {
    const p = planPreview(buildPlanRequest(1, form(), TODAY)!, rows(300));
    expect(previewFor(p, buildPlanRequest(1, form({ discountValue: 25 }), TODAY))).not.toBeNull();
  });

  it('an empty preview (per-session plan) still allows Confirm', () => {
    const req = buildPlanRequest(3, form(), TODAY)!;
    expect(previewFor(planPreview(req, []), req)).toEqual([]);
  });

  it('builds the request like the dialog did (discount only when it has a value; today when no start date)', () => {
    expect(buildPlanRequest(null, form(), TODAY)).toBeNull();
    expect(buildPlanRequest(1, form({ discountType: 'percent', discountValue: 0, discountReason: 'sibling' }), TODAY)).toEqual({
      planId: 1, enrollmentId: null, startDate: '2026-10-01', discountType: 'none', discountValue: 0, discountReason: null,
    });
    expect(buildPlanRequest(1, form({ startDate: null, discountType: 'fixed', discountValue: 50, discountReason: 'sibling' }), TODAY)).toEqual({
      planId: 1, enrollmentId: null, startDate: '2026-10-03', discountType: 'fixed', discountValue: 50, discountReason: 'sibling',
    });
    expect(planRequestKey(buildPlanRequest(1, form(), TODAY)!)).toBe(planRequestKey(buildPlanRequest(1, form(), TODAY)!));
  });
});

describe('the group choice of «تعيين خطة»', () => {
  const list = (...states: string[]) => states.map((state, i) => ({ id: i + 1, display: `G${i + 1}`, state }));

  it('preselects the only active enrollment (a waitlisted one aside), else nothing', () => {
    expect(soleActiveEnrollment(list('active'))).toBe(1);
    expect(soleActiveEnrollment(list('waitlist', 'active'))).toBe(2);
    expect(soleActiveEnrollment(list('active', 'active'))).toBeNull();
    expect(soleActiveEnrollment(list('waitlist'))).toBeNull();
    expect(soleActiveEnrollment([])).toBeNull();
  });

  it('warns about a general plan only while there is a group to choose', () => {
    expect(generalPlanWarning(null, list('active'))).toBe(true);
    expect(generalPlanWarning(undefined, list('waitlist'))).toBe(true);
    expect(generalPlanWarning(1, list('active'))).toBe(false);
    expect(generalPlanWarning(null, [])).toBe(false);
  });
});

describe('«the current month keeps its price» hint', () => {
  const today = '2026-11-12';
  const req = (enrollmentId: number | null, startDate: string) => ({ enrollmentId, startDate });

  it('reads the current month’s live monthly charge of each enrollment from the account', () => {
    const plans = [{ id: 10, enrollmentId: 7 }, { id: 11, enrollmentId: 8 }, { id: 12, enrollmentId: null }];
    const row = (studentPlanId: number | null, periodMonth: string | null, dueDate: string, state = 'paid', kind = 'monthly') => ({ studentPlanId, kind, periodMonth, dueDate, state });
    expect(currentMonthDues(plans, [
      row(10, '2026-11-01', '2026-11-01'), // enrollment 7: billed this month
      row(10, '2026-10-01', '2026-10-01'), // an older month
      row(11, '2026-11-01', '2026-11-05', 'cancelled'), // cancelled: not billed
      row(12, '2026-11-01', '2026-11-01'), // a general plan: no group
      row(11, null, '2026-11-01', 'open', 'registration'),
    ], today)).toEqual({ 7: '2026-11-01' });
  });

  it('a monthly plan for a group whose charge this month is due before the start date', () => {
    const dues = { 7: '2026-11-01' };
    expect(keepsCurrentMonth(req(7, '2026-11-12'), true, today, dues)).toBe(true);
    expect(keepsCurrentMonth(req(7, '2026-11-01'), true, today, dues)).toBe(false); // from the 1st: the month is re-billed
    expect(keepsCurrentMonth(req(8, '2026-11-12'), true, today, dues)).toBe(false); // a new group: this month bills the new plan
    expect(keepsCurrentMonth(req(null, '2026-11-12'), true, today, dues)).toBe(false); // a general plan
    expect(keepsCurrentMonth(req(7, '2026-11-12'), false, today, dues)).toBe(false); // not monthly
    expect(keepsCurrentMonth(null, true, today, dues)).toBe(false);
  });

  it('without the account’s dues: any start after the 1st of the current month', () => {
    expect(keepsCurrentMonth(req(7, '2026-11-02'), true, today)).toBe(true);
    expect(keepsCurrentMonth(req(7, '2026-11-01'), true, today)).toBe(false);
    expect(keepsCurrentMonth(req(7, '2026-10-20'), true, today, null)).toBe(false);
  });
});
