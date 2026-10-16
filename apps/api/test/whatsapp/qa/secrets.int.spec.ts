/**
 * Q5 — area 2 SECRETS (docs/PHASE5-PLAN.md «Secrets and webhooks»: sealed, write-only, never logged; the Graph client
 * strips Authorization from errors): the whole WhatsApp surface of both centers is exercised on the QA world — every
 * settings action and its error paths (wrong credentials, a wrong App Secret, Meta down, a revoked token pausing the
 * center, a wrong PIN and the right one, the webhook setup, rotate, templates submit / sync with Meta refusing one,
 * disconnect, reconnect), the inbox (list, thread, send, upload, start, patch, read, media), one-click sends and their
 * delivery, the boot, the badges, the notifications, forged / replayed webhooks, a portal code through the center's
 * number — and then NOTHING may hold a Meta token, an App Secret, the PIN, an OTP code or a sealed blob:
 *   - no API response body or header (the verify token and the hook URL only inside WaSettingsDto.webhook, to
 *     whatsapp:manage holders; the token's last 4 characters only as `tokenHint`);
 *   - no line the app logged, at any level (the in-process capture; the production process is logs.int.spec.ts);
 *   - no audit_log / notifications row, no webhook event, no outbox error / message error title, no OTP send row;
 *   - the database holds the token and the App Secret only sealed (wa_settings.token_enc, platform wa_routes.app_secret_enc).
 * Every secret is searched raw, base64, base64url, URL-encoded and by its last 8 characters.
 */
import './qa-env.js';
import { afterAll, describe, expect, it } from 'vitest';
import { WHATSAPP_PROCESSOR_NOTICE } from '@ecms/shared';
import { platformDb } from '../../../src/db/platform-db.js';
import { WaOtpCenterRoute } from '../../../src/whatsapp/send/wa-otp-route.js';
import {
  ACCOUNT_A, ACCOUNT_B, PH, addSession, approveTemplates, clientKey, credsOf, drain, inbound, mark, metaMessages, openQaWorld, resetQa, rowsOf, sql, until,
  type CallOpts, type CallResult, type QaWorld,
} from './qa-world.js';

const w: QaWorld = await openQaWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const PIN = '739184';
const OTP_CODE = '582046';

/** Every response of the surface run (body + headers), with the viewer. */
const seen: { label: string; who: string; text: string; headers: string; settingsDto: boolean }[] = [];

async function call(label: string, method: string, path: string, o: CallOpts = {}): Promise<CallResult> {
  const r = await w.call(method, path, o);
  const headers = [...r.headers.entries()].map(([k, v]) => `${k}: ${v}`).join('\n');
  seen.push({ label: `${label} ${method} ${path} → ${r.status}`, who: String(o.who ?? 'admin'), text: r.text, headers, settingsDto: path.startsWith('/api/whatsapp/settings') && r.status === 200 });
  return r;
}

/** A secret and its other spellings. */
function spellings(s: string): string[] {
  const b64 = Buffer.from(s).toString('base64');
  // the last 8 characters only when they are distinctive (the fake's tokens end with a run of zeros)
  const tail = new Set(s.slice(-8)).size >= 5 ? [s.slice(-8)] : [];
  return [...new Set([s, b64, b64.replace(/=+$/, ''), Buffer.from(s).toString('base64url'), encodeURIComponent(s), ...tail])];
}

interface Secret { name: string; value: string; }

function hits(secrets: Secret[], haystack: string): string[] {
  const out: string[] = [];
  for (const s of secrets) for (const v of spellings(s.value)) if (v.length >= 6 && haystack.includes(v)) out.push(`${s.name} (${v === s.value ? 'raw' : v})`);
  return out;
}

describe.skipIf(!w.up)('no Meta token, App Secret, PIN, OTP code or sealed blob anywhere but its sealed column', () => {
  it('the whole surface, then every response, log line, audit row, notification, event and error column', async () => {
    await resetQa(w);
    await w.control('/__accounts', { phoneNumberId: ACCOUNT_A.phoneNumberId, pin: PIN, registered: false });
    // ---- settings: the error paths first (nothing sealed), as the owner and the admin
    await call('wrong secret', 'PUT', '/api/whatsapp/settings', { who: 'owner', body: credsOf('a', { appSecret: 'f'.repeat(32) }) });
    await call('B token on A', 'PUT', '/api/whatsapp/settings', { who: 'owner', body: credsOf('a', { token: ACCOUNT_B.token }) });
    await call('candidate test', 'POST', '/api/whatsapp/settings/test', { who: 'admin', body: credsOf('a') });
    await w.control('/__faults', { path: 'debug_token', kind: 'http500', times: 1 });
    await call('meta down', 'PUT', '/api/whatsapp/settings', { who: 'owner', body: credsOf('a') });
    await w.control('/__faults', { path: 'debug_token', kind: 'timeout', delayMs: 50, times: 1 });
    await call('meta timeout', 'POST', '/api/whatsapp/settings/test', { who: 'admin', body: credsOf('a') });
    // ---- connect for real (the number unregistered: the PIN)
    await call('save', 'PUT', '/api/whatsapp/settings', { who: 'owner', body: credsOf('a') });
    await call('notice', 'POST', '/api/whatsapp/settings/accept-notice', { who: 'owner', body: { version: WHATSAPP_PROCESSOR_NOTICE.version } });
    await call('enable unregistered', 'PUT', '/api/whatsapp/settings', { who: 'owner', body: { enabled: true } });
    await call('wrong pin', 'POST', '/api/whatsapp/settings/register', { who: 'admin', body: { pin: '111111' } });
    await call('right pin', 'POST', '/api/whatsapp/settings/register', { who: 'admin', body: { pin: PIN } });
    await call('webhook', 'POST', '/api/whatsapp/settings/webhook', { who: 'owner' });
    await call('enable', 'PUT', '/api/whatsapp/settings', { who: 'owner', body: { enabled: true, chatEnabled: true, otpEnabled: true, readReceipts: true } });
    await w.control('/__env', { rejectTemplates: { ecms_due_v1: 'INVALID_FORMAT' } });
    await call('submit', 'POST', '/api/whatsapp/templates/submit', { who: 'admin' });
    await until(async () => {
      await drain(w.a);
      return (await rowsOf(w.a, sql`select 1 from wa_templates where status <> 'pending'`)).length >= 10;
    }, 10_000, 'the reviews');
    await call('sync', 'POST', '/api/whatsapp/templates/sync', { who: 'admin' });
    await call('templates', 'GET', '/api/whatsapp/templates', { who: 'admin' });
    await call('settings admin', 'GET', '/api/whatsapp/settings', { who: 'admin' });
    await call('settings secretary', 'GET', '/api/whatsapp/settings', { who: 'secretary' });
    await call('settings teacher', 'GET', '/api/whatsapp/settings', { who: 'teacher' });
    // B connected too (its own secrets must never show on A, and the reverse)
    await w.control('/__env', { rejectTemplates: {} });
    await approveTemplates(w, 'b', { chat: true });
    // ---- the inbox and the sends
    const ia = await inbound(w, { from: PH.guardian, text: 'مرحبًا' });
    const conv = ia.row.conversation_id as number;
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('JFIF secrets')]);
    const img = await inbound(w, { from: PH.guardian, type: 'image', media: jpeg.toString('base64'), mime: 'image/jpeg' });
    for (const who of ['owner', 'admin', 'secretary'] as const) {
      await call('list', 'GET', '/api/chat/conversations', { who });
      await call('conv', 'GET', `/api/chat/conversations/${conv}`, { who });
      await call('thread', 'GET', `/api/chat/conversations/${conv}/messages`, { who });
    }
    await call('media', 'GET', `/api/chat/media/${img.row.media_id}`, { who: 'secretary' });
    await call('reply', 'POST', `/api/chat/conversations/${conv}/messages`, { who: 'secretary', body: { clientKey: clientKey(), text: 'أهلًا' } });
    const fd = new FormData();
    fd.set('file', new Blob([new Uint8Array(jpeg)], { type: 'image/jpeg' }), 'صورة.jpg');
    fd.set('clientKey', clientKey());
    await call('upload', 'POST', `/api/chat/conversations/${conv}/media`, { who: 'secretary', raw: fd });
    await call('read', 'POST', `/api/chat/conversations/${conv}/read`, { who: 'secretary' });
    await call('assign', 'PATCH', `/api/chat/conversations/${conv}`, { who: 'admin', body: { assignTo: w.a.users.secretary } });
    await call('start', 'POST', '/api/chat/start', { who: 'secretary', body: { clientKey: clientKey(), studentId: w.a.students.s3 } });
    await call('chat templates', 'GET', '/api/chat/templates', { who: 'secretary' });
    await call('assignees', 'GET', '/api/chat/assignees', { who: 'secretary' });
    const sid = await addSession(w.a, w.a.seed.g1);
    await mark(w.a, sid, w.a.students.s1, 'absent');
    const sent = await call('send', 'POST', '/api/reminders/send', { who: 'admin', body: { kind: 'absence', studentId: w.a.students.s1, ref: { sessionId: sid }, clientKey: clientKey() } });
    await drain(w.a);
    await call('delivery', 'GET', `/api/reminders/delivery?logIds=${sent.json?.logId ?? 1}`, { who: 'admin' });
    await call('boot', 'GET', '/api/boot', { who: 'admin' });
    await call('badges', 'GET', '/api/notifications/badges', { who: 'admin' });
    await call('notifications', 'GET', '/api/notifications', { who: 'owner' });
    // ---- a portal code from the center's number (the route itself: the code reaches only the Graph request)
    const route = w.app.get(WaOtpCenterRoute, { strict: false });
    route.clear();
    const sender = await route.resolve(w.a.tenant.id, 'ar');
    expect(sender, 'the center route is ready').not.toBeNull();
    const res = await sender!.send({ tenantId: w.a.tenant.id, challengeId: '7f1c8a2e-5b7d-4c3e-9f1a-2b3c4d5e6f70', sendCount: 1, phoneE164: PH.s3g, code: OTP_CODE, lang: 'ar' });
    expect(res.sent).toBe(true);
    expect((await metaMessages(w)).some((m) => JSON.stringify(m.body).includes(OTP_CODE)), 'the code reached Meta').toBe(true);
    // ---- the token revoked by Meta: the next send pauses the center; the probe; forged webhooks
    await w.control('/__accounts', { phoneNumberId: ACCOUNT_A.phoneNumberId, tokenRevoked: true });
    await call('reply on revoked', 'POST', `/api/chat/conversations/${conv}/messages`, { who: 'secretary', body: { clientKey: clientKey(), text: 'رسالة' } });
    await drain(w.a);
    await call('test revoked', 'POST', '/api/whatsapp/settings/test', { who: 'admin' });
    await call('settings paused', 'GET', '/api/whatsapp/settings', { who: 'owner' });
    await w.control('/__inbound', { from: PH.guardian, text: 'مزورة', forged: true });
    await call('rotate', 'POST', '/api/whatsapp/settings/rotate-hook', { who: 'owner' });
    await call('disconnect', 'DELETE', '/api/whatsapp/settings', { who: 'owner' });
    await w.control('/__accounts', { phoneNumberId: ACCOUNT_A.phoneNumberId, tokenRevoked: false });
    await call('reconnect', 'PUT', '/api/whatsapp/settings', { who: 'owner', body: credsOf('a') });
    await call('settings end', 'GET', '/api/whatsapp/settings', { who: 'owner' });

    const sealedA = (await rowsOf(w.a, sql`select token_enc from wa_settings`))[0]?.token_enc as string | null;
    const sealedRoutes = (await platformDb().execute(sql`select app_secret_enc from wa_routes`)).rows.map((r) => (r as { app_secret_enc: string }).app_secret_enc);
    const secrets: Secret[] = [
      { name: 'A token', value: ACCOUNT_A.token }, { name: 'A App Secret', value: ACCOUNT_A.appSecret }, { name: 'B token', value: ACCOUNT_B.token },
      { name: 'B App Secret', value: ACCOUNT_B.appSecret }, { name: 'PIN', value: PIN }, { name: 'OTP code', value: OTP_CODE },
      ...(sealedA ? [{ name: 'sealed token', value: sealedA }] : []), ...sealedRoutes.map((v, i) => ({ name: `sealed App Secret ${i}`, value: v })),
    ];
    // the token hint (last 4) is fine; the last 8 are not
    const leaks: string[] = [];
    for (const s of seen) {
      for (const h of hits(secrets, `${s.text}\n${s.headers}`)) leaks.push(`response «${s.label}» (${s.who}): ${h}`);
    }
    // the verify token and the hook key: only in the settings DTO (whatsapp:manage holders)
    const routes = (await platformDb().execute(sql`select hook_key, verify_token from wa_routes`)).rows as { hook_key: string; verify_token: string }[];
    const hookSecrets: Secret[] = routes.flatMap((r) => [{ name: 'hook key', value: r.hook_key }, { name: 'verify token', value: r.verify_token }]);
    for (const s of seen.filter((x) => !x.settingsDto)) for (const h of hits(hookSecrets, `${s.text}\n${s.headers}`)) leaks.push(`response «${s.label}»: ${h}`);
    expect(seen.filter((x) => x.settingsDto && x.who !== 'owner' && x.who !== 'admin')).toEqual([]);
    // logs, every level
    for (const line of w.logs()) for (const h of hits([...secrets, ...hookSecrets], line)) leaks.push(`log: ${h}: ${line.slice(0, 160)}`);
    // the rows that are not sealed columns
    for (const c of [w.a, w.b]) {
      const dump = JSON.stringify(await rowsOf(c, sql`select
        (select coalesce(json_agg(a), '[]') from audit_log a) as audit, (select coalesce(json_agg(n), '[]') from notifications n) as notifications,
        (select coalesce(json_agg(e.payload), '[]') from wa_webhook_events e) as events,
        (select coalesce(json_agg(json_build_object('e', o.last_error, 'p', o.payload, 'a', o.alt_payload)), '[]') from wa_outbox o) as outbox,
        (select coalesce(json_agg(json_build_object('t', m.error_title, 'b', m.body, 'x', m.extra)), '[]') from wa_messages m) as messages,
        (select coalesce(json_agg(s), '[]') from wa_otp_sends s) as otp,
        (select coalesce(json_agg(t), '[]') from wa_templates t) as templates,
        (select coalesce(json_agg(json_build_object('h', s.token_hint, 'c', s.last_test_code)), '[]') from wa_settings s) as settings`));
      for (const h of hits(secrets.filter((s) => !s.name.startsWith('sealed')), dump)) leaks.push(`center ${c.side} rows: ${h}`);
    }
    const platformDump = JSON.stringify((await platformDb().execute(sql`select
      (select coalesce(json_agg(o), '[]') from ops_alerts o) as alerts,
      (select coalesce(json_agg(json_build_object('k', r.hook_key, 'a', r.app_id, 'w', r.waba_id)), '[]') from wa_routes r) as routes`)).rows);
    for (const h of hits(secrets.filter((s) => !s.name.startsWith('sealed')), platformDump)) leaks.push(`platform rows: ${h}`);
    expect(leaks).toEqual([]);
    // the sealed columns are sealed (not the clear value)
    expect(sealedA && sealedA !== ACCOUNT_A.token && !sealedA.includes(ACCOUNT_A.token)).toBe(true);
    for (const v of sealedRoutes) expect(v.includes(ACCOUNT_A.appSecret) || v.includes(ACCOUNT_B.appSecret)).toBe(false);
    // the surface really ran: the error paths answered errors, the sends went out, a pause happened
    const status = (label: string) => seen.find((s) => s.label.startsWith(label))?.label.split('→ ')[1];
    expect([status('wrong secret'), status('B token on A'), status('meta down'), status('wrong pin'), status('right pin')]).toEqual(['422', '422', '503', '422', '200']);
    expect((await rowsOf(w.a, sql`select paused_reason from wa_settings`))[0]).toBeDefined();
    expect(w.logs().length).toBeGreaterThan(20);
  }, 120_000);
});
