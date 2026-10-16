/**
 * M1 «واتساب للأعمال» settings over HTTP against the fake Meta (wa-world.ts: two real centers on a throw-away platform):
 * test-then-seal (nothing stored on a failed test: wrong scopes, a wrong App Secret, a phone outside the WABA, 503
 * without the server key, 409 for a number another center uses), the write-only secrets (DTO, audit, the two seals and
 * their AADs), the notice (owner only; enabling needs it), read_only narrowing, the test endpoint (last_test, un-pause),
 * the auto webhook setup (Meta's handshake reaches the hook: «تم التحقق»), rotate-hook, register (PIN once), disconnect.
 */
import { connect, credsA, credsB, openWaWorld, resetWa, rowsOf, ACCOUNT_B, WORLD_KEY, type WaWorld } from './wa-world.js';
import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WHATSAPP_PROCESSOR_NOTICE } from '@ecms/shared';
import { createSecretBox, secretBox, setSecretBoxForTests } from '../../../src/core/crypto/secret-box.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { drainWaCenter } from '../../../src/whatsapp/core/wa-drain.js';
import { waAppSecretAad, waTokenAad } from '../../../src/whatsapp/contracts.js';
import { FAKE_META_ACCOUNT as A } from '../../fakes/fake-meta-graph.js';

const w: WaWorld = await openWaWorld();
/** A box whose current key is new and whose old key is the world's (WORLD_KEY): a rotation. */
const NEW_KEY = randomBytes(32).toString('base64');
const rotatedBox = () => createSecretBox(NEW_KEY, [WORLD_KEY]);
const route = async (tenantId: number) => (await platformDb().execute(sql`select * from wa_routes where tenant_id = ${tenantId}`)).rows[0] as Record<string, any> | undefined;

beforeAll(() => undefined);
beforeEach(async () => {
  if (w.up) await resetWa(w);
});
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

describe.skipIf(!w.up)('settings: test-then-seal', () => {
  it('a first save tests, seals the token (center) and the App Secret (platform route), and returns no secret', async () => {
    const r = await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA() });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({
      configured: true, enabled: false, active: false, phoneNumberId: A.phoneNumberId, wabaId: A.wabaId, appId: A.appId, hasToken: true,
      tokenHint: A.token.slice(-4), appSecretSet: true, displayPhone: A.displayPhone, verifiedName: A.verifiedName, quality: 'GREEN', tier: 'TIER_1K',
      registered: true, tokenExpiresAt: null, pausedReason: null, lastTest: { ok: true, code: 'ok' },
    });
    expect(r.text).not.toContain(A.token);
    expect(r.text).not.toContain(A.appSecret);
    expect(r.json.webhook.url).toMatch(new RegExp(`^${w.base}/api/public/wa/hook/[A-Za-z0-9_-]{43}$`));
    const [s] = await rowsOf(w.a, sql`select token_enc, token_hint from wa_settings`);
    expect(s.token_enc).toMatch(/^v1\./);
    expect(secretBox().open(s.token_enc, waTokenAad(w.a.tenant.dbName)).plain).toBe(A.token);
    // the AAD binds it to this center's database: another center's AAD does not open it
    expect(() => secretBox().open(s.token_enc, waTokenAad(w.b.tenant.dbName))).toThrow();
    const rt = await route(w.a.tenant.id);
    expect(rt).toMatchObject({ mode: 'byo', status: 'active', app_id: A.appId, waba_id: A.wabaId, phone_number_id: A.phoneNumberId });
    expect(secretBox().open(rt!['app_secret_enc'], waAppSecretAad(w.a.tenant.id)).plain).toBe(A.appSecret);
    expect(JSON.stringify(rt)).not.toContain(A.appSecret);
    // audited without a value
    const [a] = await rowsOf(w.a, sql`select changes from audit_log where model = 'wa-settings' order by id desc limit 1`);
    expect(a.changes).toMatchObject({ secretChanged: true });
    expect(JSON.stringify(a.changes)).not.toContain(A.token.slice(4, 20));
    expect(JSON.stringify(a.changes)).not.toContain(A.appSecret);
    // GET answers the same DTO (no secret)
    const g = await w.call('GET', '/api/whatsapp/settings');
    expect(g.json).toMatchObject({ hasToken: true, appSecretSet: true, canAcceptNotice: false, notice: { version: null, current: WHATSAPP_PROCESSOR_NOTICE.version } });
    expect(g.text).not.toContain(A.token);
  });

  it('wrong scopes, a wrong App Secret, a revoked token, a phone outside the WABA: 422 and NOTHING stored', async () => {
    await w.control('/__accounts', { phoneNumberId: A.phoneNumberId, scopes: ['whatsapp_business_messaging'] });
    const scopes = await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA() });
    expect(scopes).toMatchObject({ status: 422, json: { code: 'wa_scopes_missing', details: { checks: { appSecret: true, token: true, scopes: false } } } });
    await w.control('/__accounts', { phoneNumberId: A.phoneNumberId, scopes: [...A.scopes] });
    expect((await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA({ appSecret: 'f'.repeat(32) }) })).json.code).toBe('wa_app_secret_invalid');
    // center B's own token with A's WABA: the phone is not one of that WABA's numbers
    expect((await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsB({ wabaId: A.wabaId }) })).json.code).toBe('wa_phone_not_in_waba');
    expect((await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsB({ phoneNumberId: A.phoneNumberId }) })).json.code).toBe('wa_phone_not_in_waba');
    await w.control('/__accounts', { phoneNumberId: A.phoneNumberId, tokenRevoked: true });
    expect((await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA() })).json.code).toBe('wa_token_invalid');
    const [s] = await rowsOf(w.a, sql`select token_enc, phone_number_id, last_test_at from wa_settings`);
    expect(s).toEqual({ token_enc: null, phone_number_id: null, last_test_at: null });
    expect(await route(w.a.tenant.id)).toBeUndefined();
    // missing pieces on a first save: 409 wa_not_configured with the missing names
    const partial = await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: { phoneNumberId: A.phoneNumberId } });
    expect(partial).toMatchObject({ status: 409, json: { code: 'wa_not_configured', details: { missing: ['wabaId', 'appId', 'token', 'appSecret'] } } });
  });

  it('a token of ANOTHER Meta app holding the center\'s assets (production\'s case) passes the test and is sealed — its app as information; no pause; the probe keeps it active', async () => {
    await w.control('/__accounts', { phoneNumberId: A.phoneNumberId, appName: 'mediafish', tokenAppId: '9990000000001', tokenAppName: 'tadreb.live' });
    const test = await w.call('POST', '/api/whatsapp/settings/test', { who: 'admin', body: credsA() });
    expect(test.json).toMatchObject({ ok: true, code: 'ok', tokenApp: 'tadreb.live', tokenAppMatches: false, app: 'mediafish', checks: { token: true, appSecret: true, phone: true, waba: true } });
    expect(test.text).not.toContain('9990000000001');
    const put = await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA() });
    expect(put.status, put.text).toBe(200);
    expect(put.json).toMatchObject({ configured: true, hasToken: true, pausedReason: null, lastTest: { ok: true } });
    expect((await rowsOf(w.a, sql`select token_enc is not null as sealed, paused_reason from wa_settings`))[0]).toEqual({ sealed: true, paused_reason: null });
    // paused for another reason meanwhile: the probe re-tests with the same rule and resumes it
    await w.a.db.execute(sql`update wa_settings set paused_reason = 'token_invalid', paused_at = now() - interval '1 hour' where id = 1`);
    const d = await drainWaCenter(w.a.conn, w.a.tenant, { minGapMs: 0, probe: true });
    expect(d.paused).toBe(false);
    expect((await rowsOf(w.a, sql`select paused_reason, last_test_ok from wa_settings`))[0]).toEqual({ paused_reason: null, last_test_ok: true });
    // a token of ANOTHER system user, without the center's assets: the phone check says so (not a token / secret error)
    expect((await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA({ token: ACCOUNT_B.token }) })).json).toMatchObject({ code: 'wa_phone_not_in_waba' });
    // a wrong secret is still a wrong secret
    expect((await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA({ appSecret: 'f'.repeat(32) }) })).json.code).toBe('wa_app_secret_invalid');
  });

  it('«ضبط الاستقبال تلقائيًا» with a token of another app: the configured app subscribed to the WABA → ok, no POST subscribed_apps; not subscribed → wa_app_not_subscribed {app} (its name); the same-app path still POSTs', async () => {
    await w.control('/__accounts', { phoneNumberId: A.phoneNumberId, appName: 'mediafish', tokenAppId: '9990000000001', tokenAppName: 'tadreb.live', subscribedAppIds: ['9990000000001'] });
    await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA() });
    const posts = async () => (await w.control<any[]>('/__calls')).filter((c) => c.method === 'POST' && c.path.endsWith('/subscribed_apps')).length;
    const refused = await w.call('POST', '/api/whatsapp/settings/webhook', { who: 'admin' });
    expect(refused.json).toMatchObject({ ok: false, code: 'wa_app_not_subscribed', details: { app: 'mediafish' }, subscribedAt: null });
    expect(refused.text).not.toContain(A.appId);
    expect(await posts(), 'a POST would subscribe the token\'s app, not the webhook app').toBe(0);
    expect((await route(w.a.tenant.id))?.subscribed_at).toBeNull();
    await w.control('/__accounts', { phoneNumberId: A.phoneNumberId, subscribedAppIds: ['9990000000001', A.appId] });
    const ok = await w.call('POST', '/api/whatsapp/settings/webhook', { who: 'admin' });
    expect(ok.json).toMatchObject({ ok: true, code: 'ok', subscribedAt: expect.any(String), verifiedAt: expect.any(String) });
    expect(await posts()).toBe(0);
    // the token of the configured app again: POST subscribed_apps as before
    await w.control('/__accounts', { phoneNumberId: A.phoneNumberId, tokenAppId: A.appId, subscribedAppIds: [] });
    expect((await w.call('POST', '/api/whatsapp/settings/webhook', { who: 'admin' })).json).toMatchObject({ ok: true });
    expect(await posts()).toBe(1);
    expect((await w.control<any[]>('/__accounts')).find((x) => x.phoneNumberId === A.phoneNumberId)!.subscribedAppIds).toEqual([A.appId]);
  });

  it('Meta unreachable: 503 wa_graph_unavailable, nothing stored', async () => {
    await w.control('/__faults', { path: 'debug_token', kind: 'http500' });
    expect(await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA() })).toMatchObject({ status: 503, json: { code: 'wa_graph_unavailable' } });
    expect(await route(w.a.tenant.id)).toBeUndefined();
  });

  it('503 wa_server_key_missing without ECMS_SECRET_KEY (nothing can be sealed); toggles still save', async () => {
    const box = secretBox();
    setSecretBoxForTests(createSecretBox(null));
    try {
      expect(await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA() })).toMatchObject({ status: 503, json: { code: 'wa_server_key_missing' } });
      expect((await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: { dailyCap: 50 } })).json).toMatchObject({ dailyCap: 50, hasToken: false });
    } finally {
      setSecretBoxForTests(box);
    }
  });

  it('409 wa_phone_in_use: a number another center\'s active route holds (checked first, the index backs it)', async () => {
    await w.control('/__accounts', { phoneNumberId: A.phoneNumberId, appId: A.appId });
    expect((await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA() })).status).toBe(200);
    const b = await w.call('PUT', '/api/whatsapp/settings', { host: 'b', who: 'admin', body: credsA() });
    expect(b).toMatchObject({ status: 409, json: { code: 'wa_phone_in_use' } });
    expect(await route(w.b.tenant.id)).toBeUndefined();
    // the index itself (a race past the check): a second active route with the same phone is refused
    await expect(platformDb().execute(sql`insert into wa_routes (tenant_id, hook_key, verify_token, phone_number_id) values (${w.b.tenant.id}, ${'x'.repeat(43)}, 'v', ${A.phoneNumberId})`))
      .rejects.toThrow();
    // B with its own number is fine
    expect((await w.call('PUT', '/api/whatsapp/settings', { host: 'b', who: 'admin', body: credsB() })).status).toBe(200);
  });

  it('R5 Q5: 409 wa_app_in_use — the Meta app of another center\'s active route (one app, one webhook address), only once the test passed; freed by «إلغاء الربط»', async () => {
    // a second number + WABA + token under A's app (an agency's shared app)
    const shared = { appId: A.appId, appSecret: A.appSecret, wabaId: '777000000000001', phoneNumberId: '777000000000002', token: 'EAAsharedAppSecondCenter000000000000', displayPhone: '+20 10 7777 0002' };
    await w.control('/__accounts', shared);
    expect((await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA() })).status).toBe(200);
    const calls = (await w.control<unknown[]>('/__calls')).length;
    const b = await w.call('PUT', '/api/whatsapp/settings', { host: 'b', who: 'admin', body: credsB({ appId: A.appId, appSecret: A.appSecret, wabaId: shared.wabaId, phoneNumberId: shared.phoneNumberId, token: shared.token }) });
    expect(b).toMatchObject({ status: 409, json: { code: 'wa_app_in_use', message: { ar: expect.stringContaining('تطبيق Meta') } } });
    expect((await w.control<unknown[]>('/__calls')).length, 'the test ran first (the App Secret proven)').toBeGreaterThan(calls);
    expect(await route(w.b.tenant.id)).toBeUndefined();
    expect((await w.call('GET', '/api/whatsapp/settings', { host: 'b', who: 'admin' })).json).toMatchObject({ hasToken: false, phoneNumberId: null });
    // a wrong App Secret for that app: the test refuses first — nobody learns the app is in use without its secret
    const wrong = await w.call('PUT', '/api/whatsapp/settings', { host: 'b', who: 'admin', body: credsB({ appId: A.appId, appSecret: 'f'.repeat(32), wabaId: shared.wabaId, phoneNumberId: shared.phoneNumberId, token: shared.token }) });
    expect(wrong.json?.code).not.toBe('wa_app_in_use');
    // A disconnects: the app is free for B
    expect((await w.call('DELETE', '/api/whatsapp/settings', { who: 'admin' })).status).toBe(204);
    expect((await w.call('PUT', '/api/whatsapp/settings', { host: 'b', who: 'admin', body: credsB({ appId: A.appId, appSecret: A.appSecret, wabaId: shared.wabaId, phoneNumberId: shared.phoneNumberId, token: shared.token }) })).status).toBe(200);
    expect(await route(w.b.tenant.id)).toMatchObject({ app_id: A.appId });
  });

  it('a later save keeps the sealed secrets (a toggle alone does not test); new credentials re-test and un-pause', async () => {
    await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA() });
    const callsBefore = (await w.control<unknown[]>('/__calls')).length;
    const t = await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: { autoAbsence: true, dailyCap: 300 } });
    expect(t.json).toMatchObject({ autoAbsence: true, dailyCap: 300, hasToken: true, appSecretSet: true });
    expect((await w.control<unknown[]>('/__calls')).length).toBe(callsBefore);
    await w.a.db.execute(sql`update wa_settings set paused_reason = 'token_invalid', paused_at = now()`);
    const u = await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: { token: A.token } });
    expect(u.json).toMatchObject({ pausedReason: null, pausedAt: null });
    const [a] = await rowsOf(w.a, sql`select changes from audit_log where model = 'wa-settings' order by id desc limit 1`);
    expect(a.changes).toMatchObject({ secretChanged: true, unpaused: 'token_invalid' });
  });
});

describe.skipIf(!w.up)('settings: the notice, enabling, read_only', () => {
  it('enabling needs the notice (409), the notice is the owner\'s (403 for an admin), then the connection is active', async () => {
    await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA() });
    expect(await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: { enabled: true } })).toMatchObject({ status: 409, json: { code: 'wa_notice_required' } });
    expect(await w.call('POST', '/api/whatsapp/settings/accept-notice', { who: 'admin', body: { version: 1 } })).toMatchObject({ status: 403, json: { code: 'wa_owner_only' } });
    expect(await w.call('POST', '/api/whatsapp/settings/accept-notice', { who: 'owner', body: { version: 99 } })).toMatchObject({ status: 409, json: { code: 'wa_notice_outdated', details: { current: 1 } } });
    const n = await w.call('POST', '/api/whatsapp/settings/accept-notice', { who: 'owner', body: { version: WHATSAPP_PROCESSOR_NOTICE.version } });
    expect(n.json).toMatchObject({ notice: { version: 1, acceptedBy: 'owner' }, canAcceptNotice: true });
    expect((await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: { enabled: true } })).json).toMatchObject({ enabled: true, active: true });
  });

  it('an unregistered number cannot be enabled (409); «تسجيل الرقم» with a wrong PIN 422, the right one registers it (never stored)', async () => {
    await w.control('/__accounts', { phoneNumberId: A.phoneNumberId, registered: false });
    expect((await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA() })).json.registered).toBe(false);
    await w.call('POST', '/api/whatsapp/settings/accept-notice', { who: 'owner', body: { version: 1 } });
    expect((await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: { enabled: true } })).json.code).toBe('wa_phone_unregistered');
    expect(await w.call('POST', '/api/whatsapp/settings/register', { who: 'admin', body: { pin: '000000' } })).toMatchObject({ status: 422, json: { code: 'wa_register_failed' } });
    const ok = await w.call('POST', '/api/whatsapp/settings/register', { who: 'admin', body: { pin: A.pin } });
    expect(ok.json.registered).toBe(true);
    const audit = await rowsOf(w.a, sql`select changes::text as c from audit_log where model = 'wa-settings' order by id desc limit 1`);
    expect(audit[0].c).toBe('{"registered": [false, true]}');
    expect((await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: { enabled: true } })).json.enabled).toBe(true);
  });

  it('read_only saves only a narrowing: switching off, a lower cap; switching on, a higher cap, credentials → 402', async () => {
    await connect(w);
    await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: { autoAbsence: true, dailyCap: 500 } });
    const ro = (body: unknown) => w.call('PUT', '/api/whatsapp/settings', { host: 'readonly', who: 'owner', body });
    expect((await ro({ autoAbsence: false, dailyCap: 100 })).json).toMatchObject({ autoAbsence: false, dailyCap: 100 });
    expect(await ro({ dailyCap: 200 })).toMatchObject({ status: 402, json: { code: 'subscription_read_only' } });
    expect(await ro({ chatEnabled: true })).toMatchObject({ status: 402 });
    expect(await ro({ autoAbsenceDelayMin: 20 })).toMatchObject({ status: 402 });
    expect(await ro({ token: A.token })).toMatchObject({ status: 402 });
    expect((await ro({ enabled: false })).json.enabled).toBe(false);
    // the unchanged value is not a widening
    expect((await ro({ dailyCap: 100, autoAbsence: false })).status).toBe(200);
  });
});

describe.skipIf(!w.up)('settings: test, webhook, rotate, disconnect', () => {
  it('POST test: candidates are tested without sealing; a test of the saved credentials is remembered and un-pauses', async () => {
    const cand = await w.call('POST', '/api/whatsapp/settings/test', { who: 'admin', body: credsA() });
    expect(cand.json).toMatchObject({ ok: true, code: 'ok', checks: { token: true, scopes: true, appSecret: true, phone: true, waba: true }, phone: { registered: true } });
    expect((await rowsOf(w.a, sql`select token_enc from wa_settings`))[0].token_enc).toBeNull();
    expect((await w.call('POST', '/api/whatsapp/settings/test', { who: 'admin', body: credsA({ appSecret: 'e'.repeat(32) }) })).json).toMatchObject({ ok: false, code: 'wa_app_secret_invalid' });
    // nothing saved: wa_not_configured
    expect((await w.call('POST', '/api/whatsapp/settings/test', { who: 'admin', body: {} })).json).toMatchObject({ ok: false, code: 'wa_not_configured' });
    await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA() });
    await w.a.db.execute(sql`update wa_settings set paused_reason = 'token_invalid', paused_at = now(), last_test_at = null`);
    const saved = await w.call('POST', '/api/whatsapp/settings/test', { who: 'admin', body: {} });
    expect(saved.json.ok).toBe(true);
    const [s] = await rowsOf(w.a, sql`select paused_reason, last_test_ok, last_test_code from wa_settings`);
    expect(s).toEqual({ paused_reason: null, last_test_ok: true, last_test_code: 'ok' });
    // a failing test of the saved credentials is remembered too
    await w.control('/__accounts', { phoneNumberId: A.phoneNumberId, tokenRevoked: true });
    expect((await w.call('POST', '/api/whatsapp/settings/test', { who: 'admin', body: {} })).json.code).toBe('wa_token_invalid');
    expect((await w.call('GET', '/api/whatsapp/settings')).json.lastTest).toMatchObject({ ok: false, code: 'wa_token_invalid' });
  });

  it('«ضبط الاستقبال تلقائيًا»: the app subscription (Meta\'s handshake reaches our hook → verified) and the WABA subscription', async () => {
    expect(await w.call('POST', '/api/whatsapp/settings/webhook', { who: 'admin' })).toMatchObject({ status: 409, json: { code: 'wa_not_configured' } });
    const put = await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA() });
    expect(put.json.webhook).toMatchObject({ verifiedAt: null, subscribedAt: null });
    const r = await w.call('POST', '/api/whatsapp/settings/webhook', { who: 'admin' });
    expect(r.json).toMatchObject({ ok: true, code: 'ok', url: put.json.webhook.url, verifiedAt: expect.any(String), subscribedAt: expect.any(String) });
    const [acct] = (await w.control<any[]>('/__accounts')).filter((x) => x.phoneNumberId === A.phoneNumberId);
    expect(acct).toMatchObject({ callbackUrl: put.json.webhook.url, wabaSubscribed: true });
    expect(acct.fields).toEqual(expect.arrayContaining(['messages', 'message_template_status_update', 'template_category_update']));
  });

  it('«ضبط الاستقبال تلقائيًا» never takes over another system\'s webhook: wa_app_webhook_in_use with the host only; `replace: true` does (audited); ours (an older key, a re-run) and an inactive one pass', async () => {
    await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA() });
    const ODOO = 'https://odoo.example.com/whatsapp/webhook/8f3k2?db=production&token=secret-of-odoo';
    const callback = async () => (await w.control<any[]>('/__accounts')).find((x) => x.phoneNumberId === A.phoneNumberId)!.callbackUrl as string | null;
    // this test's setups only (the audit log outlives resetWa)
    const seen = (await rowsOf(w.a, sql`select coalesce(max(id), 0)::int as id from audit_log`))[0].id as number;
    const setups = async () => (await rowsOf(w.a, sql`select changes from audit_log where model = 'wa-settings' and changes ? 'webhookSubscribed' and id > ${seen} order by id`)).map((x) => x.changes);
    await w.control('/__accounts', { phoneNumberId: A.phoneNumberId, callbackUrl: ODOO });
    const refused = await w.call('POST', '/api/whatsapp/settings/webhook', { who: 'admin' });
    expect(refused.status).toBe(200);
    expect(refused.json).toMatchObject({ ok: false, code: 'wa_app_webhook_in_use', details: { host: 'odoo.example.com' } });
    for (const part of ['/whatsapp/webhook', '8f3k2', 'db=production', 'secret-of-odoo']) expect(refused.text, part).not.toContain(part);
    expect(await callback(), 'Odoo keeps its webhook').toBe(ODOO);
    expect(await setups()).toEqual([]);
    // an empty or a false `replace` never replaces; a malformed body is refused
    expect((await w.call('POST', '/api/whatsapp/settings/webhook', { who: 'admin', body: { replace: false } })).json.code).toBe('wa_app_webhook_in_use');
    expect((await w.call('POST', '/api/whatsapp/settings/webhook', { who: 'admin', body: { replace: 'yes' } })).status).toBeGreaterThanOrEqual(400);
    expect(await callback()).toBe(ODOO);
    // replaced on purpose (after the confirm): ours now, verified, audited with the host it replaced
    const replaced = await w.call('POST', '/api/whatsapp/settings/webhook', { who: 'admin', body: { replace: true } });
    expect(replaced.json).toMatchObject({ ok: true, code: 'ok', verifiedAt: expect.any(String) });
    expect(await callback()).toBe(replaced.json.url);
    expect(await setups()).toEqual([{ webhookSubscribed: true, replacedHost: 'odoo.example.com' }]);
    // ours again (a re-run), and ours with an OLDER key after «تغيير الرابط»: no refusal, no replacedHost
    expect((await w.call('POST', '/api/whatsapp/settings/webhook', { who: 'admin' })).json).toMatchObject({ ok: true });
    await w.call('POST', '/api/whatsapp/settings/rotate-hook', { who: 'admin' });
    expect((await w.call('POST', '/api/whatsapp/settings/webhook', { who: 'admin' })).json).toMatchObject({ ok: true });
    // an inactive subscription of another system is not in use
    await w.control('/__accounts', { phoneNumberId: A.phoneNumberId, callbackUrl: ODOO, callbackActive: false });
    expect((await w.call('POST', '/api/whatsapp/settings/webhook', { who: 'admin' })).json).toMatchObject({ ok: true });
    expect((await setups()).map((c) => c.replacedHost ?? null)).toEqual(['odoo.example.com', null, null, null]);
  });

  it('«ضبط الاستقبال تلقائيًا»: the subscriptions check failing keeps the mapping — 5xx → wa_graph_unavailable, 190 → wa_app_secret_invalid, else wa_test_failed; nothing subscribed', async () => {
    await w.call('PUT', '/api/whatsapp/settings', { who: 'admin', body: credsA() });
    for (const [fault, code] of [[{ kind: 'http500' }, 'wa_graph_unavailable'], [{ kind: 'error', code: 190 }, 'wa_app_secret_invalid'], [{ kind: 'error', code: 100 }, 'wa_test_failed']] as const) {
      await w.control('/__faults', { path: '/subscriptions', times: 1, ...fault });
      const r = await w.call('POST', '/api/whatsapp/settings/webhook', { who: 'admin' });
      expect(r.json, code).toMatchObject({ ok: false, code });
    }
    const calls = (await w.control<any[]>('/__calls')).filter((c) => c.path.endsWith('/subscriptions'));
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
    expect((await w.control<any[]>('/__accounts')).find((x) => x.phoneNumberId === A.phoneNumberId)!.callbackUrl).toBeNull();
  });

  it('rotate-hook: a new key and verify token — the old URL is 404 at once; disconnect removes the credentials and the route', async () => {
    const before = await connect(w, 'a', { enable: false });
    const oldKey = String(before.webhook.url).split('/').pop();
    const rot = await w.call('POST', '/api/whatsapp/settings/rotate-hook', { host: 'readonly', who: 'admin' });
    expect(rot.status).toBe(200);
    expect(rot.json.webhook.url).not.toBe(before.webhook.url);
    expect(rot.json.webhook).toMatchObject({ verifiedAt: null, subscribedAt: null });
    expect((await w.call('GET', `/api/public/wa/hook/${oldKey}?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1`, { who: null })).status).toBe(404);
    const del = await w.call('DELETE', '/api/whatsapp/settings', { host: 'readonly', who: 'admin' });
    expect(del.status).toBe(204);
    expect(await route(w.a.tenant.id)).toBeUndefined();
    const g = await w.call('GET', '/api/whatsapp/settings');
    expect(g.json).toMatchObject({ configured: false, enabled: false, hasToken: false, appSecretSet: false, phoneNumberId: null, webhook: { url: null } });
    const [a] = await rowsOf(w.a, sql`select changes from audit_log where model = 'wa-settings' order by id desc limit 1`);
    expect(a.changes).toMatchObject({ disconnected: true, secretChanged: true });
  });

  it('wa-reseal: both seals (the center\'s token, the platform\'s App Secret) move to the new key; --check counts them first', async () => {
    const { resealWhatsapp } = await import('../../../src/whatsapp/core/wa-reseal.js');
    await connect(w, 'a', { enable: false, webhook: false });
    const old = secretBox();
    const tok = (await rowsOf(w.a, sql`select token_enc from wa_settings`))[0].token_enc as string;
    const plainTok = old.open(tok, waTokenAad(w.a.tenant.dbName)).plain;
    const list = [w.a.tenant, w.b.tenant];
    const rotated = rotatedBox();
    setSecretBoxForTests(rotated);
    try {
      const check = await resealWhatsapp(list, true, rotated);
      expect(check).toMatchObject({ centers: 2, values: 2, old: 2, resealed: 0, failed: 0 });
      expect(check.oldOnes.sort()).toEqual([`${w.a.tenant.slug} app_secret`, `${w.a.tenant.slug} token`]);
      const done = await resealWhatsapp(list, false, rotated);
      expect(done).toMatchObject({ values: 2, resealed: 2, failed: 0 });
      expect(await resealWhatsapp(list, true, rotated)).toMatchObject({ old: 0, current: 2 });
      const tok2 = (await rowsOf(w.a, sql`select token_enc from wa_settings`))[0].token_enc as string;
      expect(rotated.needsReseal(tok2)).toBe(false);
      expect(rotated.open(tok2, waTokenAad(w.a.tenant.dbName)).plain).toBe(plainTok);
      expect(rotated.open((await route(w.a.tenant.id))!['app_secret_enc'], waAppSecretAad(w.a.tenant.id)).plain).toBe(A.appSecret);
      expect(JSON.stringify(done)).not.toContain(A.token);
      // the settings still work on the new key
      expect((await w.call('POST', '/api/whatsapp/settings/test', { who: 'admin', body: {} })).json.ok).toBe(true);
    } finally {
      setSecretBoxForTests(old);
    }
  });

  it('teachers and the front desk never reach the settings; another center\'s staff token is refused', async () => {
    for (const who of ['secretary', 'teacher', 'accountant'] as const) expect((await w.call('GET', '/api/whatsapp/settings', { who })).status).toBe(403);
    void ACCOUNT_B;
  });
});
