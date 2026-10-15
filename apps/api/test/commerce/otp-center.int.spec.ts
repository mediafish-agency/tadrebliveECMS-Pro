/**
 * M2 — portal sign-in codes through the CENTER's own WhatsApp Business number (OTP_CENTER_ROUTE = whatsapp/send/
 * wa-otp-route.ts; OtpService's routing, budgets and fallback) against the fake Meta Graph, the in-process fake Odoo and
 * fresh databases: the route only when ready (available, active, otp_enabled, the token, the auth template approved;
 * cached, dropped on a settings change); `otp_challenges.route`; the platform's per-center budget counts central codes
 * only while the center's own cap and the per-phone limits count both; Meta's refusal → the central route with the SAME
 * code; an ambiguous answer → no fallback; a later failure → the next resend central; wa_otp_sends holds no code and no
 * phone; deliveryAvailableFor = central ∨ the center route; signup is always central.
 */
import '../whatsapp/send/otp-env.js';
import { approveTemplates, connect, openM2World, resetM2, rowsOf, settle, sql, type M2World } from '../whatsapp/send/m2-world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { ModuleRef } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { DEFAULT_PLATFORM_SETTINGS } from '@ecms/shared';
import { OdooService, setOdooClientOptionsForTests } from '../../src/commerce/odoo/odoo.service.js';
import { saveOdooCredentials } from '../../src/commerce/odoo/credentials.js';
import { OTP_CENTER_ROUTE } from '../../src/commerce/otp/otp-center-route.js';
import { setOtpDeliveryModeForTests } from '../../src/commerce/otp/otp-delivery.js';
import { OtpService } from '../../src/commerce/otp/otp.service.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { platformDb } from '../../src/db/platform-db.js';
import { otpChallenges, tenants } from '../../src/db/platform.schema.js';
import { WaOtpCenterRoute } from '../../src/whatsapp/send/wa-otp-route.js';
import { startFakeOdooServer } from '../fakes/fake-odoo-server.js';

const w: M2World = await openM2World();
const odoo = await startFakeOdooServer(0);

const route = (): WaOtpCenterRoute => w.app.get(WaOtpCenterRoute, { strict: false });
const refOf = (r: unknown) => ({ get: (token: unknown) => (token === OTP_CENTER_ROUTE ? r : null) }) as unknown as ModuleRef;
let otp: OtpService;

if (w.up) {
  await saveOdooCredentials({ publicKey: `pk_ecms_${'a2a2'.repeat(8)}`, secret: 'fake-odoo-secret-value-m2m2m2m2m2', callbackSecret: null }, platformDb());
  setOdooClientOptionsForTests({ url: odoo.url, readTimeoutMs: 3_000, writeTimeoutMs: 3_000 });
  otp = new OtpService(new OdooService(), refOf(route()));
}

const setOtpBudgets = (portalPerCenterDaily: number) =>
  putSetting('otp', { ...DEFAULT_PLATFORM_SETTINGS.otp, budgets: { ...DEFAULT_PLATFORM_SETTINGS.otp.budgets, portalPerCenterDaily } }, platformDb());

beforeEach(async () => {
  if (!w.up) return;
  await resetM2(w);
  odoo.fake.reset();
  setOtpDeliveryModeForTests('odoo');
  await setOtpBudgets(5000);
  await platformDb().delete(otpChallenges);
  route().clear();
});
afterAll(async () => {
  setOtpDeliveryModeForTests(null);
  setOdooClientOptionsForTests(null);
  await new Promise<void>((r) => odoo.server.close(() => r()));
  if (w.up) await w.end();
}, 120_000);

let n = 0;
const phone = () => `+2010${String(55000000 + ++n)}`;
const ip = () => `198.19.${(n >> 8) & 255}.${n & 255}`;
const issue = (p: string, o: { cap?: number; lang?: 'ar' | 'en'; deliver?: boolean } = {}) => otp.issue({
  purpose: 'portal_login', phoneE164: p, lang: o.lang ?? 'ar', ip: ip(), tenantId: w.a.tenant.id, budgetCap: o.cap ?? 50, prefer: 'whatsapp_first',
  deliver: o.deliver,
});
const challenge = async (id: string) => (await platformDb().select().from(otpChallenges).where(eq(otpChallenges.id, id)))[0]!;
const metaCodes = async (): Promise<{ to: string; name: string; lang: string; code: string; wamid: string }[]> =>
  (await w.control<any[]>('/__messages')).filter((m) => m.type === 'template' && m.body.template.name === 'ecms_otp_v1').map((m) => ({
    to: m.to, name: m.body.template.name, lang: m.body.template.language.code, code: m.body.template.components[0].parameters[0].text, wamid: m.wamid,
  }));
const otpSends = () => rowsOf(w.a, sql`select * from wa_otp_sends order by id`);

/** Center A's own route: connected, the set approved (otp in ar + en), otp_enabled. */
async function centerReady(): Promise<void> {
  await approveTemplates(w);
  await w.a.db.execute(sql`update wa_settings set otp_enabled = true`);
  route().invalidate(w.a.tenant.id);
}

describe.skipIf(!w.up)('the center route', () => {
  it('a ready center delivers its codes from its own number: route center, wa_otp_sends without code or phone, the code verifies', async () => {
    await centerReady();
    const p = phone();
    const r = await issue(p);
    expect(r.delivery).toMatchObject({ sent: true, channel: 'whatsapp' });
    const c = await challenge(r.challengeId);
    expect(c).toMatchObject({ route: 'center', deliveryStatus: 'sent', channel: 'whatsapp', sendCount: 1 });
    const [m] = await metaCodes();
    expect(m).toMatchObject({ to: p.slice(1), lang: 'ar' });
    expect(m!.code).toMatch(/^\d{6}$/);
    expect(odoo.fake.deliveries).toHaveLength(0);
    const [s] = await otpSends();
    expect(s).toMatchObject({ idem_key: `otp:${r.challengeId}:1`, language: 'ar', status: 'accepted', wamid: m!.wamid, error_code: null });
    // no code, no phone anywhere in the center's records of it
    const stored = JSON.stringify(await rowsOf(w.a, sql`select row_to_json(t) as r from wa_otp_sends t`));
    expect(stored).not.toContain(m!.code);
    expect(stored).not.toContain(p.slice(4));
    expect(await rowsOf(w.a, sql`select id from wa_outbox`)).toHaveLength(0);
    expect(await rowsOf(w.a, sql`select id from wa_messages`)).toHaveLength(0);
    await expect(otp.verify(r.challengeId, m!.code, 'portal_login')).resolves.toMatchObject({ challengeId: r.challengeId, tenantId: w.a.tenant.id });
    // English when the English template is approved
    const en = await issue(phone(), { lang: 'en' });
    expect(en.delivery?.sent).toBe(true);
    expect((await metaCodes())[1]).toMatchObject({ lang: 'en' });
    // an unknown phone (deliver: false): counted on the center route, nothing sent
    const ghost = await issue(phone(), { deliver: false });
    expect((await challenge(ghost.challengeId)).route).toBe('center');
    expect(await metaCodes()).toHaveLength(2);
  });

  it('not ready → central (otp off, not available, paused, locked, the template not approved); signup always central', async () => {
    await approveTemplates(w);
    const off = await issue(phone());
    expect((await challenge(off.challengeId)).route).toBe('central');
    expect(odoo.fake.deliveries).toHaveLength(1);
    await centerReady();
    await w.a.db.execute(sql`update wa_templates set status = 'paused' where kind = 'otp' and language = 'ar'`);
    route().invalidate(w.a.tenant.id);
    expect((await challenge((await issue(phone())).challengeId)).route).toBe('central');
    await w.a.db.execute(sql`update wa_templates set status = 'approved' where kind = 'otp'`);
    await w.a.db.execute(sql`update wa_settings set paused_reason = 'token_invalid', paused_at = now()`);
    route().invalidate(w.a.tenant.id);
    expect((await challenge((await issue(phone())).challengeId)).route).toBe('central');
    await w.a.db.execute(sql`update wa_settings set paused_reason = null, paused_at = null`);
    await platformDb().update(tenants).set({ access: 'billing_only' }).where(eq(tenants.id, w.a.tenant.id));
    route().invalidate(w.a.tenant.id);
    try {
      expect((await challenge((await issue(phone())).challengeId)).route).toBe('central');
    } finally {
      await platformDb().update(tenants).set({ access: 'full' }).where(eq(tenants.id, w.a.tenant.id));
    }
    await putSetting('whatsapp', { allCenters: false, tenantIds: [w.b.tenant.id] }, platformDb());
    route().invalidate(w.a.tenant.id);
    try {
      expect((await challenge((await issue(phone())).challengeId)).route).toBe('central');
    } finally {
      await putSetting('whatsapp', { allCenters: false, tenantIds: [w.a.tenant.id, w.b.tenant.id] }, platformDb());
    }
    route().invalidate(w.a.tenant.id);
    expect((await challenge((await issue(phone())).challengeId)).route).toBe('center');
    const signup = await otp.issue({ purpose: 'signup', phoneE164: phone(), lang: 'ar', ip: ip() });
    expect((await challenge(signup.challengeId)).route).toBe('central');
    expect(await metaCodes()).toHaveLength(1);
  });

  it('readiness is cached, and dropped by a settings change (M1 → invalidate)', async () => {
    await centerReady();
    expect(await route().ready(w.a.tenant.id)).toBe(true);
    // a change behind M1's back stays unseen for up to a minute…
    await w.a.db.execute(sql`update wa_settings set otp_enabled = false`);
    expect(await route().ready(w.a.tenant.id)).toBe(true);
    // …any save of the connection drops it at once
    const put = await w.call('PUT', '/api/whatsapp/settings', { who: 'owner', body: { chatEnabled: true } });
    expect(put.status, put.text).toBe(200);
    expect(await route().ready(w.a.tenant.id)).toBe(false);
    const on = await w.call('PUT', '/api/whatsapp/settings', { who: 'owner', body: { otpEnabled: true } });
    expect(on.status).toBe(200);
    expect(await route().ready(w.a.tenant.id)).toBe(true);
  });
});

describe.skipIf(!w.up)('budgets and limits', () => {
  it('center codes are exempt from the platform\'s per-center budget; central codes are not', async () => {
    await setOtpBudgets(1);
    await centerReady();
    for (let i = 0; i < 3; i++) expect((await issue(phone())).delivery?.sent).toBe(true);
    // central now (otp off): the platform's budget counts central codes only — one left
    await w.a.db.execute(sql`update wa_settings set otp_enabled = false`);
    route().invalidate(w.a.tenant.id);
    expect((await issue(phone())).delivery?.sent).toBe(true);
    await expect(issue(phone())).rejects.toMatchObject({ response: { code: 'otp_budget_exhausted' } });
    expect(odoo.fake.deliveries).toHaveLength(1);
  });

  it('the center\'s own daily cap counts both routes; the per-phone limits apply to the center route', async () => {
    await centerReady();
    await issue(phone(), { cap: 2 });
    await issue(phone(), { cap: 2 });
    await expect(issue(phone(), { cap: 2 })).rejects.toMatchObject({ response: { code: 'otp_budget_exhausted' } });
    // one phone from one address: 3 codes per 15 minutes, whatever the route
    const p = phone();
    const addr = '198.18.200.1';
    const send = () => otp.issue({ purpose: 'portal_login', phoneE164: p, lang: 'ar', ip: addr, tenantId: w.a.tenant.id, budgetCap: 50, prefer: 'whatsapp_first' });
    for (let i = 0; i < 3; i++) await send();
    await expect(send()).rejects.toMatchObject({ response: { code: 'otp_rate_limited' } });
  });
});

describe.skipIf(!w.up)('fallback', () => {
  it('Meta REFUSES before accepting → the central route in the same run with the SAME code (route central)', async () => {
    await centerReady();
    await w.control('/__faults', { path: '/messages', kind: 'error', code: 131026 });
    const p = phone();
    const r = await issue(p);
    expect(r.delivery).toMatchObject({ sent: true });
    expect(await metaCodes()).toHaveLength(0);
    expect(odoo.fake.deliveries).toHaveLength(1);
    const code = odoo.fake.deliveries[0]!.code;
    expect(odoo.fake.deliveries[0]).toMatchObject({ phone: p, key: `otp:${r.challengeId}:1` });
    expect(await challenge(r.challengeId)).toMatchObject({ route: 'central', deliveryStatus: 'sent' });
    expect((await otpSends())[0]).toMatchObject({ status: 'refused', error_code: 131026, wamid: null });
    await expect(otp.verify(r.challengeId, code, 'portal_login')).resolves.toMatchObject({ challengeId: r.challengeId });
  });

  it('…but not past the platform\'s budget of central codes', async () => {
    await setOtpBudgets(0);
    await centerReady();
    await w.control('/__faults', { path: '/messages', kind: 'error', code: 131026 });
    const r = await issue(phone());
    expect(r.delivery).toMatchObject({ sent: false });
    expect(odoo.fake.deliveries).toHaveLength(0);
    expect(await challenge(r.challengeId)).toMatchObject({ route: 'center', deliveryStatus: 'failed' });
  });

  it('an AMBIGUOUS answer (lost after it left) → no fallback, recorded failed', async () => {
    await centerReady();
    await w.control('/__faults', { path: '/messages', kind: 'drop_response', applied: true });
    const r = await issue(phone());
    expect(r.delivery).toMatchObject({ sent: false });
    expect(odoo.fake.deliveries).toHaveLength(0);
    expect(await metaCodes()).toHaveLength(1);
    expect(await challenge(r.challengeId)).toMatchObject({ route: 'center', deliveryStatus: 'failed' });
    expect((await otpSends())[0]).toMatchObject({ status: 'pending' });
  });

  it('a later failure of the center\'s send (status webhook) → the next resend goes central', async () => {
    await centerReady();
    const p = phone();
    const r = await issue(p);
    const [m] = await metaCodes();
    await w.control('/__status', { wamid: m!.wamid, status: 'failed', errorCode: 131026 });
    await settle(w, w.a, 1);
    expect((await otpSends())[0]).toMatchObject({ status: 'failed', error_code: 131026 });
    await platformDb().update(otpChallenges).set({ lastSentAt: new Date(Date.now() - 120_000) }).where(eq(otpChallenges.id, r.challengeId));
    const again = await otp.resend(r.challengeId, { purpose: 'portal_login', phoneE164: p, lang: 'ar', ip: ip(), tenantId: w.a.tenant.id, budgetCap: 50, prefer: 'whatsapp_first' });
    expect(again.delivery).toMatchObject({ sent: true });
    expect(odoo.fake.deliveries).toEqual([expect.objectContaining({ key: `otp:${r.challengeId}:2`, phone: p })]);
    expect(await challenge(r.challengeId)).toMatchObject({ route: 'central', sendCount: 2 });
    expect(await metaCodes()).toHaveLength(1);
  });
});

describe.skipIf(!w.up)('deliveryAvailableFor = central ∨ the center route', () => {
  it('the matrix', async () => {
    const t = w.a.tenant.id;
    expect(await otp.deliveryAvailableFor(t)).toBe(true);
    setOtpDeliveryModeForTests('off');
    expect(otp.deliveryAvailable()).toBe(false);
    expect(await otp.deliveryAvailableFor(t)).toBe(false);
    await connect(w);
    route().invalidate(t);
    expect(await otp.deliveryAvailableFor(t)).toBe(false);
    await centerReady();
    expect(await otp.deliveryAvailableFor(t)).toBe(true);
    expect(await otp.deliveryAvailableFor(w.b.tenant.id)).toBe(false);
    // codes still go out with central off: through the center
    const r = await issue(phone());
    expect(r.delivery).toMatchObject({ sent: true, channel: 'whatsapp' });
    // …and a refusal has nothing to fall back to
    await w.control('/__faults', { path: '/messages', kind: 'error', code: 131026 });
    expect((await issue(phone())).delivery).toMatchObject({ sent: false });
    // without the provider: exactly deliveryAvailable()
    expect(await new OtpService(new OdooService()).deliveryAvailableFor(t)).toBe(false);
    setOtpDeliveryModeForTests('odoo');
    expect(await new OtpService(new OdooService()).deliveryAvailableFor(t)).toBe(true);
  });
});
