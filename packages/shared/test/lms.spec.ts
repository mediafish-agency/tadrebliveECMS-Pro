import { describe, expect, it } from 'vitest';
import {
  ACADEMIC_MONTHS_MAX, LMS_ATTENTION_STATUSES, LMS_ERRORS, LMS_ERROR_CODES, LMS_LIVE_STATUSES, LMS_REQUEST_ERROR_CODES, LMS_RETRYABLE_STATUSES,
  LMS_SKIPPABLE_STATUSES, LMS_STICKY_STATUSES, LMS_SYNC_STATUSES, LMS_SYNC_STATUS_KEYS, LMS_TONE_BADGE, academicMonths, firstOfMonth,
  LMS_STATUS_REASONS, LMS_TIMING, isFirstOfMonth, isLmsSyncStatus, lmsCanRetry, lmsNeedsSync, lmsOpKey, lmsPublicKeyHint, lmsSlotKey,
  parseLmsSlotKey, shiftMonth,
} from '../src/lms.js';
import { MODELS, lmsSubscriptionModel } from '../src/registry/index.js';
import { SEEDED_ROLES, SPECIAL_PERMS, canManageLms, canSeeLms, canSyncLms, hasPerm, type PermUser } from '../src/perms.js';
import { NOTIF_KINDS } from '../src/notifications.js';
import { API } from '../src/routes.js';
import { TID } from '../src/testids.js';

describe('academicMonths', () => {
  it('lists the first of every month from the start month to the end month', () => {
    expect(academicMonths('2026-09-15', '2027-06-10')).toEqual([
      '2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01', '2027-01-01', '2027-02-01', '2027-03-01', '2027-04-01', '2027-05-01', '2027-06-01',
    ]);
    expect(academicMonths('2026-10-01', '2026-10-31')).toEqual(['2026-10-01']);
  });

  it('falls back to September → August of the academic year containing today', () => {
    const autumn = academicMonths(null, null, '2026-10-05');
    expect(autumn).toHaveLength(12);
    expect(autumn[0]).toBe('2026-09-01');
    expect(autumn[11]).toBe('2027-08-01');
    expect(academicMonths(undefined, undefined, '2027-03-20')[0]).toBe('2026-09-01');
    expect(academicMonths(undefined, undefined, '2027-08-31').at(-1)).toBe('2027-08-01');
    expect(academicMonths(undefined, undefined, '2027-09-01')[0]).toBe('2027-09-01');
    // end before start, or garbage: the fallback too
    expect(academicMonths('2027-06-01', '2026-09-01', '2026-10-05')).toEqual(autumn);
    expect(academicMonths('not a date', '', '2026-10-05')).toEqual(autumn);
  });

  it('uses 12 months from a lone start, the 12 months up to a lone end, and caps long ranges', () => {
    const fromStart = academicMonths('2026-02-10', null);
    expect(fromStart[0]).toBe('2026-02-01');
    expect(fromStart).toHaveLength(12);
    const toEnd = academicMonths(null, '2027-06-30');
    expect(toEnd[0]).toBe('2026-07-01');
    expect(toEnd.at(-1)).toBe('2027-06-01');
    expect(academicMonths('2020-01-01', '2030-12-31')).toHaveLength(ACADEMIC_MONTHS_MAX);
  });

  it('month helpers', () => {
    expect(firstOfMonth('2026-12-31')).toBe('2026-12-01');
    expect(firstOfMonth('2026-02')).toBe('2026-02-01');
    expect(firstOfMonth('2026-13-01')).toBeNull();
    expect(firstOfMonth(null)).toBeNull();
    expect(shiftMonth('2026-12-01', 1)).toBe('2027-01-01');
    expect(shiftMonth('2026-01-15', -1)).toBe('2025-12-01');
    expect(shiftMonth('2026-09-01', 23)).toBe('2028-08-01');
    expect(isFirstOfMonth('2026-10-01')).toBe(true);
    expect(isFirstOfMonth('2026-10-02')).toBe(false);
    expect(isFirstOfMonth('2026-00-01')).toBe(false);
  });
});

describe('sync statuses', () => {
  it('every status has formal Arabic and English labels, a hint and a known tone', () => {
    expect(Object.keys(LMS_SYNC_STATUSES)).toEqual([...LMS_SYNC_STATUS_KEYS]);
    for (const key of LMS_SYNC_STATUS_KEYS) {
      const d = LMS_SYNC_STATUSES[key];
      expect(d.label.ar, key).toMatch(/[؀-ۿ]/);
      expect(d.label.en, key).toMatch(/^[A-Z][A-Za-z ]+$/);
      expect(d.hint.ar && d.hint.en, key).toBeTruthy();
      expect(Object.keys(LMS_TONE_BADGE), key).toContain(d.tone);
    }
    expect(LMS_SYNC_STATUSES.active.label.ar).toBe('مشترك');
    expect(LMS_SYNC_STATUSES.no_account.label.ar).toBe('لا يوجد حساب على المنصة');
    expect(LMS_SYNC_STATUSES.removed.label.ar).toBe('أُلغي الاشتراك');
    expect(LMS_SYNC_STATUSES.failed.tone).toBe('danger');
    expect(isLmsSyncStatus('active')).toBe(true);
    expect(isLmsSyncStatus('toString')).toBe(false);
  });

  it('status groups only name known statuses; attention = waiting for staff', () => {
    for (const list of [LMS_ATTENTION_STATUSES, LMS_LIVE_STATUSES, LMS_STICKY_STATUSES, LMS_RETRYABLE_STATUSES, LMS_SKIPPABLE_STATUSES]) {
      for (const s of list) expect(LMS_SYNC_STATUS_KEYS).toContain(s);
    }
    expect([...LMS_ATTENTION_STATUSES]).toEqual(['no_mapping', 'no_account', 'ambiguous', 'failed']);
    // a row that reached the LMS can never be skipped
    for (const s of LMS_STICKY_STATUSES) expect(LMS_SKIPPABLE_STATUSES as readonly string[]).not.toContain(s);
  });

  it('the registry model colours every status option and filters attention', () => {
    const status = lmsSubscriptionModel.fields['status']!;
    expect(status.options!.map((o) => o.value)).toEqual([...LMS_SYNC_STATUS_KEYS]);
    expect(status.options!.every((o) => o.color)).toBe(true);
    expect(MODELS['lms-subscription']).toBe(lmsSubscriptionModel);
    expect(lmsSubscriptionModel.crud).toEqual({ create: false, update: false, delete: false });
    expect(lmsSubscriptionModel.filters!.find((f) => f.key === 'attention')!.domain).toEqual(['status', 'in', [...LMS_ATTENTION_STATUSES]]);
  });
});

describe('staff actions and timing', () => {
  it('lmsCanRetry: the retryable statuses, skipped rows, and live rows whose LMS side differs from the month', () => {
    for (const status of LMS_RETRYABLE_STATUSES.filter((x) => x !== 'disabled')) expect(lmsCanRetry({ status, desired: true }), status).toBe(true);
    expect(lmsCanRetry({ status: 'disabled', statusReason: 'skipped', desired: true })).toBe(true);
    expect(lmsCanRetry({ status: 'disabled', statusReason: 'no_course', desired: true })).toBe(false);
    expect(lmsCanRetry({ status: 'active', desired: true })).toBe(false);
    expect(lmsCanRetry({ status: 'active', desired: false })).toBe(true);
    expect(lmsCanRetry({ status: 'removing', desired: false })).toBe(true);
    expect(lmsCanRetry({ status: 'suspended', desired: true })).toBe(true);
    expect(lmsCanRetry({ status: 'suspended', desired: false })).toBe(false);
    expect(lmsCanRetry({ status: 'conflict', desired: true })).toBe(false);
    expect(lmsNeedsSync({ status: 'removed', desired: true })).toBe(true);
  });

  it('in-doubt windows sit inside the LMS key memory; the new status reasons are bilingual', () => {
    expect(LMS_TIMING.inDoubtConfirmHours).toBeLessThan(LMS_TIMING.inDoubtForgetHours);
    expect(LMS_TIMING.backoffSec.reduce((a, b) => a + b, 0) / 3600).toBeLessThan(LMS_TIMING.inDoubtConfirmHours);
    for (const k of ['in_doubt_expired', 'in_doubt_confirmed', 'not_found_on_lms', 'key_changed', 'lms_rejected', 'account_in_use', 'shared_phone'] as const) {
      expect(LMS_STATUS_REASONS[k].ar && LMS_STATUS_REASONS[k].en, k).toBeTruthy();
    }
  });
});

describe('slot keys, op keys, key hints, errors', () => {
  it('builds and parses the mapping slot', () => {
    expect(lmsSlotKey(3, null)).toBe('g3');
    expect(lmsSlotKey(3, 7)).toBe('g3s7');
    expect(lmsSlotKey(3, 7, 'none')).toBe('none:g3s7');
    expect(lmsSlotKey(3, null, 'none')).toBe('none:g3');
    expect(lmsSlotKey(3, null, 'nomap')).toBe('nomap:g3s0');
    expect(lmsSlotKey(null, null, 'nomap')).toBe('nomap:g0s0');
    for (const [g, s, k] of [[3, null, 'mapped'], [3, 7, 'mapped'], [3, 7, 'none'], [3, null, 'none'], [3, 7, 'nomap'], [3, null, 'nomap']] as const) {
      expect(parseLmsSlotKey(lmsSlotKey(g, s, k))).toEqual({ kind: k, gradeId: g, subjectId: s });
    }
    expect(parseLmsSlotKey('nomap:g3')).toBeNull();
    expect(parseLmsSlotKey('x3')).toBeNull();
  });

  it('op keys are stable per (tenant, row, op_seq) and within the LMS limit', () => {
    expect(lmsOpKey(12, 345, 0)).toBe('ecms-12-345-0');
    expect(lmsOpKey('demo', 2 ** 31 - 1, 2 ** 31 - 1).length).toBeLessThanOrEqual(128);
  });

  it('hints a public key without exposing it', () => {
    expect(lmsPublicKeyHint('pk_lmsdev_abcdefghijklmnop1234')).toBe('pk_lmsdev_…1234');
    expect(lmsPublicKeyHint('  ')).toBeNull();
    expect(lmsPublicKeyHint('pk_lmsdev_ab')).toBe('pk_lmsdev_…');
  });

  it('every error code has an HTTP status that is never the user session’s 401 / 403, and a bilingual message', () => {
    for (const code of [...LMS_ERROR_CODES, ...LMS_REQUEST_ERROR_CODES]) {
      const e = LMS_ERRORS[code];
      expect([401, 403], code).not.toContain(e.status);
      expect(e.message.ar && e.message.en, code).toBeTruthy();
    }
  });
});

describe('permissions, notifications, routes', () => {
  const role = (key: string) => SEEDED_ROLES.find((r) => r.key === key)!.permissions;
  const user = (perms: string[], roles: string[] = ['x'], isOwner = false): PermUser => ({ isOwner, roles, perms });

  it('seeds the LMS permissions to admin, accountant and secretary only', () => {
    expect(SPECIAL_PERMS['lms:manage']!.ar).toBe('إدارة التكامل مع المنصة التعليمية');
    expect(SPECIAL_PERMS['lms:sync']!.ar).toBe('متابعة اشتراكات المنصة');
    for (const p of ['lms:manage', 'lms:sync', 'lms-subscription:read', 'lms-subscription:export']) expect(hasPerm(role('admin'), p), p).toBe(true);
    for (const key of ['accountant', 'secretary']) {
      expect(hasPerm(role(key), 'lms:sync'), key).toBe(true);
      expect(hasPerm(role(key), 'lms-subscription:read'), key).toBe(true);
      expect(hasPerm(role(key), 'lms:manage'), key).toBe(false);
    }
    for (const key of ['teacher', 'assistant']) expect(role(key).filter((p) => p.startsWith('lms')), key).toEqual([]);
  });

  it('never lets a teacher-limited user manage or sync the LMS', () => {
    expect(canManageLms(user(['lms:manage']))).toBe(true);
    expect(canSyncLms(user(['lms:manage']))).toBe(false);
    expect(canSeeLms(user(['lms:sync']))).toBe(true);
    expect(canSyncLms(user(['lms:sync'], ['teacher']))).toBe(false);
    expect(canManageLms(user(['*'], ['teacher']))).toBe(false);
    expect(canManageLms(user([], ['teacher'], true))).toBe(true);
    expect(canSeeLms(null)).toBe(false);
  });

  it('adds the four LMS notification kinds to the system category', () => {
    expect(NOTIF_KINDS['lms.sync_failed']).toEqual({ category: 'system', severity: 'danger', icon: 'cloud-off' });
    expect(NOTIF_KINDS['lms.mapping_missing']).toEqual({ category: 'system', severity: 'warning', icon: 'link-2-off' });
    expect(NOTIF_KINDS['lms.no_account']).toEqual({ category: 'system', severity: 'warning', icon: 'user-x' });
    expect(NOTIF_KINDS['lms.access_revoked']).toEqual({ category: 'system', severity: 'info', icon: 'shield-off' });
  });

  it('builds the LMS routes and test ids', () => {
    expect(API.lms.subscriptionRetry(5)).toBe('/api/lms/subscriptions/5/retry');
    expect(API.lms.subscriptionsRetry).toBe('/api/lms/subscriptions/retry');
    expect(API.lms.studentLookup(9)).toBe('/api/lms/students/9/lookup');
    expect(TID.lms.mapping.cell(3, '2026-10-01')).toBe('lms-cell-3-2026-10');
    expect(TID.lms.mapping.cell(3, '2026-10-01', 7)).toBe('lms-cell-3-2026-10-s7');
    expect(TID.lms.status('active')).toBe('lms-status-active');
  });
});
