/**
 * LMS integration against a real tenant DB and the in-process fake LMS (fake-lms.ts). ONE file on purpose:
 * lms_settings is a singleton every spec on the database shares, and vitest runs files in parallel. The integration is
 * switched off again in afterAll.
 *
 * Part 1 — REST (lms.controller.ts): access, settings (write-only secret, 503 without the server key, production
 * confirmation, instance check), connection test, catalog, mappings, student account and lookup, retry / skip.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { cairoToday, firstOfMonth, shiftMonth } from '@ecms/shared';
import { createSecretBox, setSecretBoxForTests } from '../../src/core/crypto/secret-box.js';
import { testOwner } from '../helpers/tenant-ctx.js';
import { LmsController } from '../../src/modules/lms/lms.controller.js';
import { SettingsService } from '../../src/modules/settings/settings.service.js';
import {
  PUBLIC_KEY, RUN, SECRET, as, asOwner, cleanupStudents, closeAll, db, failure, installFake, mkGrade, mkStudent, mkSubject,
  pool, ready, roleUser, uninstallFake,
} from './lms-fixtures.js';
import type { InProcessFake } from './fake-lms.js';

const api = new LmsController();
const M0 = firstOfMonth(cairoToday())!;
const students: number[] = [];
let fake: InProcessFake;
let gradeId = 0;
let subjectId = 0;

/** Back to a known configuration: test environment, instance 1001, enabled, our keys. */
async function configure(): Promise<void> {
  await pool.query("update lms_settings set paused_reason = null, paused_at = null where id = 1");
  await asOwner(() => api.putSettings({ publicKey: PUBLIC_KEY, secret: SECRET, environment: 'test', instanceId: 1001, enabled: true, syncFromMonth: shiftMonth(M0, -1) }));
}

beforeAll(async () => {
  if (!ready) return;
  fake = installFake();
  gradeId = await mkGrade();
  subjectId = await mkSubject();
});

beforeEach(() => {
  if (ready) fake.lms.reset();
});

afterAll(async () => {
  if (ready) {
    await cleanupStudents(students);
    await pool.query("update lms_settings set enabled = false, paused_reason = null, paused_at = null where id = 1");
    await pool.query('delete from lms_course_map where grade_id = $1', [gradeId]);
    uninstallFake();
  }
  await closeAll();
});

describe.skipIf(!ready)('LMS REST', () => {
  it('teacher-limited users are refused everywhere, even with LMS permissions; lms:sync alone sees no settings', async () => {
    const teacher = roleUser(['teacher'], ['lms:manage', 'lms:sync', 'lms-subscription:read']);
    const calls: (() => Promise<unknown>)[] = [
      () => api.status(), () => api.getSettings(), () => api.putSettings({}), () => api.test({}), () => api.catalog({ refresh: false }),
      () => api.mappings(), () => api.saveMappings({ set: [], clear: [] }), () => api.retryMany({ status: 'attention' }),
      () => api.retry(1, {}), () => api.skip(1), () => api.student(1), () => api.account(1, { accountNumber: null }), () => api.lookup(1, {}),
    ];
    for (const call of calls) {
      expect(await failure(as(teacher, call))).toMatchObject({ status: 403, code: 'forbidden' });
    }
    const secretary = roleUser(['secretary']);
    expect(await failure(as(secretary, () => api.getSettings()))).toMatchObject({ status: 403 });
    expect(await failure(as(secretary, () => api.saveMappings({ set: [], clear: [] })))).toMatchObject({ status: 403 });
    await expect(as(secretary, () => api.status())).resolves.toMatchObject({ environment: expect.any(String) });
  });

  it('without ECMS_SECRET_KEY the settings cannot be saved (503) and the status says so', async () => {
    setSecretBoxForTests(createSecretBox(null));
    try {
      expect(await failure(asOwner(() => api.putSettings({ publicKey: PUBLIC_KEY, secret: SECRET })))).toMatchObject({ status: 503, code: 'lms_server_key_missing' });
      expect((await asOwner(() => api.status())).serverKeyReady).toBe(false);
    } finally {
      fake = installFake();
    }
  });

  it('saves keys write-only: hint and hasSecret back, the secret nowhere (DB, audit, responses, center settings)', async () => {
    await pool.query("update lms_settings set enabled = false, instance_id = null, instance_name = null, environment = 'test', paused_reason = null, sync_from_month = null where id = 1");
    const dto = await asOwner(() => api.putSettings({ publicKey: PUBLIC_KEY, secret: SECRET, environment: 'test' }));
    expect(dto).toMatchObject({ publicKeyHint: 'pk_lmsdev_…abcd', hasSecret: true, enabled: false, serverKeyReady: true });
    expect(JSON.stringify(dto)).not.toContain(SECRET);
    const got = await asOwner(() => api.getSettings());
    expect(JSON.stringify(got)).not.toContain(SECRET);
    expect(JSON.stringify(got)).not.toContain(PUBLIC_KEY);
    const raw = await pool.query<{ secret_enc: string }>('select secret_enc from lms_settings where id = 1');
    expect(raw.rows[0]!.secret_enc).toMatch(/^v1\./);
    expect(raw.rows[0]!.secret_enc).not.toContain(SECRET);
    const auditRow = await pool.query<{ changes: unknown }>("select changes from audit_log where model = 'lms-settings' order by id desc limit 1");
    expect(auditRow.rows[0]!.changes).toMatchObject({ secretChanged: true });
    expect(JSON.stringify(auditRow.rows[0]!.changes)).not.toContain(SECRET);
    const center = await asOwner(() => new SettingsService().getCenter());
    expect(JSON.stringify(center)).not.toContain(SECRET);
    const events = await pool.query('select * from lms_events order by id desc limit 50');
    expect(JSON.stringify(events.rows)).not.toContain(SECRET);
  });

  it('connection test: unsaved values, then the saved ones (remembered); refusals are ok:false', async () => {
    const bad = await asOwner(() => api.test({ secret: 'wrong-secret' }));
    expect(bad).toMatchObject({ ok: false, code: 'lms_auth_failed', instances: [] });
    expect(bad.message?.ar).toContain('المنصة التعليمية');
    const good = await asOwner(() => api.test({}));
    expect(good).toMatchObject({ ok: true, code: 'ok', environment: 'test', instances: [{ id: 1001, name: 'Demo Academy' }, { id: 1002, name: 'Sandbox Campus' }] });
    expect(await asOwner(() => api.getSettings())).toMatchObject({ lastTestOk: true, lastTestCode: 'ok' });
  });

  it('enabling needs an instance among get_instances; production needs confirmation and clears the instance', async () => {
    expect(await failure(asOwner(() => api.putSettings({ enabled: true })))).toMatchObject({ status: 409, code: 'lms_not_configured' });
    expect(await failure(asOwner(() => api.putSettings({ instanceId: 4242, enabled: true })))).toMatchObject({ status: 422, code: 'lms_instance_not_found' });
    const on = await asOwner(() => api.putSettings({ instanceId: 1001, enabled: true }));
    expect(on).toMatchObject({ enabled: true, instanceId: 1001, instanceName: 'Demo Academy', syncFromMonth: M0 });
    expect(await failure(asOwner(() => api.putSettings({ environment: 'production' })))).toMatchObject({ status: 409, code: 'lms_confirm_production' });
    const prod = await asOwner(() => api.putSettings({ environment: 'production', confirmProduction: true }));
    expect(prod).toMatchObject({ environment: 'production', instanceId: null, enabled: false });
    // a wrong secret while enabling is refused before anything is saved
    expect(await failure(asOwner(() => api.putSettings({ environment: 'test', instanceId: 1001, enabled: true, secret: 'wrong-secret' })))).toMatchObject({ status: 422, code: 'lms_auth_failed' });
    expect((await asOwner(() => api.getSettings())).environment).toBe('production');
    await configure();
    expect(await asOwner(() => api.getSettings())).toMatchObject({ environment: 'test', instanceId: 1001, enabled: true, paused: false });
  });

  it('catalog: compact courses with groups and category names, cached', async () => {
    await configure();
    const cat = await asOwner(() => api.catalog({ refresh: true }));
    expect(cat).toMatchObject({ environment: 'test', instanceId: 1001, truncated: false });
    expect(cat.courses.find((c) => c.id === 9003)).toMatchObject({ name: 'Algebra I', shortName: 'ALG101', categoryName: 'Mathematics / Algebra', groups: [{ id: 9503, name: 'Morning Group' }] });
    const calls = fake.lms.callsOf('get_catalog').length;
    await asOwner(() => api.catalog({ refresh: false }));
    expect(fake.lms.callsOf('get_catalog')).toHaveLength(calls);
  });

  it('mappings: validated against the catalog, names snapshotted, cleared again', async () => {
    await configure();
    expect(await failure(asOwner(() => api.saveMappings({ set: [{ gradeId, subjectId: null, periodMonth: M0, courseId: 777 }], clear: [] }))))
      .toMatchObject({ status: 422, code: 'lms_invalid_course' });
    expect(await failure(asOwner(() => api.saveMappings({ set: [{ gradeId, subjectId: null, periodMonth: M0, courseId: 9001 }], clear: [] }))))
      .toMatchObject({ status: 422, code: 'lms_group_required' });
    expect(await failure(asOwner(() => api.saveMappings({ set: [{ gradeId, subjectId: null, periodMonth: M0, courseId: 9002, groupId: 9501 }], clear: [] }))))
      .toMatchObject({ status: 422, code: 'lms_group_required' });
    expect(await failure(asOwner(() => api.saveMappings({ set: [{ gradeId: 987_654, subjectId: null, periodMonth: M0, courseId: null }], clear: [] }))))
      .toMatchObject({ status: 422, code: 'invalid_reference' });
    const r = await asOwner(() => api.saveMappings({
      set: [
        { gradeId, subjectId: null, periodMonth: M0, courseId: 9001, groupId: 9501 },
        { gradeId, subjectId, periodMonth: M0, courseId: null },
      ], clear: [],
    }));
    expect(r).toMatchObject({ saved: 2, cleared: 0, activeUnchanged: 0 });
    const got = await as(roleUser(['secretary']), () => api.mappings());
    const mine = got.mappings.filter((m) => m.gradeId === gradeId);
    expect(mine).toEqual([
      expect.objectContaining({ subjectId: null, periodMonth: M0, courseId: 9001, groupId: 9501, courseName: 'Physics 101', groupName: 'Group A', activeCount: 0 }),
      expect.objectContaining({ subjectId, periodMonth: M0, courseId: null, groupId: null, courseName: null }),
    ]);
    expect(mine[0]!.courseMeta).toMatchObject({ shortName: 'PHY101', hasGroups: true });
    expect(got.grades.some((g) => g.id === gradeId)).toBe(true);
    expect(got.months).toHaveLength(12);
    const c = await asOwner(() => api.saveMappings({ set: [], clear: [{ gradeId, subjectId, periodMonth: M0 }] }));
    expect(c).toMatchObject({ saved: 0, cleared: 1 });
  });

  it('student tab, manual account number (validated, audited) and lookup (nothing stored)', async () => {
    await configure();
    const sid = await mkStudent({ gradeId, phone: '+201000000001', nationalId: '30004181200123' });
    students.push(sid);
    const sec = roleUser(['secretary']);
    expect(await as(sec, () => api.student(sid))).toMatchObject({ studentId: sid, manualAccountNumber: null, auto: null, effective: null, rows: [] });
    expect(await failure(as(sec, () => api.student(987_654_321)))).toMatchObject({ status: 404 });
    const saved = await as(sec, () => api.account(sid, { accountNumber: '10000000001' }));
    expect(saved).toMatchObject({ manualAccountNumber: '10000000001', effective: { accountNumber: '10000000001', source: 'manual' } });
    const audit = await pool.query("select changes from audit_log where model = 'lms-student-account' and record_id = $1", [sid]);
    expect(audit.rows[0]!.changes).toEqual({ manualAccountNumber: [null, '10000000001'] });
    const found = await as(sec, () => api.lookup(sid, {}));
    expect(found.candidates).toEqual([
      { accountNumber: '10000000001', displayName: 'Yara Hassan', educationGrade: 'Grade 10', matchedBy: 'phone', nidMatch: true },
      { accountNumber: '10000000002', displayName: 'Omar Hassan', educationGrade: 'Grade 7', matchedBy: 'phone', nidMatch: null },
    ]);
    expect(found.searched).toEqual([{ identifier: '+201000000001', matchedBy: 'phone', found: 2 }]);
    const byEmail = await as(sec, () => api.lookup(sid, { identifier: 'nour.adel@example.com' }));
    expect(byEmail.candidates.map((c) => c.accountNumber)).toEqual(['10000000003']);
    const acc = await pool.query('select auto_account_number from lms_student_accounts where student_id = $1', [sid]);
    expect(acc.rows[0]!.auto_account_number).toBeNull();
    const cleared = await as(sec, () => api.account(sid, { accountNumber: null }));
    expect(cleared.manualAccountNumber).toBeNull();
  });

  it('retry and skip follow the status rules; an old in-doubt write needs confirmation', async () => {
    await configure();
    const sid = await mkStudent({ gradeId });
    students.push(sid);
    const ins = async (status: string, extra = '') => (await db.execute(sql.raw(`
      insert into lms_subscriptions (student_id, period_month, environment, instance_id, slot_key, status, ${extra ? 'in_doubt, doubt_since, op, op_key,' : ''} desired)
      values (${sid}, '${shiftMonth(M0, -6 - Math.floor(Math.random() * 6))}', 'test', 1001, 'g${gradeId}-${RUN}-${status}${Math.random()}', '${status}', ${extra} true) returning id`))).rows[0] as { id: number };
    const failed = await ins('failed');
    const sec = roleUser(['secretary']);
    expect(await as(sec, () => api.skip(failed.id))).toMatchObject({ status: 'disabled', statusReason: 'skipped', canRetry: true, canSkip: false });
    expect(await as(sec, () => api.retry(failed.id, {}))).toMatchObject({ status: 'pending', statusReason: null, attempts: 0 });
    const active = await ins('active');
    expect(await failure(as(sec, () => api.skip(active.id)))).toMatchObject({ status: 409, code: 'lms_not_retryable' });
    expect(await failure(as(sec, () => api.retry(active.id, {})))).toMatchObject({ status: 409, code: 'lms_not_retryable' });
    const doubt = await ins('pending', `true, now() - interval '21 hours', 'create', 'ecms-x-1-0',`);
    const row = (await as(sec, () => api.student(sid))).rows.find((r) => r.id === doubt.id)!;
    expect(row).toMatchObject({ inDoubt: true, retryNeedsConfirm: true });
    expect(await failure(as(sec, () => api.retry(doubt.id, {})))).toMatchObject({ status: 409, code: 'lms_confirm_in_doubt' });
    const confirmed = await as(sec, () => api.retry(doubt.id, { confirmInDoubt: true }));
    expect(confirmed).toMatchObject({ inDoubt: false, retryNeedsConfirm: false, status: 'pending' });
    const seq = await pool.query('select op_seq from lms_subscriptions where id = $1', [doubt.id]);
    expect(seq.rows[0]!.op_seq).toBe(1);
    const bulk = await as(sec, () => api.retryMany({ ids: [failed.id, active.id] }));
    expect(bulk).toEqual({ queued: 1, skipped: 1 });
    expect(await failure(as(testOwner, () => api.retry(987_654_321, {})))).toMatchObject({ status: 404 });
  });
});
