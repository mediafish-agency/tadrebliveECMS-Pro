/**
 * L-A1 — «إعدادات التعلّم» over HTTP (the real app: TenancyModule + AuthModule + PortalModule + LearningModule; the
 * world's center 1 has learning available, the portal on and learning on): who reads and writes (learning:teach reads,
 * learning:manage writes, never the front desk; a teacher-limited user never manages); the strict body; switching ON
 * needs the OWNER's acceptance of the CURRENT processor addendum (409 learn_processor_notice_required {current}) and the
 * portal OPEN (409 learn_portal_closed); the acceptance is the owner's only and versioned; audit rows; read_only → 402;
 * the usage meters against their limits (default → plan → center through LIMITS_RESOLVER); and a center the platform does
 * not list answers 404 learn_disabled on every route.
 */
import { listLearning, openLearningWorld, platformDb, setLearningEnabled, sql } from './access-world.js';
import { afterAll, describe, expect, it } from 'vitest';
import { LEARNING_PATHS, LEARNING_PROCESSOR_NOTICE, LIMIT_DEFAULTS } from '@ecms/shared';
import { TenantResolver } from '../../src/core/tenancy/tenant-resolver.service.js';
import { LIMITS_RESOLVER, type LimitsResolver } from '../../src/learning/contracts.js';

const w = await openLearningWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const auditRows = async (model: string) => (await w.c1.db.execute(sql`select record_id as "recordId", action, changes from audit_log where model = ${model} order by id`)).rows as { recordId: number; action: string; changes: Record<string, unknown> }[];

describe.skipIf(!w.up)('GET / PUT settings', () => {
  it('a center the platform does not list: 404 learn_disabled on every learning route, whoever asks', async () => {
    for (const [m, p] of [['GET', LEARNING_PATHS.settings], ['PUT', LEARNING_PATHS.settings], ['POST', LEARNING_PATHS.acceptNotice], ['GET', LEARNING_PATHS.usage],
      ['GET', LEARNING_PATHS.courseAccess(1)], ['GET', LEARNING_PATHS.grants], ['GET', LEARNING_PATHS.student(1)]] as const) {
      const r = await w.call(m, p, { center: w.c2, token: await w.staff('owner', w.c2), body: m === 'GET' ? undefined : {} });
      expect(r, `${m} ${p}`).toMatchObject({ status: 404, body: { code: 'learn_disabled' } });
    }
  });

  it('reads: learning:teach (teacher, admin, owner); never the front desk or the accountant; the DTO and its availability', async () => {
    const r = await w.call('GET', LEARNING_PATHS.settings, { token: await w.staff('teacherA') });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      enabled: true, studentSignIn: 'phone_code', guardiansCanStudy: false, allowedStatuses: ['active'], deviceLimit: 2, concurrentStreams: 1,
      watermark: { fields: ['first_name', 'code', 'session', 'time'], opacity: 0.18 }, keepSourceDays: 30, nativeHls: true, resultsToExams: true, completionPct: 90,
      availability: { platform: true, video: false, portalOpen: true, processorAddendum: { current: LEARNING_PROCESSOR_NOTICE.version, accepted: LEARNING_PROCESSOR_NOTICE.version } },
    });
    expect(typeof r.body['updatedAt']).toBe('string');
    for (const u of ['admin', 'owner'] as const) expect((await w.call('GET', LEARNING_PATHS.settings, { token: await w.staff(u) })).status).toBe(200);
    for (const u of ['secretary', 'accountant'] as const) expect((await w.call('GET', LEARNING_PATHS.settings, { token: await w.staff(u) })).status).toBe(403);
    expect((await w.call('GET', LEARNING_PATHS.settings)).status).toBe(401);
    // a staff token of the other center never opens this one
    expect((await w.call('GET', LEARNING_PATHS.settings, { token: await w.staff('owner', w.c2) })).status).toBe(401);
  });

  it('writes: learning:manage only (403 for teachers and the desk); strict and checked like the DB; one audit row with what changed', async () => {
    expect((await w.call('PUT', LEARNING_PATHS.settings, { token: await w.staff('teacherA'), body: { completionPct: 80 } })).status).toBe(403);
    expect((await w.call('PUT', LEARNING_PATHS.settings, { token: await w.staff('secretary'), body: { completionPct: 80 } })).status).toBe(403);
    for (const bad of [{ deviceLimit: 9 }, { completionPct: 40 }, { allowedStatuses: [] }, { allowedStatuses: ['expelled'] }, { studentSignIn: 'sms' },
      { watermark: { fields: ['phone'], opacity: 0.2 } }, { watermark: { fields: ['code'], opacity: 0.5 } }, { keepSourceDays: 400 }, { unknown: true }]) {
      expect((await w.call('PUT', LEARNING_PATHS.settings, { token: await w.staff('admin'), body: bad })).body, JSON.stringify(bad)).toMatchObject({ code: 'validation' });
    }
    const before = (await auditRows('lrn-settings')).length;
    const r = await w.call('PUT', LEARNING_PATHS.settings, {
      token: await w.staff('admin'), body: { guardiansCanStudy: true, completionPct: 80, allowedStatuses: ['active', 'suspended', 'active'], watermark: { fields: ['code'], opacity: 0.2 } },
    });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ guardiansCanStudy: true, completionPct: 80, allowedStatuses: ['active', 'suspended'], watermark: { fields: ['code'], opacity: 0.2 } });
    const rows = await auditRows('lrn-settings');
    expect(rows.length).toBe(before + 1);
    expect(rows.at(-1)!.changes).toEqual({
      guardiansCanStudy: [false, true], completionPct: [90, 80], allowedStatuses: [['active'], ['active', 'suspended']],
      watermark: [{ fields: ['first_name', 'code', 'session', 'time'], opacity: 0.18 }, { fields: ['code'], opacity: 0.2 }],
    });
    // the same values again: nothing written, nothing audited
    await w.call('PUT', LEARNING_PATHS.settings, { token: await w.staff('admin'), body: { guardiansCanStudy: true } });
    expect((await auditRows('lrn-settings')).length).toBe(before + 1);
    await w.call('PUT', LEARNING_PATHS.settings, { token: await w.staff('admin'), body: { guardiansCanStudy: false, completionPct: 90, allowedStatuses: ['active'], watermark: { fields: ['first_name', 'code', 'session', 'time'], opacity: 0.18 } } });
  });

  it('switching ON: the owner\'s acceptance of the CURRENT processor addendum, then the portal open (D3)', async () => {
    const admin = await w.staff('admin');
    const owner = await w.staff('owner');
    expect((await w.call('PUT', LEARNING_PATHS.settings, { token: admin, body: { enabled: false } })).body).toMatchObject({ enabled: false });
    await w.c1.db.execute(sql`update lrn_settings set processor_notice_version = null, processor_notice_accepted_at = null where id = 1`);
    expect(await w.call('PUT', LEARNING_PATHS.settings, { token: admin, body: { enabled: true } }))
      .toMatchObject({ status: 409, body: { code: 'learn_processor_notice_required', details: { current: LEARNING_PROCESSOR_NOTICE.version } } });
    // an older version accepted is not enough
    await w.c1.db.execute(sql`update lrn_settings set processor_notice_version = 0 where id = 1`);
    expect((await w.call('PUT', LEARNING_PATHS.settings, { token: admin, body: { enabled: true } })).body).toMatchObject({ code: 'learn_processor_notice_required' });
    await w.c1.db.execute(sql`update lrn_settings set processor_notice_version = null where id = 1`);
    // the acceptance: the owner only, the current version only
    expect(await w.call('POST', LEARNING_PATHS.acceptNotice, { token: admin, body: { version: LEARNING_PROCESSOR_NOTICE.version } })).toMatchObject({ status: 403, body: { code: 'learn_owner_only' } });
    expect((await w.call('POST', LEARNING_PATHS.acceptNotice, { token: await w.staff('teacherA'), body: { version: 1 } })).status).toBe(403);
    expect(await w.call('POST', LEARNING_PATHS.acceptNotice, { token: owner, body: { version: LEARNING_PROCESSOR_NOTICE.version + 1 } }))
      .toMatchObject({ status: 409, body: { code: 'learn_processor_notice_required', details: { current: LEARNING_PROCESSOR_NOTICE.version } } });
    expect((await w.call('POST', LEARNING_PATHS.acceptNotice, { token: owner, body: { version: 'x' } })).body).toMatchObject({ code: 'validation' });
    const acc = await w.call<{ availability: { processorAddendum: { accepted: number; acceptedAt: string } } }>('POST', LEARNING_PATHS.acceptNotice, { token: owner, body: { version: LEARNING_PROCESSOR_NOTICE.version } });
    expect(acc.status).toBe(200);
    expect(acc.body.availability.processorAddendum.accepted).toBe(LEARNING_PROCESSOR_NOTICE.version);
    const firstAt = acc.body.availability.processorAddendum.acceptedAt;
    // accepting again changes nothing (the first acceptance's time stays)
    const again = await w.call<typeof acc.body>('POST', LEARNING_PATHS.acceptNotice, { token: owner, body: { version: LEARNING_PROCESSOR_NOTICE.version } });
    expect(again.body.availability.processorAddendum.acceptedAt).toBe(firstAt);
    const by = (await w.c1.db.execute(sql`select processor_notice_accepted_by as by from lrn_settings where id = 1`)).rows[0] as { by: number };
    expect(by.by).toBe(w.c1.users.owner);
    // the portal closed: 409 learn_portal_closed
    await w.c1.db.execute(sql`update portal_settings set enabled = false where id = 1`);
    expect(await w.call('PUT', LEARNING_PATHS.settings, { token: admin, body: { enabled: true } })).toMatchObject({ status: 409, body: { code: 'learn_portal_closed' } });
    const closed = await w.call<{ availability: { portalOpen: boolean } }>('GET', LEARNING_PATHS.settings, { token: admin });
    expect(closed.body.availability.portalOpen).toBe(false);
    await w.c1.db.execute(sql`update portal_settings set enabled = true where id = 1`);
    expect((await w.call('PUT', LEARNING_PATHS.settings, { token: admin, body: { enabled: true } })).body).toMatchObject({ enabled: true });
    const audits = await auditRows('lrn-settings');
    expect(audits.some((a) => JSON.stringify(a.changes) === JSON.stringify({ processorNoticeVersion: [null, LEARNING_PROCESSOR_NOTICE.version] }))).toBe(true);
    expect(audits.at(-1)!.changes).toEqual({ enabled: [false, true] });
  });

  it('read_only: staff writes wait for the subscription (402); reads go on', async () => {
    const resolver = w.app.get(TenantResolver);
    await platformDb().execute(sql`update tenants set access = 'read_only' where id = ${w.c1.tenant.id}`);
    resolver.invalidateTenant(w.c1.tenant.id);
    try {
      expect((await w.call('PUT', LEARNING_PATHS.settings, { token: await w.staff('admin'), body: { completionPct: 70 } })).body).toMatchObject({ code: 'subscription_read_only' });
      expect((await w.call('GET', LEARNING_PATHS.settings, { token: await w.staff('admin') })).status).toBe(200);
    } finally {
      await platformDb().execute(sql`update tenants set access = 'full' where id = ${w.c1.tenant.id}`);
      resolver.invalidateTenant(w.c1.tenant.id);
    }
  });

  it('switched off by the platform: the next call is 404 learn_disabled (nothing cached)', async () => {
    await listLearning([]);
    expect((await w.call('GET', LEARNING_PATHS.settings, { token: await w.staff('admin') })).body).toMatchObject({ code: 'learn_disabled' });
    await listLearning([w.c1.tenant.id]);
    expect((await w.call('GET', LEARNING_PATHS.settings, { token: await w.staff('admin') })).status).toBe(200);
    await setLearningEnabled(w.c1, true);
  });
});

describe.skipIf(!w.up)('GET usage', () => {
  it('storage (stored + reserved) and this month\'s meters against their limits: default → plan → center', async () => {
    const limits = w.app.get<LimitsResolver>(LIMITS_RESOLVER);
    await w.c1.db.execute(sql`insert into lrn_media (kind, status, title, stored_bytes, reserved_bytes) values ('pdf', 'ready', 'ملف', 1000, 0), ('pdf', 'uploading', 'ملف 2', 0, 500)`);
    await w.c1.db.execute(sql`insert into lrn_media (kind, status, title, stored_bytes, deleted_at) values ('pdf', 'deleted', 'محذوف', 9999, now())`);
    const day = `${new Date().toISOString().slice(0, 7)}-02`;
    await platformDb().execute(sql`insert into learning_usage_daily (tenant_id, day, egress_bytes, transcode_seconds) values (${w.c1.tenant.id}, ${day}::date, 4096, 125)`);
    await platformDb().execute(sql`insert into learning_usage_daily (tenant_id, day, egress_bytes) values (${w.c1.tenant.id}, '2025-01-01', 1)`);
    const teacher = await w.staff('teacherA');
    const r = await w.call('GET', LEARNING_PATHS.usage, { token: teacher });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      storage: { used: 1000, reserved: 500, limit: LIMIT_DEFAULTS.learningStorageBytes, source: 'default' },
      bandwidth: { used: 4096, limit: LIMIT_DEFAULTS.learningBandwidthBytes, source: 'default' },
      transcodeMinutes: { used: 3, limit: LIMIT_DEFAULTS.learningTranscodeMinutes, source: 'default' },
      queue: { items: 0, etaSec: null },
    });
    // a plan with a storage value, then the center's own override
    const plan = ((await platformDb().execute(sql`insert into plans (code, name, limits) values ('lwplan', '{"ar":"باقة","en":"Plan"}'::jsonb, '{"learningStorageBytes": 2048, "bogus": 5}'::jsonb) returning id`)).rows[0] as { id: number }).id;
    await platformDb().execute(sql`insert into subscriptions (tenant_id, plan_id, billing_mode, state) values (${w.c1.tenant.id}, ${plan}, 'free', 'active')`);
    limits.bump(w.c1.tenant.id);
    expect((await w.call('GET', LEARNING_PATHS.usage, { token: teacher })).body).toMatchObject({ storage: { limit: 2048, source: 'plan' } });
    await platformDb().execute(sql`update tenants set limits = '{"learningStorageBytes": 4096}'::jsonb where id = ${w.c1.tenant.id}`);
    limits.bump(w.c1.tenant.id);
    expect((await w.call('GET', LEARNING_PATHS.usage, { token: teacher })).body).toMatchObject({ storage: { limit: 4096, source: 'center' } });
    expect((await w.call('GET', LEARNING_PATHS.usage, { token: await w.staff('secretary') })).status).toBe(403);
    await platformDb().execute(sql`update tenants set limits = '{}'::jsonb where id = ${w.c1.tenant.id}`);
    await platformDb().execute(sql`delete from subscriptions where tenant_id = ${w.c1.tenant.id}`);
    limits.bump(w.c1.tenant.id);
  });
});
