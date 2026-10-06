import { describe, expect, it } from 'vitest';
import { REFUNDABLE_KINDS, isRefundCandidate, type RefundCandidateFields } from '../src/api.js';
import { NOTIF_KINDS, notifKindDef } from '../src/notifications.js';
import { SEEDED_ROLES, SPECIAL_PERMS, allPermissions, canRefund, hasPerm } from '../src/perms.js';
import { MODELS, refundModel, paymentModel } from '../src/registry/index.js';
import { API } from '../src/routes.js';

const role = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!.permissions;

describe('refund permissions', () => {
  it('payment:refund is a named special permission', () => {
    expect(SPECIAL_PERMS['payment:refund']).toEqual({ ar: 'استرداد المبالغ', en: 'Refund payments' });
    expect(allPermissions()).toEqual(expect.arrayContaining(['payment:refund', 'refund:read', 'refund:export']));
  });

  it('go to the owner, the admin and the accountant; never to the secretary, the teacher or the assistant', () => {
    expect(hasPerm(role('owner'), 'payment:refund')).toBe(true);
    for (const p of ['payment:refund', 'refund:read', 'refund:export']) {
      expect(hasPerm(role('admin'), p), `admin ${p}`).toBe(true);
      expect(hasPerm(role('accountant'), p), `accountant ${p}`).toBe(true);
      for (const key of ['secretary', 'teacher', 'assistant']) expect(hasPerm(role(key), p), `${key} ${p}`).toBe(false);
    }
    // canRefund: never a teacher-limited user, whatever the roles grant
    const user = (roles: string[], isOwner = false) => ({ isOwner, roles, perms: roles.flatMap(role) });
    expect(canRefund(user(['accountant']))).toBe(true);
    expect(canRefund(user(['accountant', 'teacher']))).toBe(false);
    expect(canRefund(user(['owner', 'teacher'], true))).toBe(true);
    expect(canRefund(user(['secretary']))).toBe(false);
    expect(canRefund(null)).toBe(false);
    // the accountant withdraws students through a refund without being able to edit enrollments or students
    expect(hasPerm(role('accountant'), 'enrollment:update')).toBe(false);
    expect(hasPerm(role('accountant'), 'student:update')).toBe(false);
  });
});

describe('isRefundCandidate (mirrored in SQL by the API)', () => {
  const today = '2026-10-06';
  const base: RefundCandidateFields = { kind: 'monthly', state: 'paid', paidAmount: 300, periodMonth: '2026-10-01', dueDate: '2026-10-01' };

  it('a paid or partly paid charge of this month or later, of a refundable kind', () => {
    expect(REFUNDABLE_KINDS).toEqual(['monthly', 'installment', 'full', 'extra']);
    expect(isRefundCandidate(base, today)).toBe(true);
    expect(isRefundCandidate({ ...base, state: 'open', paidAmount: 100 }, today)).toBe(true);
    expect(isRefundCandidate({ ...base, periodMonth: '2026-12-01', dueDate: '2026-12-01' }, today)).toBe(true);
    for (const kind of ['installment', 'full', 'extra']) {
      expect(isRefundCandidate({ ...base, kind, periodMonth: null, dueDate: '2026-10-20' }, today), kind).toBe(true);
    }
  });

  it('never a session, registration or opening charge; nothing unpaid, cancelled or waived; nothing before this month', () => {
    for (const kind of ['session', 'registration', 'opening']) expect(isRefundCandidate({ ...base, kind }, today), kind).toBe(false);
    expect(isRefundCandidate({ ...base, state: 'open', paidAmount: 0 }, today)).toBe(false);
    expect(isRefundCandidate({ ...base, state: 'cancelled' }, today)).toBe(false);
    expect(isRefundCandidate({ ...base, state: 'waived' }, today)).toBe(false);
    expect(isRefundCandidate({ ...base, periodMonth: '2026-09-01', dueDate: '2026-10-01' }, today)).toBe(false);
    // the period month decides for a monthly charge; the due date for the others
    expect(isRefundCandidate({ ...base, kind: 'installment', periodMonth: null, dueDate: '2026-09-30' }, today)).toBe(false);
  });
});

describe('refund contracts', () => {
  it('notification kinds: money, with their icons', () => {
    expect(NOTIF_KINDS['payment.refunded']).toEqual({ category: 'money', severity: 'warning', icon: 'banknote-arrow-down' });
    expect(notifKindDef('payment.refund_voided')).toEqual({ category: 'money', severity: 'info', icon: 'undo-2' });
  });

  it('routes', () => {
    expect(API.refunds.preview).toBe('/api/refunds/preview');
    expect(API.refunds.create).toBe('/api/refunds');
    expect(API.refunds.void(7)).toBe('/api/refunds/7/void');
    expect(API.refunds.voucher(7)).toBe('/api/refunds/7/voucher');
  });

  it('the refund model: read-only list, exportable, posted by default, sums the amount', () => {
    expect(MODELS['refund']).toBe(refundModel);
    expect(refundModel.crud).toEqual({ create: false, update: false, delete: false });
    expect(refundModel.exportable).toBe(true);
    expect(refundModel.defaultFilters).toEqual(['posted']);
    expect(refundModel.filters!.map((f) => f.key)).toEqual(['today', 'this_month', 'last_month', 'posted', 'void']);
    expect(refundModel.fields['amount']).toMatchObject({ type: 'money', agg: 'sum' });
    expect(refundModel.fields['refundDate']!.groupBy).toEqual(['day', 'week', 'month', 'year']);
    for (const k of ['method', 'paidBy', 'state']) expect(refundModel.fields[k]!.groupBy, k).toBe(true);
    expect(paymentModel.fields['refundedAmount']).toMatchObject({ type: 'money', readonly: true, list: 'optional' });
  });
});
