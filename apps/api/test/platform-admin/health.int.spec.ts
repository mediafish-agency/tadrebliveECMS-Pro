/**
 * GET /api/platform/health «الحالة» over HTTP (throw-away platform DB; skipped without the local Postgres): the
 * provisioning queue, today's OTP sends against the budgets, the renderer (off without the site process; with a
 * stand-in ecms-site its loopback health, the committed epoch, the purges and the open purge alerts), the DB
 * connections of our roles only, the jobs of this process. Roles: console-wide matrix in roles.int.spec.ts.
 */
import { startConsole, type ConsoleHarness } from './console-harness.js';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API, DEFAULT_PLATFORM_SETTINGS, type PlatformHealthDto } from '@ecms/shared';
import { sendSitePurge, setPurgeTargetForTests, sitePurgeStats } from '../../src/cms/site-purge.js';
import { platformDb } from '../../src/db/platform-db.js';
import { opsAlerts, otpChallenges, siteState, tenants } from '../../src/db/platform.schema.js';
import { odooHostOf } from '../../src/platform/admin-actions/health.js';
import { declareJob, recordJobRun, resetJobStatusesForTests } from '../../src/platform/job-status.js';

const h: ConsoleHarness | null = await startConsole();
const stamp = Date.now().toString(36);

afterAll(async () => {
  resetJobStatusesForTests();
  await h?.close();
}, 60_000);

describe('odooHostOf: the Odoo host «التكاملات» shows', () => {
  it('host[:port] only — never the scheme, user-info, path, query or fragment; null when unset or unparsable', () => {
    expect(odooHostOf('https://erp.mediafish.example/lms/api/developer?db=x')).toBe('erp.mediafish.example');
    expect(odooHostOf('https://user:secret@127.0.0.1:8017/json/2/ecms#k')).toBe('127.0.0.1:8017');
    expect(odooHostOf(undefined)).toBeNull();
    expect(odooHostOf('')).toBeNull();
    expect(odooHostOf('not a url')).toBeNull();
  });
});

describe.skipIf(!h)('platform health (integration)', () => {
  const health = (token = h!.staff.support.token) => h!.call<PlatformHealthDto>('GET', API.platform.health, { token });

  beforeAll(async () => {
    await platformDb().insert(tenants).values([
      { slug: `hfail${stamp}`, nameAr: 'مركز تعثر', dbName: `ecms_t_hfail_${stamp}`, status: 'failed', migrationError: 'relation "x" does not exist' },
      { slug: `hprov${stamp}`, nameAr: 'مركز جديد', dbName: `ecms_t_hprov_${stamp}`, status: 'provisioning' },
      { slug: `hok${stamp}`, nameAr: 'مركز يعمل', dbName: `ecms_t_hok_${stamp}`, status: 'active' },
    ]);
    const base = { phoneHash: 'h', codeHmac: 'c', expiresAt: new Date(Date.now() + 300_000) };
    await platformDb().insert(otpChallenges).values([
      { ...base, purpose: 'signup', sendCount: 2, deliveryStatus: 'sent' },
      { ...base, purpose: 'signup', sendCount: 1, deliveryStatus: 'failed' },
      { ...base, purpose: 'find_center', sendCount: 1, deliveryStatus: 'sent', createdAt: new Date(Date.now() - 3 * 86_400_000) }, // not today
    ]);
  });

  it('answers the queue, the OTP use per purpose, delivery, DB connections and jobs (no-store)', async () => {
    resetJobStatusesForTests();
    declareJob('metrics');
    recordJobRun('lifecycle', new Error('boom'));
    const r = await health();
    expect(r.status, r.raw).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    const b = r.body;
    const queue = Object.fromEntries(b.provisioning.map((p) => [p.slug, p]));
    expect(queue[`hfail${stamp}`]).toMatchObject({ status: 'failed', error: 'relation "x" does not exist' });
    expect(queue[`hprov${stamp}`]).toMatchObject({ status: 'provisioning', error: null });
    expect(queue[`hok${stamp}`]).toBeUndefined();
    expect(b.otp).toEqual([
      { purpose: 'signup', sent: 3, budget: DEFAULT_PLATFORM_SETTINGS.otp.budgets.signup, failed: 1 },
      { purpose: 'find_center', sent: 0, budget: DEFAULT_PLATFORM_SETTINGS.otp.budgets.find_center, failed: 0 },
      { purpose: 'portal_login', sent: 0, budget: null, failed: 0 },
      { purpose: 'password_reset', sent: 0, budget: null, failed: 0 },
    ]);
    expect(['off', 'log', 'odoo']).toContain(b.otpDelivery);
    expect('odooHost' in b).toBe(true);
    expect(b.odooHost === null || /^[^/@?#\s]+$/.test(b.odooHost)).toBe(true);
    expect(b.renderer).toBeNull(); // no site process in this test
    expect(b.db).not.toBeNull();
    expect(b.db!.total).toBeGreaterThanOrEqual(1);
    expect(b.db!.max).toBeGreaterThan(0);
    expect(b.jobs).toEqual([
      { name: 'lifecycle', lastRunAt: expect.any(String), ok: false, error: 'boom' },
      { name: 'metrics', lastRunAt: null, ok: true, error: null },
    ]);
    // nothing personal: no phone, no hash, no owner
    expect(r.raw).not.toMatch(/phone|hash|owner/i);
  });

  it('the renderer part: ecms-site\'s loopback health with the site key, the committed epoch, the open purge alerts', async () => {
    const seen: { path: string; key: string | undefined }[] = [];
    const site = createServer((req, res) => {
      seen.push({ path: req.url ?? '', key: req.headers['x-ecms-site-key'] as string | undefined });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ok: true, renderer: 'site', epoch: 7, html: { entries: 12, bytes: 34_567 } }));
    });
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve));
    setPurgeTargetForTests({ url: `http://127.0.0.1:${(site.address() as AddressInfo).port}/__site/purge`, key: 'site-key-for-health' });
    try {
      await platformDb().insert(siteState).values({ scopeKey: 'platform', epoch: 8 }).onConflictDoUpdate({ target: siteState.scopeKey, set: { epoch: 8 } });
      await platformDb().insert(opsAlerts).values({ kind: 'purge_failed', severity: 'warning', subject: 'platform', details: { epoch: 8 } });
      const before = sitePurgeStats().purgesToday;
      expect(await sendSitePurge('platform', 8)).toBe('sent');
      const b = (await health(h!.staff.accounting.token)).body;
      expect(b.renderer).toMatchObject({
        up: true, epoch: 7, committedEpoch: 8, cacheEntries: 12, cacheBytes: 34_567, openAlerts: 1, purgesToday: before + 1, lastPurgeAt: expect.any(String),
      });
      expect(seen).toEqual([{ path: '/__site/purge', key: 'site-key-for-health' }, { path: '/__site/health', key: 'site-key-for-health' }]);
    } finally {
      setPurgeTargetForTests(undefined);
      await new Promise<void>((resolve) => site.close(() => resolve()));
    }
  });

  it('a renderer that does not answer is down, never an error', async () => {
    setPurgeTargetForTests({ url: 'http://127.0.0.1:9/__site/purge', key: 'k' });
    try {
      const r = await health(h!.staff.owner.token);
      expect(r.status).toBe(200);
      expect(r.body.renderer).toMatchObject({ up: false, epoch: null, cacheEntries: null });
    } finally {
      setPurgeTargetForTests(undefined);
    }
  });
});
