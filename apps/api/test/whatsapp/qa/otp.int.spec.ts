/**
 * Q5 — area 3, the portal codes through the CENTER's number (OTP_CENTER_ROUTE, whatsapp/send/wa-otp-route.ts, and
 * OtpService's routing) beyond M2's spec (apps/api/test/commerce/otp-center.int.spec.ts): the in-process OtpService with
 * the real route provider of the QA world, the in-process fake Odoo as the central route.
 *   - Meta refusing the code's own send with a PAUSE code (401 / 190, 131031): the same run falls back to Odoo with the
 *     SAME code, the center pauses once (one notification), and the NEXT code goes central without a Meta call (the
 *     readiness cache dropped by the pause);
 *   - the readiness cache still «ready» while the platform UN-LISTS the center (or locks it): the center send re-reads
 *     the state and refuses before Meta → Odoo, same code, nothing to Meta;
 *   - codes are not counted in the messages' daily cap, and a spent cap never blocks a code;
 *   - a code right after a reminder to the same number (Meta's 6-second pair rate): exactly ONE code reaches the person;
 *   - the code is nowhere but the Graph request (Meta's status webhooks of it, every row, every log line).
 */
import './qa-env.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { ModuleRef } from '@nestjs/core';
import { eq } from 'drizzle-orm';
import { DEFAULT_PLATFORM_SETTINGS } from '@ecms/shared';
import { OdooService, setOdooClientOptionsForTests } from '../../../src/commerce/odoo/odoo.service.js';
import { saveOdooCredentials } from '../../../src/commerce/odoo/credentials.js';
import { OTP_CENTER_ROUTE } from '../../../src/commerce/otp/otp-center-route.js';
import { setOtpDeliveryModeForTests } from '../../../src/commerce/otp/otp-delivery.js';
import { OtpService } from '../../../src/commerce/otp/otp.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { otpChallenges, tenants } from '../../../src/db/platform.schema.js';
import { WaOtpCenterRoute } from '../../../src/whatsapp/send/wa-otp-route.js';
import { startFakeOdooServer } from '../../fakes/fake-odoo-server.js';
import {
  ACCOUNT_A, addSession, approveTemplates, clientKey, drain, eventsCount, mark, metaMessages, openQaWorld, resetQa, rowsOf, settle, sql, type QaWorld,
} from './qa-world.js';

const w: QaWorld = await openQaWorld();
const odoo = await startFakeOdooServer(0);
const route = (): WaOtpCenterRoute => w.app.get(WaOtpCenterRoute, { strict: false });
const refOf = (r: unknown) => ({ get: (token: unknown) => (token === OTP_CENTER_ROUTE ? r : null) }) as unknown as ModuleRef;
let otp: OtpService;

if (w.up) {
  await saveOdooCredentials({ publicKey: `pk_ecms_${'a5b5'.repeat(8)}`, secret: 'fake-odoo-secret-value-q5q5q5q5q5', callbackSecret: null }, platformDb());
  setOdooClientOptionsForTests({ url: odoo.url, readTimeoutMs: 3_000, writeTimeoutMs: 3_000 });
  otp = new OtpService(new OdooService(), refOf(route()));
}

beforeEach(async () => {
  if (!w.up) return;
  await resetQa(w);
  odoo.fake.reset();
  setOtpDeliveryModeForTests('odoo');
  await putSetting('otp', { ...DEFAULT_PLATFORM_SETTINGS.otp, budgets: { ...DEFAULT_PLATFORM_SETTINGS.otp.budgets, portalPerCenterDaily: 5000 } }, platformDb());
  await platformDb().delete(otpChallenges);
  route().clear();
  w.clearLogs();
}, 60_000);
afterAll(async () => {
  setOtpDeliveryModeForTests(null);
  setOdooClientOptionsForTests(null);
  await new Promise<void>((r) => odoo.server.close(() => r()));
  if (w.up) await w.end();
}, 120_000);

let n = 0;
const phone = () => `+2010${String(66000000 + ++n)}`;
const ip = () => `198.19.${(n >> 8) & 255}.${n & 255}`;
const issue = (p: string) => otp.issue({ purpose: 'portal_login', phoneE164: p, lang: 'ar', ip: ip(), tenantId: w.a.tenant.id, budgetCap: 50, prefer: 'whatsapp_first' });
const challenge = async (id: string) => (await platformDb().select().from(otpChallenges).where(eq(otpChallenges.id, id)))[0]!;
const metaCodes = async (): Promise<{ to: string; code: string; wamid: string }[]> => (await metaMessages(w))
  .filter((m) => m.type === 'template' && m.body.template.name === 'ecms_otp_v1').map((m) => ({ to: m.to, code: m.body.template.components[0].parameters[0].text, wamid: m.wamid }));
const otpCalls = async () => (await w.control<any[]>('/__calls')).filter((c) => c.method === 'POST' && c.path === `/${ACCOUNT_A.phoneNumberId}/messages`).length;

async function centerReady(): Promise<void> {
  await approveTemplates(w);
  await w.a.db.execute(sql`update wa_settings set otp_enabled = true`);
  route().invalidate(w.a.tenant.id);
  expect(await route().ready(w.a.tenant.id)).toBe(true);
}

describe.skipIf(!w.up)('portal codes through the center\'s number — the adversarial cases', () => {
  for (const [label, code, reason] of [['401 / OAuth 190', 190, 'token_invalid'], ['131031 (the account locked)', 131031, 'account_locked']] as const) {
    it(`Meta refusing the code's own send with ${label}: Odoo with the SAME code in the same run, one pause + one notification, the next code central without a Meta call`, async () => {
      await centerReady();
      await w.control('/__faults', { path: '/messages', kind: 'error', code, times: 1 });
      const p = phone();
      const before = await otpCalls();
      const r = await issue(p);
      expect(r.delivery).toMatchObject({ sent: true });
      expect(await otpCalls()).toBe(before + 1);
      expect(odoo.fake.deliveries).toHaveLength(1);
      const sent = odoo.fake.deliveries[0]!.code;
      await expect(otp.verify(r.challengeId, sent, 'portal_login')).resolves.toMatchObject({ challengeId: r.challengeId });
      expect(await challenge(r.challengeId)).toMatchObject({ route: 'central', deliveryStatus: 'sent' });
      expect((await rowsOf(w.a, sql`select paused_reason from wa_settings`))[0].paused_reason).toBe(reason);
      expect(await rowsOf(w.a, sql`select kind from notifications where kind = 'whatsapp.paused'`)).toHaveLength(1);
      // the next code: no Meta call at all (the pause dropped the readiness), Odoo
      const next = await issue(phone());
      expect(await challenge(next.challengeId)).toMatchObject({ route: 'central', deliveryStatus: 'sent' });
      expect(await otpCalls()).toBe(before + 1);
      expect(odoo.fake.deliveries).toHaveLength(2);
      expect(await rowsOf(w.a, sql`select kind from notifications where kind = 'whatsapp.paused'`)).toHaveLength(1);
    });
  }

  it('the readiness cache says «ready» but the platform UN-LISTED the center: Odoo with the same code, nothing to Meta', async () => {
    await centerReady();
    expect((await challenge((await issue(phone())).challengeId)).route).toBe('center');
    const calls = await otpCalls();
    // the platform setting does not invalidate the cached readiness; the center send re-reads the state and refuses
    await w.listCenters([w.b.tenant.id]);
    const r = await issue(phone());
    expect(r.delivery).toMatchObject({ sent: true });
    expect(await challenge(r.challengeId)).toMatchObject({ route: 'central', deliveryStatus: 'sent' });
    await expect(otp.verify(r.challengeId, odoo.fake.deliveries.at(-1)!.code, 'portal_login')).resolves.toBeDefined();
    expect(await otpCalls()).toBe(calls);
  });

  it('Q5-S5 (fixed): the readiness cache says «ready» and the center is LOCKED (billing_only) since: its next code goes through Odoo, nothing to Meta (the send re-reads the center)', async () => {
    await centerReady();
    expect((await challenge((await issue(phone())).challengeId)).route).toBe('center');
    const calls = await otpCalls();
    await platformDb().update(tenants).set({ access: 'billing_only' }).where(eq(tenants.id, w.a.tenant.id));
    try {
      const l = await issue(phone());
      const ch = await challenge(l.challengeId);
      expect({ route: ch.route, status: ch.deliveryStatus, metaCalls: (await otpCalls()) - calls }).toEqual({ route: 'central', status: 'sent', metaCalls: 0 });
    } finally {
      await platformDb().update(tenants).set({ access: 'full' }).where(eq(tenants.id, w.a.tenant.id));
    }
  });

  it('codes are not counted in the messages\' daily cap, and a spent cap never blocks a code', async () => {
    await centerReady();
    await w.a.db.execute(sql`update wa_settings set daily_cap = 1`);
    for (let i = 0; i < 3; i++) expect((await issue(phone())).delivery).toMatchObject({ sent: true, channel: 'whatsapp' });
    expect((await rowsOf(w.a, sql`select count(*)::int as n from wa_outbox where status = 'sent'`))[0].n).toBe(0);
    // the cap: one reminder goes, the next one is refused — the code still goes from the center
    const sid = await addSession(w.a, w.a.seed.g1);
    await mark(w.a, sid, w.a.students.s1, 'absent');
    await mark(w.a, sid, w.a.students.s2, 'absent');
    const one = await w.call('POST', '/api/reminders/send', { body: { kind: 'absence', studentId: w.a.students.s1, ref: { sessionId: sid }, clientKey: clientKey() } });
    expect(one.status, one.text).toBe(200);
    await drain(w.a);
    const two = await w.call('POST', '/api/reminders/send', { body: { kind: 'absence', studentId: w.a.students.s2, ref: { sessionId: sid }, clientKey: clientKey() } });
    expect([two.status, two.json?.code]).toEqual([409, 'wa_daily_cap']);
    const r = await issue(phone());
    expect(await challenge(r.challengeId)).toMatchObject({ route: 'center', deliveryStatus: 'sent' });
    expect(await metaCodes()).toHaveLength(4);
  });

  it('a code right after a reminder to the same number (Meta\'s 6 s pair rate): exactly ONE code reaches the person, and it verifies', async () => {
    await centerReady();
    await w.control('/__env', { pairSpacingMs: 6000 });
    const p = (await rowsOf(w.a, sql`select guardian_phone as p from students where id = ${w.a.students.s3}`))[0].p as string;
    const sid = await addSession(w.a, w.a.seed.g1);
    await mark(w.a, sid, w.a.students.s3, 'absent');
    expect((await w.call('POST', '/api/reminders/send', { body: { kind: 'absence', studentId: w.a.students.s3, ref: { sessionId: sid }, clientKey: clientKey() } })).status).toBe(200);
    await drain(w.a);
    const r = await issue(p);
    expect(r.delivery).toMatchObject({ sent: true });
    const codes = [...(await metaCodes()).filter((m) => m.to === p.slice(1)).map((m) => m.code), ...odoo.fake.deliveries.filter((d) => d.phone === p).map((d) => d.code)];
    expect(codes).toHaveLength(1);
    await expect(otp.verify(r.challengeId, codes[0]!, 'portal_login')).resolves.toBeDefined();
  });

  it('the code is only in the Graph request: not in Meta\'s status webhooks of it, any row of the center or the platform, or any log line', async () => {
    await centerReady();
    const p = phone();
    const before = await eventsCount(w.a);
    const r = await issue(p);
    const [m] = await metaCodes();
    await settle(w.a, before, 2);
    const code = m!.code;
    const centerDump = JSON.stringify(await rowsOf(w.a, sql`select (select coalesce(json_agg(e.payload), '[]') from wa_webhook_events e) as e,
      (select coalesce(json_agg(s), '[]') from wa_otp_sends s) as s, (select coalesce(json_agg(o), '[]') from wa_outbox o) as o,
      (select coalesce(json_agg(x), '[]') from wa_messages x) as m, (select coalesce(json_agg(nn), '[]') from notifications nn) as n`));
    const platformDump = JSON.stringify((await platformDb().execute(sql`select row_to_json(c) as r from otp_challenges c where id = ${r.challengeId}`)).rows);
    expect(centerDump.includes(code), 'center rows').toBe(false);
    expect(platformDump.includes(code), 'otp_challenges (its HMAC only)').toBe(false);
    expect(w.logs().filter((l) => l.includes(code))).toEqual([]);
    expect((await rowsOf(w.a, sql`select status from wa_otp_sends`))[0].status).toBe('accepted');
  });
});
