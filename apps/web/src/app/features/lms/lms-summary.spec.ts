import { describe, expect, it } from 'vitest';
import { LMS_ATTENTION_STATUSES, LMS_LIVE_STATUSES } from '@ecms/shared';
import type { LmsHold } from '@ecms/shared';
import {
  accountLine, cleanAccountNumber, inUseStudentIds, listDomain, parseSummaryKey, rowActions, rowLabel, rowTransitional, summaryChips, summaryDomain,
} from './lms-summary';

describe('summaryChips', () => {
  it('always starts with «الكل», «تحتاج متابعة» and «مشترك», even with no rows', () => {
    expect(summaryChips({}).map((c) => [c.key, c.count])).toEqual([['all', 0], ['attention', 0], ['live', 0]]);
  });

  it('sums the groups and adds a chip per status that has rows, in display order', () => {
    const chips = summaryChips({ active: 12, pending: 2, no_account: 3, failed: 1, removed: 4 });
    expect(chips.map((c) => [c.key, c.count])).toEqual([
      ['all', 22], ['attention', 4], ['live', 12], ['pending', 2], ['no_account', 3], ['removed', 4], ['failed', 1],
    ]);
    // «مشترك» alone is the live chip: no duplicate «active» chip
    expect(chips.filter((c) => c.key === 'active')).toEqual([]);
    expect(chips.find((c) => c.key === 'no_account')?.label?.ar).toBe('لا يوجد حساب على المنصة');
    expect(chips.find((c) => c.key === 'failed')?.tone).toBe('danger');
  });

  it('shows «active» and «conflict» on their own when both exist (live = both)', () => {
    const chips = summaryChips({ active: 5, conflict: 1 });
    expect(chips.find((c) => c.key === 'live')?.count).toBe(6);
    expect(chips.map((c) => c.key)).toEqual(['all', 'attention', 'live', 'active', 'conflict']);
  });
});

describe('summaryDomain / listDomain', () => {
  it('maps each chip to the list domain it sets', () => {
    expect(summaryDomain('all')).toBeNull();
    expect(summaryDomain('attention')).toEqual(['status', 'in', [...LMS_ATTENTION_STATUSES]]);
    expect(summaryDomain('live')).toEqual(['status', 'in', [...LMS_LIVE_STATUSES]]);
    expect(summaryDomain('failed')).toEqual(['status', '=', 'failed']);
  });

  it('always keeps the list to the current environment + instance', () => {
    expect(listDomain('all')).toEqual(['isCurrent', '=', true]);
    expect(listDomain('no_account')).toEqual({ and: [['isCurrent', '=', true], ['status', '=', 'no_account']] });
  });

  it('reads ?status= (unknown values fall back), defaulting to «تحتاج متابعة» when rows wait for staff', () => {
    expect(parseSummaryKey('live')).toBe('live');
    expect(parseSummaryKey('ambiguous')).toBe('ambiguous');
    expect(parseSummaryKey('bogus')).toBe('all');
    expect(parseSummaryKey(undefined, { failed: 1 })).toBe('attention');
    expect(parseSummaryKey(undefined, { active: 9 })).toBe('all');
    expect(parseSummaryKey('all', { failed: 1 })).toBe('all');
  });
});

describe('student account', () => {
  it('the manual number wins; else the automatic match by its source; else nothing known yet', () => {
    const auto = { accountNumber: '10000000001', source: 'guardian' as const, identifier: '+201000000099', checkedAt: null };
    expect(accountLine({ manualAccountNumber: '123456', auto })).toEqual({ key: 'lms.student.account.manual', accountNumber: '123456', identifier: null });
    expect(accountLine({ manualAccountNumber: null, auto })).toEqual({
      key: 'lms.student.account.auto.guardian', accountNumber: '10000000001', identifier: '+201000000099',
    });
    expect(accountLine({ manualAccountNumber: null, auto: null }).key).toBe('lms.student.account.unknown');
  });

  it('cleans what staff type: spaces, dashes and bidi marks out, Arabic-Indic digits read', () => {
    expect(cleanAccountNumber(' 1000 0000-001 ')).toBe('10000000001');
    expect(cleanAccountNumber('١٠٠٠٠٠٠٠٠٠١')).toBe('10000000001');
    expect(cleanAccountNumber('‎123456‎')).toBe('123456');
    expect(cleanAccountNumber('   ')).toBeNull();
    expect(cleanAccountNumber(null)).toBeNull();
  });
});

const HOLD: LmsHold = { lmsCourseId: 7, reason: null, by: 'Staff', at: '2026-11-18T10:00:00Z' };

describe('rowActions: the retry / skip / hold buttons (lmsCanRetry)', () => {
  const row = (status: string, desired: boolean, v: { statusReason?: string | null; canSkip?: boolean } = {}) =>
    ({ status, desired, statusReason: v.statusReason ?? null, canSkip: v.canSkip ?? false }) as Parameters<typeof rowActions>[0];

  it('retry: the waiting / failed statuses, a skipped row, and nothing staff cannot change', () => {
    for (const s of ['pending', 'no_mapping', 'no_account', 'ambiguous', 'failed']) expect(rowActions(row(s, true), true).retry, s).toBe(true);
    expect(rowActions(row('disabled', true, { statusReason: 'skipped' }), true).retry).toBe(true);
    expect(rowActions(row('disabled', true, { statusReason: 'no_course' }), true).retry).toBe(false);
    expect(rowActions(row('active', true), true).retry).toBe(false);
    expect(rowActions(row('conflict', false), true).retry).toBe(false);
    expect(rowActions(row('removed', false), true).retry).toBe(false);
    expect(rowActions(row('suspended', false), true).retry).toBe(false);
  });

  it('retry: a stuck lifecycle row whose month and LMS disagree (lmsNeedsSync), with the direction it still has to go', () => {
    // unpaid month, the subscription is still live: a remove / suspend to do
    expect(rowActions(row('active', false), true)).toMatchObject({ retry: true, needsSync: 'off' });
    expect(rowActions(row('removing', false), true)).toMatchObject({ retry: true, needsSync: 'off' });
    // paid again, the subscription is suspended / being removed / removed: an unsuspend / create to do
    expect(rowActions(row('suspended', true), true)).toMatchObject({ retry: true, needsSync: 'on' });
    expect(rowActions(row('removing', true), true)).toMatchObject({ retry: true, needsSync: 'on' });
    expect(rowActions(row('removed', true), true)).toMatchObject({ retry: true, needsSync: 'on' });
    expect(rowActions(row('active', true), true).needsSync).toBeNull();
    expect(rowActions(row('failed', true), true).needsSync).toBeNull();
  });

  it('nothing without lms:sync; skip follows the server; the account leads for no_account / ambiguous', () => {
    expect(rowActions(row('failed', true, { canSkip: true }), false)).toMatchObject({ retry: false, skip: false });
    expect(rowActions(row('failed', true, { canSkip: true }), true).skip).toBe(true);
    expect(rowActions(row('removing', false), true).skip).toBe(false);
    expect(rowActions(row('no_account', true), true).accountFirst).toBe(true);
    expect(rowActions(row('ambiguous', true), true).accountFirst).toBe(true);
    expect(rowActions(row('failed', true), true).accountFirst).toBe(false);
  });

  it('«إيقاف مؤقت» / «استئناف» follow the server (canHold / canRelease), only with lms:sync', () => {
    const r = { status: 'active', desired: true, statusReason: null } as const;
    expect(rowActions({ ...r, canHold: true }, true)).toMatchObject({ hold: true, release: false });
    expect(rowActions({ ...r, canRelease: true, hold: HOLD }, true)).toMatchObject({ hold: false, release: true });
    expect(rowActions({ ...r, canHold: true, canRelease: true }, false)).toMatchObject({ hold: false, release: false });
    // older rows / records without the flags: nothing offered
    expect(rowActions(r, true)).toMatchObject({ hold: false, release: false });
  });

  it('a held paid month is suspended / not created on purpose: no retry, no needs-sync line', () => {
    for (const status of ['suspended', 'removed', 'removing'] as const) {
      expect(rowActions({ status, desired: true, statusReason: 'staff_hold', hold: HOLD, canRelease: true }, true), status)
        .toMatchObject({ retry: false, needsSync: null, release: true });
    }
    // the same row without the hold: an unsuspend to do
    expect(rowActions({ status: 'suspended', desired: true, statusReason: 'staff_hold' }, true)).toMatchObject({ retry: true, needsSync: 'on' });
    // an unpaid month of a held course is revoked as usual
    expect(rowActions({ status: 'active', desired: false, statusReason: null, hold: HOLD }, true)).toMatchObject({ retry: true, needsSync: 'off' });
    // the waiting / failed statuses keep their retry
    expect(rowActions({ status: 'failed', desired: true, statusReason: null, hold: HOLD }, true).retry).toBe(true);
  });

  it('inUseStudentIds: the students of a 409 lms_account_in_use, cleaned', () => {
    expect(inUseStudentIds({ studentIds: [7, '9', 7, 0, -1, 'x'] })).toEqual([7, 9]);
    expect(inUseStudentIds({})).toEqual([]);
    expect(inUseStudentIds(undefined)).toEqual([]);
  });
});

describe('rowTransitional: the student tab keeps re-reading while the worker is about to change a row', () => {
  const row = (status: string, desired: boolean, v: { statusReason?: string | null; inDoubt?: boolean; subscriptionId?: number | null; hold?: LmsHold | null } = {}) =>
    ({ status, desired, statusReason: v.statusReason ?? null, inDoubt: v.inDoubt ?? false, subscriptionId: v.subscriptionId ?? null, hold: v.hold ?? null }) as Parameters<
      typeof rowTransitional
    >[0];

  it('a pending create, a removal under way, a write in doubt; settled rows are not', () => {
    expect(rowTransitional(row('pending', true))).toBe(true);
    expect(rowTransitional(row('removing', false, { subscriptionId: 5 }))).toBe(true);
    expect(rowTransitional(row('failed', true, { inDoubt: true }))).toBe(true);
    for (const s of ['active', 'suspended', 'removed', 'failed', 'no_account', 'disabled']) expect(rowTransitional(row(s, true)), s).toBe(false);
  });

  it('«إيقاف مؤقت»: a paid month still live until it is suspended; a held pending month is not created, so it is not waited for', () => {
    expect(rowTransitional(row('active', true, { subscriptionId: 5, hold: HOLD }))).toBe(true);
    expect(rowTransitional(row('removing', true, { subscriptionId: 5, hold: HOLD }))).toBe(true);
    expect(rowTransitional(row('suspended', true, { subscriptionId: 5, statusReason: 'staff_hold', hold: HOLD }))).toBe(false);
    expect(rowTransitional(row('pending', true, { hold: HOLD }))).toBe(false);
    expect(rowTransitional(row('pending', true, { hold: HOLD, inDoubt: true }))).toBe(true);
    // an unpaid month of a held course is revoked as usual
    expect(rowTransitional(row('removing', false, { subscriptionId: 5, hold: HOLD }))).toBe(true);
  });

  it('«استئناف»: a paid month still suspended by the hold until it is active again', () => {
    expect(rowTransitional(row('suspended', true, { subscriptionId: 5, statusReason: 'staff_hold' }))).toBe(true);
    expect(rowTransitional(row('active', true, { subscriptionId: 5 }))).toBe(false);
    // released, but the month is not paid: it stays suspended
    expect(rowTransitional(row('suspended', false, { subscriptionId: 5, statusReason: 'staff_hold' }))).toBe(false);
  });
});

describe('rowLabel: «الشهر · الدورة» in the confirm dialogs', () => {
  it('the month in the UI language, then the course; either may be missing', () => {
    expect(rowLabel({ periodMonth: '2026-11-01', courseName: 'Physics' }, 'en')).toBe('November 2026 · Physics');
    expect(rowLabel({ periodMonth: '2026-11-01', courseName: null }, 'en')).toBe('November 2026');
    expect(rowLabel({ periodMonth: null, courseName: 'Physics' }, 'en')).toBe('Physics');
    expect(rowLabel({ periodMonth: null, courseName: null }, 'en')).toBe('');
    expect(rowLabel({ periodMonth: '2026-01-01', courseName: null }, 'ar-EG')).toContain('يناير');
  });
});
