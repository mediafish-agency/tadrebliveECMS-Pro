/**
 * The wipe engine's RESET (platform/wipe/wipe.service.ts; center-wipe.ts) end to end on the local docker Postgres (5433):
 * a throw-away platform DB, a throw-away center provisioned through TenantsService (`wipe…`, dropped after), the media,
 * learning and import folders and the safety dumps in a temp folder, the REAL pg_dump / pg_restore.
 *  - request: the center becomes `resetting` (the gate answers 503 tenant_resetting), a second request is 409
 *    wipe_in_progress; the job runs: a verified dump (pg_restore --list), the data and the files gone (t<id>/ — another
 *    center's and the platform's kept), WhatsApp and the published site detached, the database rebuilt with the same
 *    owner sign-in (hash), the owner's id above every old id and its token_version above the old highest, the starter
 *    drafts, the domains and the subscription kept, the status back;
 *  - resume: a failure at every step — before `detach` the center is back in its status (the job not resumable); from
 *    `detach` on it stays `resetting` (503 tenant_reset_failed, a critical alert), «استكمال» reaches the same end; a
 *    failure of `finish` leaves the rebuilt center open and is resumable.
 * Skipped when the database is not reachable.
 */
import { createTestPlatformDb, dropTestPlatformDb, TEST_PLATFORM_DB } from '../platform-test-db.js';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TENANT_WIPE_PLAN, TENANT_WIPE_POINT_OF_NO_RETURN, type TenantWipeStep } from '@ecms/shared';

const dirs = vi.hoisted(() => {
  const base = `${process.env['TMPDIR'] ?? '/tmp'}/ecms-wipe-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  process.env['IMPORT_DIR'] = `${base}/imports`;
  return { base };
});

const { TenantResolver } = await import('../../../src/core/tenancy/tenant-resolver.service.js');
const { gateTenant } = await import('../../../src/core/tenancy/tenant-gate.js');
const { LocalLearnStore, setLearnStoreForTests } = await import('../../../src/core/storage/learn-store.js');
const { setLocalMediaRootsForTests, setMediaStorageForTests } = await import('../../../src/core/storage/object-store.js');
const { latestSchemaVersion } = await import('../../../src/db/migrator.js');
const { platformDb, withClient } = await import('../../../src/db/platform-db.js');
const { opsAlerts, platformAudit, saasSubscriptions, sitePublications, tenantDomains, tenants, tenantWipes, waRoutes } = await import('../../../src/db/platform.schema.js');
const { tenantPools } = await import('../../../src/db/tenant-pools.js');
const { setVideoStoreForTests } = await import('../../../src/learning/video/video-store.js');
const { ProvisioningService } = await import('../../../src/platform/provisioning.service.js');
const { TenantsService } = await import('../../../src/platform/tenants.service.js');
const { setSafetyDumpForTests } = await import('../../../src/platform/wipe/safety-dump.js');
const { setWipeFaultForTests, WipeService } = await import('../../../src/platform/wipe/wipe.service.js');

const base = dirs.base;
const FILES = join(base, 'files');
const PRIV = join(base, 'private');
const LEARN = join(base, 'learning');
const DUMPS = join(base, 'dumps');
const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e3)}`;
const SLUG = `wipe${suffix}`;
const PASSWORD_HASH_OF = async (id: number) => ((await centerQ<{ h: string }>(`select password_hash as h from users where id = $1`, [id]))[0]!.h);

const put = (root: string, rel: string) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), 'x');
};

let pool: pg.Pool | null = null;
async function centerQ<T = Record<string, unknown>>(q: string, params: unknown[] = []): Promise<T[]> {
  pool ??= new pg.Pool({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: `ecms_t_${SLUG}`, max: 1 });
  pool.on('error', () => undefined);
  try {
    return (await pool.query(q, params)).rows as T[];
  } finally {
    // the engine drops this database: never keep a connection of ours on it
    await pool.end().catch(() => undefined);
    pool = null;
  }
}

const up = await createTestPlatformDb();

describe.skipIf(!up)('the wipe engine: reset (integration)', () => {
  const resolver = new TenantResolver();
  const wipe = new WipeService(resolver);
  let tenantId = 0;

  const row = async () => (await platformDb().select().from(tenants).where(eq(tenants.id, tenantId)))[0]!;
  const jobs = async () => platformDb().select().from(tenantWipes).where(eq(tenantWipes.tenantId, tenantId)).orderBy(tenantWipes.id);

  /** The center's data and files, before each reset. */
  let round = 0;
  async function fill(): Promise<{ maxUserId: number; ownerId: number; maxTokenVersion: number }> {
    const n = ++round;
    await centerQ(`insert into users (name, login, password_hash, token_version) values ('موظف', '0110000${n}001', 'scrypt$x', 4), ('موظف 2', '0110000${n}002', 'scrypt$x', 9)`);
    await centerQ(`insert into students (code, name_ar) values ('ST-W${n}1', 'طالب 1'), ('ST-W${n}2', 'طالب 2')`);
    await centerQ(`insert into lrn_media (kind, title) values ('pdf', 'ملف')`);
    const [u] = await centerQ<{ max: number; owner: number; tv: number }>(`select max(id)::int as max, (select id from users where is_owner)::int as owner, max(token_version)::int as tv from users`);
    await platformDb().insert(waRoutes).values({ tenantId, hookKey: `hk${suffix}${Math.random().toString(36).slice(2)}`, verifyToken: 'vt' }).onConflictDoNothing();
    await platformDb().insert(sitePublications).values({ tenantId, version: 1, published: true, payload: {} as never }).onConflictDoNothing();
    for (const rel of [`t${tenantId}/ab/1.webp`, `t${tenantId}/lrn/cd/2.svg`, `t${tenantId + 1000}/ab/other.webp`, 'p/ab/platform.webp']) put(FILES, rel);
    put(PRIV, `t${tenantId}/wa/in/a.jpg`);
    put(LEARN, `doc/t${tenantId}/1/x.pdf`);
    put(join(base, 'imports'), `${SLUG}/job/meta.json`);
    return { maxUserId: u!.max, ownerId: u!.owner, maxTokenVersion: u!.tv };
  }

  beforeAll(async () => {
    setMediaStorageForTests('local');
    setLocalMediaRootsForTests({ public: FILES, private: PRIV });
    setLearnStoreForTests(new LocalLearnStore(() => LEARN));
    setVideoStoreForTests(null);
    setSafetyDumpForTests({ dir: DUMPS });
    const svc = new TenantsService(new ProvisioningService(resolver), resolver);
    const r = await svc.create({ slug: SLUG, nameAr: 'مركز الاختبار', nameEn: null, ownerName: 'مالك المركز', ownerPhone: '01012345678', ownerPassword: 'Owner-pw-123' } as never, { wait: true });
    tenantId = r.tenantId;
  }, 120_000);

  afterAll(async () => {
    await wipe.idle();
    setWipeFaultForTests(null);
    await tenantPools().closeAll();
    await withClient(TEST_PLATFORM_DB, 'ecms-test', async (c) => c.query(`DROP DATABASE IF EXISTS ${c.escapeIdentifier(`ecms_t_${SLUG}`)} WITH (FORCE)`)).catch(() => undefined);
    await dropTestPlatformDb();
    setMediaStorageForTests(null);
    setLocalMediaRootsForTests({ public: null, private: null });
    setLearnStoreForTests(null);
    setVideoStoreForTests(undefined);
    setSafetyDumpForTests({ dir: null });
    rmSync(base, { recursive: true, force: true });
  }, 120_000);

  it('resets: dump, data and files gone, the same owner sign-in above every old id, the center back', async () => {
    const before = await fill();
    const hash = await PASSWORD_HASH_OF(before.ownerId);
    const [sub] = await platformDb().select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantId));
    const domains = await platformDb().select().from(tenantDomains).where(eq(tenantDomains.tenantId, tenantId));

    const job = await wipe.request({ tenantId, kind: 'reset', actor: 'admin:1', reason: 'تجربة إعادة التهيئة' });
    expect(job).toMatchObject({ kind: 'reset', state: 'queued', resumable: false });
    expect((await row()).status).toBe('resetting');
    expect(gateTenant(await row(), latestSchemaVersion('tenant'))).toMatchObject({ status: 503, code: 'tenant_resetting' });
    await expect(wipe.request({ tenantId, kind: 'reset', actor: 'admin:1', reason: 'مرة أخرى' })).rejects.toMatchObject({ response: { code: 'wipe_in_progress' } });
    await wipe.idle();

    const [done] = await jobs();
    expect(done).toMatchObject({ state: 'done', error: null });
    expect(done!.steps.map((s) => `${s.step}:${s.state}`)).toEqual(TENANT_WIPE_PLAN.reset.map((s) => `${s}:done`));
    expect(done!.counts).toMatchObject({ students: 2, staff: 2, files: 5 });
    expect(done!.dumpFile).toMatch(new RegExp(`^ecms_t_${SLUG}\\.w${done!.id}\\.\\d{8}T\\d{6}Z\\.dump$`));
    expect(done!.dumpExpiresAt!.getTime() - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
    expect(done!.recheckAt).not.toBeNull();
    const toc = spawnSync('pg_restore', ['--list', join(DUMPS, done!.dumpFile!)], { encoding: 'utf8' });
    expect(toc.status).toBe(0);
    expect(toc.stdout).toContain('TABLE public students');

    const t = await row();
    expect(t).toMatchObject({ status: 'active', migrationError: null, schemaVersion: latestSchemaVersion('tenant') });
    expect(t.settings).not.toHaveProperty('pendingOwner');
    const users = await centerQ<{ id: number; login: string; token_version: number; is_owner: boolean }>(`select id, login, token_version, is_owner from users`);
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ login: '01012345678', is_owner: true, token_version: before.maxTokenVersion + 1 });
    expect(users[0]!.id).toBeGreaterThan(before.maxUserId);
    expect(await PASSWORD_HASH_OF(users[0]!.id)).toBe(hash);
    expect(await centerQ(`select count(*)::int as n from students`)).toEqual([{ n: 0 }]);
    expect(await centerQ(`select count(*)::int as n from lrn_media`)).toEqual([{ n: 0 }]);
    expect((await centerQ<{ n: number }>(`select count(*)::int as n from site_pages`))[0]!.n).toBeGreaterThan(0); // the starter drafts
    expect(await platformDb().select().from(waRoutes).where(eq(waRoutes.tenantId, tenantId))).toEqual([]);
    expect(await platformDb().select().from(sitePublications).where(eq(sitePublications.tenantId, tenantId))).toEqual([]);
    expect(await platformDb().select().from(tenantDomains).where(eq(tenantDomains.tenantId, tenantId))).toEqual(domains);
    expect((await platformDb().select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, tenantId)))[0]).toMatchObject({ id: sub!.id, state: sub!.state, planId: sub!.planId });
    expect(existsSync(join(FILES, `t${tenantId}`))).toBe(false);
    expect(existsSync(join(FILES, `t${tenantId + 1000}/ab/other.webp`))).toBe(true);
    expect(existsSync(join(FILES, 'p/ab/platform.webp'))).toBe(true);
    expect(existsSync(join(PRIV, `t${tenantId}`))).toBe(false);
    expect(existsSync(join(LEARN, `doc/t${tenantId}`))).toBe(false);
    expect(existsSync(join(base, 'imports', SLUG))).toBe(false);
    const audit = (await platformDb().select({ action: platformAudit.action }).from(platformAudit).where(eq(platformAudit.tenantId, tenantId))).map((a) => a.action);
    expect(audit).toEqual(expect.arrayContaining(['tenant.reset_requested', 'tenant.reset_done']));
    expect(readdirSync(DUMPS).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  }, 120_000);

  const steps = TENANT_WIPE_PLAN.reset;
  const noReturn = steps.indexOf(TENANT_WIPE_POINT_OF_NO_RETURN);
  it.each(steps.map((s, i) => [s, i] as [TenantWipeStep, number]))('a failure at %s, then «استكمال»', async (step, i) => {
    await fill();
    setWipeFaultForTests(step);
    await wipe.request({ tenantId, kind: 'reset', actor: 'admin:1', reason: `عطل في ${step}` });
    await wipe.idle();
    const job = (await jobs()).at(-1)!;
    expect(job).toMatchObject({ state: 'failed', step, error: `injected fault at ${step}` });
    const list = await wipe.list(tenantId);
    if (i < noReturn) {
      // nothing destroyed: the center is back, the job is history
      expect(await row()).toMatchObject({ status: 'active', migrationError: null });
      expect((await row()).settings).not.toHaveProperty('pendingOwner');
      expect(list[0]).toMatchObject({ id: job.id, resumable: false });
      expect((await centerQ<{ n: number }>(`select count(*)::int as n from students`))[0]!.n).toBeGreaterThan(0);
      await expect(wipe.resume(tenantId, job.id)).rejects.toMatchObject({ response: { code: 'wipe_not_resumable' } });
      return;
    }
    expect(list[0]).toMatchObject({ id: job.id, resumable: true });
    if (step !== 'finish') {
      expect(await row()).toMatchObject({ status: 'resetting', migrationError: 'reset_failed' });
      expect(gateTenant(await row(), latestSchemaVersion('tenant'))).toMatchObject({ status: 503, code: 'tenant_reset_failed' });
      const [alert] = await platformDb().select().from(opsAlerts).where(and(eq(opsAlerts.kind, 'tenant_wipe_failed'), eq(opsAlerts.subject, `t:${tenantId}`), isNull(opsAlerts.ackedAt)));
      expect(alert).toMatchObject({ severity: 'critical' });
    } else {
      expect(await row()).toMatchObject({ status: 'active' });
    }
    if (step !== 'finish') {
      await expect(wipe.request({ tenantId, kind: 'reset', actor: 'admin:1', reason: 'أثناء العطل' })).rejects.toMatchObject({ response: { code: 'wipe_in_progress' } });
    }
    await wipe.resume(tenantId, job.id);
    await wipe.idle();
    expect((await jobs()).at(-1)).toMatchObject({ id: job.id, state: 'done' });
    expect(await row()).toMatchObject({ status: 'active', migrationError: null });
    expect(await centerQ(`select count(*)::int as n from students`)).toEqual([{ n: 0 }]);
    expect((await centerQ<{ n: number }>(`select count(*)::int as n from users`))[0]!.n).toBe(1);
    expect(await platformDb().select().from(opsAlerts).where(and(eq(opsAlerts.kind, 'tenant_wipe_failed'), eq(opsAlerts.subject, `t:${tenantId}`), isNull(opsAlerts.ackedAt)))).toEqual([]);
  }, 120_000);
});
