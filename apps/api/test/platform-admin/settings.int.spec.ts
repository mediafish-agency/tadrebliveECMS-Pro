/**
 * Platform settings and secrets over HTTP (throw-away platform DB; skipped without the local Postgres):
 *  - GET|PUT /api/platform/settings/:key: the key's zod schema on every write (422 with the issue path), the version
 *    check (409 setting_stale), founding_cutoff read-only, an audit row with `{field: [old, new]}`, and the platform
 *    site epoch bumped in the same transaction for the keys the marketing site renders only;
 *  - GET /api/platform/secrets, PUT /api/platform/secrets/:key: write-only (the value is never in a response, an audit
 *    row or the table in clear; it opens only with its own key's AAD), analytics keys only, 503 without a server key.
 */
import { startConsole, type ConsoleHarness } from './console-harness.js';
import { desc, eq } from 'drizzle-orm';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, PLATFORM_SECRET_KEYS, type PlatformSecretStatus, type PlatformSettingDto } from '@ecms/shared';
import { createSecretBox, setSecretBoxForTests } from '../../src/core/crypto/secret-box.js';
import { platformDb } from '../../src/db/platform-db.js';
import { platformAudit, platformSecrets, platformSettings, sitePublications, siteRefreshQueue, siteState, tenants } from '../../src/db/platform.schema.js';
import { SITE_SETTING_KEYS } from '../../src/platform/settings/platform-settings.service.js';
import { platformSecretAad } from '../../src/core/crypto/secret-box.js';
import { recordSitePurges } from '../fakes/fake-site-purge.js';

const h: ConsoleHarness | null = await startConsole();
const KEY = Buffer.alloc(32, 7).toString('base64');

const epoch = async (): Promise<number> => (await platformDb().select().from(siteState).where(eq(siteState.scopeKey, 'platform')))[0]?.epoch ?? 0;
const lastAudit = async () => (await platformDb().select().from(platformAudit).orderBy(desc(platformAudit.id)).limit(1))[0];

afterAll(async () => {
  await h?.close();
}, 60_000);

describe.skipIf(!h)('platform settings (integration)', () => {
  const owner = () => h!.staff.owner.token;
  const get = <K extends string>(key: K) => h!.call<PlatformSettingDto & { code?: string }>('GET', `/api/platform/settings/${key}`, { token: owner() });
  const put = (key: string, body: unknown) =>
    h!.call<PlatformSettingDto & { code?: string; issues?: { path: string; code: string }[]; details?: { version: number } }>('PUT', `/api/platform/settings/${key}`, { token: owner(), body });

  it('reads every key with its version (0002 rows; signup starts off)', async () => {
    const signup = await get('signup');
    expect(signup.status).toBe(200);
    expect(signup.body).toMatchObject({ key: 'signup', value: DEFAULT_PLATFORM_SETTINGS.signup, version: 1 });
    const cutoff = await get('founding_cutoff');
    expect(cutoff.status).toBe(200);
    expect(typeof cutoff.body.value).toBe('string');
    expect((await get('nope')).status).toBe(404);
  });

  it('a stored value that no longer matches its schema reads as the default', async () => {
    await platformDb().update(platformSettings).set({ value: { mode: 'sideways' } }).where(eq(platformSettings.key, 'signup'));
    expect((await get('signup')).body.value).toEqual(DEFAULT_PLATFORM_SETTINGS.signup);
    await platformDb().update(platformSettings).set({ value: DEFAULT_PLATFORM_SETTINGS.signup }).where(eq(platformSettings.key, 'signup'));
  });

  it('validates the value with the key schema (422 with the field path)', async () => {
    const v = (await get('otp')).body.version;
    const noCode = await put('otp', { version: v, value: { ...DEFAULT_PLATFORM_SETTINGS.otp, smsTemplate: { ar: 'رمز التحقق الخاص بك جاهز', en: 'Your code is ready now' } } });
    expect(noCode.status).toBe(422);
    expect(noCode.body.issues).toEqual(expect.arrayContaining([{ path: 'value.smsTemplate.ar', code: 'otp_template_code' }]));
    const badMode = await put('signup', { version: 1, value: { ...DEFAULT_PLATFORM_SETTINGS.signup, mode: 'open' } });
    expect(badMode.status).toBe(422);
    expect(badMode.body.issues?.[0]?.path).toBe('value.mode');
    const badGa = await put('analytics', { version: 1, value: { ...DEFAULT_PLATFORM_SETTINGS.analytics, ga4Id: 'UA-1234' } });
    expect(badGa.status).toBe(422);
    expect((await put('signup', { value: DEFAULT_PLATFORM_SETTINGS.signup })).status).toBe(422); // version missing
    expect((await put('signup', { version: 1, value: DEFAULT_PLATFORM_SETTINGS.signup, extra: 1 })).status).toBe(422);
    const cutoff = await put('founding_cutoff', { version: 1, value: new Date().toISOString() });
    expect(cutoff.status).toBe(403);
    expect(cutoff.body.code).toBe('setting_read_only');
  });

  it('saves with the loaded version, bumps it, audits the change and refuses a stale version', async () => {
    const before = await get('signup');
    const r = await put('signup', { version: before.body.version, value: { mode: 'assisted', hourlyCap: 5, dailyCap: 30 } });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ key: 'signup', value: { mode: 'assisted', hourlyCap: 5, dailyCap: 30 }, version: before.body.version + 1 });
    expect((await get('signup')).body.value).toEqual({ mode: 'assisted', hourlyCap: 5, dailyCap: 30 });
    const audit = await lastAudit();
    expect(audit).toMatchObject({
      action: 'settings.updated', adminId: h!.staff.owner.id,
      details: { key: 'signup', version: before.body.version + 1, changes: { mode: ['off', 'assisted'], dailyCap: [25, 30] } },
    });

    const stale = await put('signup', { version: before.body.version, value: { mode: 'off', hourlyCap: 5, dailyCap: 25 } });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('setting_stale');
    expect(stale.body.details?.version).toBe(before.body.version + 1);
    expect((await get('signup')).body.value).toMatchObject({ mode: 'assisted' });
  });

  it('an unchanged value is a no-op (no version, no audit, no epoch)', async () => {
    const cur = await get('signup');
    const e = await epoch();
    const auditBefore = (await lastAudit())?.id;
    const r = await put('signup', { version: cur.body.version, value: cur.body.value });
    expect(r.status).toBe(200);
    expect(r.body.version).toBe(cur.body.version);
    expect(await epoch()).toBe(e);
    expect((await lastAudit())?.id).toBe(auditBefore);
  });

  it('bumps the platform site epoch for the keys the site renders, never for the others', async () => {
    expect([...SITE_SETTING_KEYS].sort()).toEqual(['analytics', 'brand', 'lifecycle', 'signup']);
    const bump = async (key: string, value: unknown) => {
      const before = await epoch();
      const cur = await get(key);
      const r = await put(key, { version: cur.body.version, value });
      expect(r.status, `${key} ${r.raw}`).toBe(200);
      return (await epoch()) - before;
    };
    expect(await bump('brand', { ...DEFAULT_PLATFORM_SETTINGS.brand, salesWhatsApp: '201001234567' })).toBe(1);
    expect(await bump('analytics', { ...DEFAULT_PLATFORM_SETTINGS.analytics, ga4Id: 'G-ABC1234567', ga4Enabled: true })).toBe(1);
    expect(await bump('lifecycle', { ...DEFAULT_PLATFORM_SETTINGS.lifecycle, trialDays: 21 })).toBe(1);
    expect(await bump('enforcement', 'shadow')).toBe(0);
    expect(await bump('otp', { ...DEFAULT_PLATFORM_SETTINGS.otp, ttlSec: 240 })).toBe(0);
    expect(await bump('billing', { enabled: false, testTenantIds: [1, 2] })).toBe(0);
    expect((await lastAudit())?.details).toMatchObject({ key: 'billing', changes: { testTenantIds: [[], [1, 2]] } });
    expect((await get('enforcement')).body.value).toBe('shadow');
  });

  it('saving `portal` marks the published center sites whose portal availability changed (their header link follows)', async () => {
    const center = async (slug: string, published: boolean) => {
      const [t] = await platformDb().insert(tenants).values({ slug, nameAr: slug, dbName: `ecms_t_${slug}`, status: 'active' }).returning({ id: tenants.id });
      await platformDb().insert(sitePublications).values({ tenantId: t!.id, version: 1, published, payload: {} as never });
      return t!.id;
    };
    const a = await center(`p4mark${Date.now() % 100000}a`, true);
    const b = await center(`p4mark${Date.now() % 100000}b`, true);
    const unpublished = await center(`p4mark${Date.now() % 100000}c`, false);
    const marked = async () => (await platformDb().select({ id: siteRefreshQueue.tenantId, reason: siteRefreshQueue.reason }).from(siteRefreshQueue))
      .filter((r) => [a, b, unpublished].includes(r.id)).map((r) => r.id).sort((x, y) => x - y);
    const save = async (value: { allCenters: boolean; tenantIds: number[] }) => {
      const cur = await get('portal');
      expect((await put('portal', { version: cur.body.version, value })).status).toBe(200);
    };
    await save({ allCenters: false, tenantIds: [a] });
    await expect.poll(marked).toEqual([a]);
    await platformDb().delete(siteRefreshQueue);
    await save({ allCenters: true, tenantIds: [] }); // b and the unpublished one become available: only b has a site
    await expect.poll(marked).toEqual([b]);
    await platformDb().delete(siteRefreshQueue);
    await save({ allCenters: false, tenantIds: [a, b] }); // nobody's availability changes for a and b
    await new Promise((r) => setTimeout(r, 200));
    expect(await marked()).toEqual([]);
    await save({ allCenters: false, tenantIds: [] });
    await expect.poll(marked).toEqual([a, b]);
    await platformDb().delete(siteRefreshQueue);
  });

  it('saving `learning` marks the published center sites whose «التعلّم» availability changed (p9-int: the site\'s `learn` catalog follows)', async () => {
    const center = async (slug: string, published: boolean) => {
      const [t] = await platformDb().insert(tenants).values({ slug, nameAr: slug, dbName: `ecms_t_${slug}`, status: 'active' }).returning({ id: tenants.id });
      await platformDb().insert(sitePublications).values({ tenantId: t!.id, version: 1, published, payload: {} as never });
      return t!.id;
    };
    const a = await center(`l9mark${Date.now() % 100000}a`, true);
    const b = await center(`l9mark${Date.now() % 100000}b`, true);
    const unpublished = await center(`l9mark${Date.now() % 100000}c`, false);
    const marked = async () => (await platformDb().select({ id: siteRefreshQueue.tenantId, reason: siteRefreshQueue.reason }).from(siteRefreshQueue))
      .filter((r) => [a, b, unpublished].includes(r.id)).map((r) => `${r.id}:${r.reason}`).sort();
    const save = async (lists: { allCenters: boolean; tenantIds: number[]; video?: number[] }) => {
      const cur = await get('learning');
      const value = { ...DEFAULT_PLATFORM_SETTINGS.learning, allCenters: lists.allCenters, tenantIds: lists.tenantIds, video: { allCenters: false, tenantIds: lists.video ?? [] } };
      const r = await put('learning', { version: cur.body.version, value });
      expect(r.status, r.raw).toBe(200);
    };
    await platformDb().delete(siteRefreshQueue);
    await save({ allCenters: false, tenantIds: [a] });
    await expect.poll(marked).toEqual([`${a}:learning`]);
    await platformDb().delete(siteRefreshQueue);
    await save({ allCenters: true, tenantIds: [] }); // b and the unpublished one become available: only b has a site
    await expect.poll(marked).toEqual([`${b}:learning`]);
    await platformDb().delete(siteRefreshQueue);
    await save({ allCenters: false, tenantIds: [a, b], video: [a] }); // nobody's availability changes (video is not the catalog's)
    await new Promise((r) => setTimeout(r, 200));
    expect(await marked()).toEqual([]);
    await save({ allCenters: false, tenantIds: [] });
    await expect.poll(marked).toEqual([`${a}:learning`, `${b}:learning`].sort());
    await platformDb().delete(siteRefreshQueue);
  });

  it('a key the site renders sends the renderer purge after the commit (cms/site-purge.ts); the others send none', async () => {
    const site = await recordSitePurges(async () => epoch());
    try {
      const brand = await get('brand');
      const r = await put('brand', { version: brand.body.version, value: { ...brand.body.value as object, supportEmail: 'sales@ecms.test' } });
      expect(r.status).toBe(200);
      await site.waitFor(1);
      expect(site.seen[0]).toEqual({ scope: 'platform', epoch: await epoch(), committedEpoch: await epoch() });
      const otp = await get('otp');
      expect((await put('otp', { version: otp.body.version, value: { ...DEFAULT_PLATFORM_SETTINGS.otp, ttlSec: 200 } })).status).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(site.seen).toHaveLength(1);
    } finally {
      await site.close();
    }
  });

  it('a key without a row reads as its default at version 0, and the first write creates it at version 1', async () => {
    await platformDb().delete(platformSettings).where(eq(platformSettings.key, 'billing'));
    const missing = await get('billing');
    expect(missing.body).toEqual({ key: 'billing', value: DEFAULT_PLATFORM_SETTINGS.billing, version: 0, updatedAt: null });
    expect((await put('billing', { version: 1, value: { enabled: false, testTenantIds: [3] } })).status).toBe(409);
    const first = await put('billing', { version: 0, value: { enabled: false, testTenantIds: [3] } });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ value: { enabled: false, testTenantIds: [3] }, version: 1 });
    expect((await lastAudit())?.details).toMatchObject({ key: 'billing', version: 1, changes: { testTenantIds: [[], [3]] } });
  });

  it('a failed write leaves the value, the version and the epoch untouched', async () => {
    const cur = await get('brand');
    const e = await epoch();
    const r = await put('brand', { version: cur.body.version, value: { ...cur.body.value as object, supportEmail: 'not-an-email' } });
    expect(r.status).toBe(422);
    expect((await get('brand')).body).toEqual(cur.body);
    expect(await epoch()).toBe(e);
  });
});

describe.skipIf(!h)('platform secrets (integration)', () => {
  const VALUE = 'Ga4-Api_Secret-0123456789abcdef';
  const putSecret = (key: string, body: unknown, token = h!.staff.owner.token) =>
    h!.call<PlatformSecretStatus & { code?: string }>('PUT', `/api/platform/secrets/${encodeURIComponent(key)}`, { token, body });

  afterEach(() => setSecretBoxForTests(null));

  it('503 without a server key; nothing stored', async () => {
    setSecretBoxForTests(createSecretBox(null));
    const r = await putSecret('ga4.api_secret', { value: VALUE });
    expect(r.status).toBe(503);
    expect(r.body.code).toBe('secret_server_key_missing');
    expect(await platformDb().select().from(platformSecrets)).toEqual([]);
  });

  it('seals a value with its key AAD, answers only its status, audits without the value', async () => {
    const box = createSecretBox(KEY);
    setSecretBoxForTests(box);
    const r = await putSecret('ga4.api_secret', { value: `  ${VALUE}  ` });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ key: 'ga4.api_secret', set: true, updatedAt: expect.any(String) });
    expect(r.raw).not.toContain(VALUE);

    const [row] = await platformDb().select().from(platformSecrets).where(eq(platformSecrets.key, 'ga4.api_secret'));
    expect(row!.sealed).not.toContain(VALUE);
    expect(row!.sealed.startsWith(`v1.${box.currentKid}.`)).toBe(true);
    expect(row!.kid).toBe(box.currentKid);
    expect(row!.updatedBy).toBe(h!.staff.owner.id);
    expect(box.open(row!.sealed, platformSecretAad('ga4.api_secret')).plain).toBe(VALUE); // trimmed
    expect(() => box.open(row!.sealed, platformSecretAad('meta.capi_token'))).toThrow(); // bound to its key

    const audit = (await platformDb().select().from(platformAudit).orderBy(desc(platformAudit.id)).limit(1))[0];
    expect(audit).toMatchObject({ action: 'secret.set', details: { key: 'ga4.api_secret' } });
    expect(JSON.stringify(audit)).not.toContain(VALUE);

    const list = await h!.call<PlatformSecretStatus[]>('GET', '/api/platform/secrets', { token: h!.staff.owner.token });
    expect(list.status).toBe(200);
    expect(list.body.map((s) => s.key)).toEqual([...PLATFORM_SECRET_KEYS]);
    expect(list.body.find((s) => s.key === 'ga4.api_secret')).toMatchObject({ set: true });
    expect(list.body.find((s) => s.key === 'meta.capi_token')).toEqual({ key: 'meta.capi_token', set: false, updatedAt: null });
    expect(list.raw).not.toContain(VALUE);
    expect(list.raw).not.toContain(row!.sealed);

    // replacing it keeps one row
    expect((await putSecret('ga4.api_secret', { value: `${VALUE}-2` })).status).toBe(200);
    expect(await platformDb().select().from(platformSecrets)).toHaveLength(1);
  });

  it('no endpoint answers a secret: GET on a secret key is not a route, settings never hold one', async () => {
    setSecretBoxForTests(createSecretBox(KEY));
    expect((await h!.call('GET', '/api/platform/secrets/ga4.api_secret', { token: h!.staff.owner.token })).status).toBe(404);
    expect((await h!.call('GET', '/api/platform/settings/ga4.api_secret', { token: h!.staff.owner.token })).status).toBe(404);
  });

  it('refuses the Odoo keys (CLI only), unknown keys, bad values and non-owners', async () => {
    setSecretBoxForTests(createSecretBox(KEY));
    const odoo = await putSecret('odoo.secret', { value: VALUE });
    expect(odoo.status).toBe(403);
    expect(odoo.body.code).toBe('secret_cli_only');
    expect((await putSecret('stripe.key', { value: VALUE })).status).toBe(404);
    for (const value of ['short', 'has a space inside it', 'x'.repeat(1025), 42]) {
      const r = await putSecret('meta.capi_token', { value });
      expect(r.status, String(value).slice(0, 20)).toBe(422);
      expect(r.raw).not.toContain('has a space'); // a rejected value is never echoed
    }
    for (const role of ['sales', 'support', 'accounting', 'content'] as const) {
      expect((await putSecret('meta.capi_token', { value: VALUE }, h!.staff[role].token)).status, role).toBe(403);
      expect((await h!.call('GET', '/api/platform/secrets', { token: h!.staff[role].token })).status, role).toBe(403);
    }
    expect((await platformDb().select().from(platformSecrets).where(eq(platformSecrets.key, 'meta.capi_token')))).toEqual([]);
  });
});
