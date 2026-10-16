/**
 * Q5 — area 2, the LOGS of the real API process in PRODUCTION mode (stack.ts: `node dist/main.js`, NODE_ENV=production,
 * JSON lines on stdout / stderr at every level — the ConsoleLogger's default —, the fake Meta and the fake Odoo behind
 * local TLS proxies). The WhatsApp surface runs end to end and its failure paths too — wrong credentials, Meta down,
 * the handshake with the verify token in the query (a right and a wrong one), Meta's signed deliveries (template
 * approvals, inbound text and image, statuses), forged and replayed hooks, the inbox, a one-click send, portal codes from
 * the center's number and, Meta refusing, through Odoo, a token Meta revokes (the pause), rotate, disconnect — and the
 * process output must hold NO Meta token, App Secret, verify token, hook key, PIN or OTP code, in any spelling
 * (production's request log redacts the hook key to `:token`; Caddy's access log skips the path: deploy/caddy/api.caddy,
 * pinned by scripts/test/caddy.spec.ts). Artefact: .tmp/qa/wa-qa/production-api.log.
 */
import './qa-env.js';
import { afterAll, describe, expect, it } from 'vitest';
import { WHATSAPP_PROCESSOR_NOTICE } from '@ecms/shared';
import { FAKE_META_ACCOUNT, signMetaWebhook } from '../../fakes/fake-meta-graph.js';
import { artefact, openWaStack, platformDb, sql, type WaStack } from './stack.js';

const s: WaStack = await openWaStack({ mode: 'production' });
afterAll(async () => {
  if (s.up) await s.end();
}, 180_000);

const PIN = '604913';
const acc = FAKE_META_ACCOUNT;

function spellings(v: string): string[] {
  const b64 = Buffer.from(v).toString('base64');
  return [...new Set([v, b64, b64.replace(/=+$/, ''), Buffer.from(v).toString('base64url'), encodeURIComponent(v)])].filter((x) => x.length >= 6);
}

describe.skipIf(!s.up)('the production process logs (every level) never hold a WhatsApp secret', () => {
  it('the whole surface and its failure paths; then the output is searched', async () => {
    const c = s.a;
    await s.start('new');
    const owner = await s.staffToken(c, 'owner');
    const admin = await s.staffToken(c, 'admin');
    const call = (method: string, path: string, body?: unknown, token: string | null = owner) => s.call(method, path, { center: c, token, body });
    await s.listWa([c.tenant.id]);
    await s.control('/__accounts', { phoneNumberId: acc.phoneNumberId, pin: PIN, registered: false });
    const creds = { phoneNumberId: acc.phoneNumberId, wabaId: acc.wabaId, appId: acc.appId, token: acc.token, appSecret: acc.appSecret };
    // failure paths
    expect((await call('PUT', '/api/whatsapp/settings', { ...creds, appSecret: 'e'.repeat(32) })).status).toBe(422);
    await s.control('/__faults', { path: 'debug_token', kind: 'http500', times: 2 });
    expect((await call('PUT', '/api/whatsapp/settings', creds)).status).toBe(503);
    await call('POST', '/api/whatsapp/settings/test', creds, admin);
    // connect
    expect((await call('PUT', '/api/whatsapp/settings', creds)).status).toBe(200);
    expect((await call('POST', '/api/whatsapp/settings/accept-notice', { version: WHATSAPP_PROCESSOR_NOTICE.version })).status).toBe(200);
    expect((await call('POST', '/api/whatsapp/settings/register', { pin: '000000' }, admin)).status).toBe(422);
    expect((await call('POST', '/api/whatsapp/settings/register', { pin: PIN }, admin)).status).toBe(200);
    const route = (await platformDb().execute(sql`select hook_key, verify_token from wa_routes where tenant_id = ${c.tenant.id}`)).rows[0] as { hook_key: string; verify_token: string };
    // production: the hook URL is https://<platform host>/… — Meta (the fake) reaches this process directly
    const hook = `http://127.0.0.1:${s.api!.port}/api/public/wa/hook/${route.hook_key}`;
    await s.control('/__accounts', { phoneNumberId: acc.phoneNumberId, callbackUrl: hook, verifyToken: route.verify_token });
    // the handshake, through the request log: the right verify token, a wrong one
    expect((await s.call('GET', `/api/public/wa/hook/${route.hook_key}?hub.mode=subscribe&hub.verify_token=${route.verify_token}&hub.challenge=4242`, { host: 'ecms.localhost' })).text).toBe('4242');
    expect((await s.call('GET', `/api/public/wa/hook/${route.hook_key}?hub.mode=subscribe&hub.verify_token=${route.verify_token}x&hub.challenge=4242`, { host: 'ecms.localhost' })).status).toBe(403);
    expect((await call('PUT', '/api/whatsapp/settings', { enabled: true, chatEnabled: true, otpEnabled: true, readReceipts: true })).status).toBe(200);
    expect((await call('POST', '/api/whatsapp/templates/submit', undefined, admin)).status).toBe(200);
    const n = async (q: ReturnType<typeof sql>) => Number(((await c.db.execute(q)).rows[0] as { n: number }).n);
    for (let i = 0; i < 300 && (await n(sql`select count(*)::int as n from wa_templates where status = 'approved'`)) < (await n(sql`select count(*)::int as n from wa_templates`)); i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    // inbound: text, an image (downloaded with the token), a forged and a replayed delivery
    await s.control('/__inbound', { from: '+201000000101', text: 'السلام عليكم' });
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('JFIF production logs')]);
    await s.control('/__inbound', { from: '+201000000101', type: 'image', media: jpeg.toString('base64'), mime: 'image/jpeg', duplicate: true });
    await s.control('/__inbound', { from: '+201000000101', text: 'مزورة', forged: true });
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [] });
    await s.call('POST', `/api/public/wa/hook/${route.hook_key}`, { host: 'ecms.localhost', rawBody: raw, headers: { 'x-hub-signature-256': signMetaWebhook('wrong', raw) } });
    for (let i = 0; i < 100 && (await n(sql`select count(*)::int as n from wa_media where status = 'stored'`)) < 1; i++) await new Promise((r) => setTimeout(r, 100));
    const conv = ((await c.db.execute(sql`select id from wa_conversations limit 1`)).rows[0] as { id: number }).id;
    expect((await call('GET', '/api/chat/conversations')).status).toBe(200);
    expect((await call('POST', `/api/chat/conversations/${conv}/read`)).status).toBe(200);
    expect((await call('POST', `/api/chat/conversations/${conv}/messages`, { clientKey: 'q5wLogsClientKey00000001', text: 'وعليكم السلام' })).status).toBe(200);
    const sent = await call('POST', '/api/reminders/send', { kind: 'absence', studentId: c.seed.students.s1, ref: { sessionId: c.seed.sessionToday }, clientKey: 'q5wLogsClientKey00000002' });
    expect(sent.status, sent.text).toBe(200);
    // portal codes: the center's number; then Meta refusing (132001) → Odoo with the same code
    expect((await s.call('POST', '/api/portal/auth/request', { center: c, body: { phone: '01000000103' } })).status).toBe(200);
    await s.control('/__faults', { path: '/messages', kind: 'error', code: 132001, times: 1 });
    expect((await s.call('POST', '/api/portal/auth/request', { center: c, body: { phone: '01000000104' } })).status).toBe(200);
    for (let i = 0; i < 100 && s.odoo.fake.deliveries.length < 1; i++) await new Promise((r) => setTimeout(r, 50));
    // a token Meta revokes: the next send pauses the center; the probe test; rotate; disconnect
    await s.control('/__accounts', { phoneNumberId: acc.phoneNumberId, tokenRevoked: true });
    await call('POST', `/api/chat/conversations/${conv}/messages`, { clientKey: 'q5wLogsClientKey00000003', text: 'هل وصلت؟' });
    for (let i = 0; i < 100 && !(await n(sql`select count(*)::int as n from wa_settings where paused_reason is not null`)); i++) await new Promise((r) => setTimeout(r, 100));
    await call('POST', '/api/whatsapp/settings/test', undefined, admin);
    expect((await call('POST', '/api/whatsapp/settings/rotate-hook')).status).toBe(200);
    expect((await call('DELETE', '/api/whatsapp/settings')).status).toBe(204);
    await new Promise((r) => setTimeout(r, 500));
    await s.stop();

    const output = lastOutput.value;
    artefact('production-api.log', output);
    const codes = [
      ...(await s.control<any[]>('/__messages')).filter((m) => m.body?.template?.name === 'ecms_otp_v1').map((m) => String(m.body.template.components[0].parameters[0].text)),
      ...s.odoo.fake.deliveries.map((d: { code: string }) => d.code),
    ];
    expect(codes.length, 'codes from the center number and from Odoo').toBeGreaterThanOrEqual(2);
    const secrets: [string, string][] = [
      ['token', acc.token], ['App Secret', acc.appSecret], ['verify token', route.verify_token], ['hook key', route.hook_key], ['PIN', PIN],
      ...codes.map((x, i) => [`code ${i}`, x] as [string, string]),
    ];
    const lines = output.split('\n');
    const leaks: string[] = [];
    for (const [name, v] of secrets) for (const sp of spellings(v)) for (const l of lines) if (l.includes(sp)) leaks.push(`${name}: ${l.slice(0, 200)}`);
    expect(leaks).toEqual([]);
    // the output really is the production logger's (JSON lines, the request log with the key redacted)
    expect(lines.filter((l) => l.startsWith('{')).length).toBeGreaterThan(20);
    expect(output).toContain('/api/public/wa/hook/:token');
    expect(output).toMatch(/whatsapp webhook refused/);
    // nor a guardian's number, in any spelling the run used
    for (const p of ['+201000000101', '201000000101', '01000000101', '+201000000103', '01000000103', '+201000000104', '01000000104']) expect(output).not.toContain(p);
  }, 240_000);

  it('Q5-L1: Meta unreachable while saving (503 wa_graph_unavailable, an expected state) is a warning — not an error line with a stack trace', () => {
    expect(lastOutput.value, 'the previous test ran').not.toBe('');
    const errors = lastOutput.value.split('\n').filter((l) => l.includes('"level":"error"') && l.includes('/api/whatsapp/settings'));
    expect(errors.map((l) => l.slice(0, 160))).toEqual([]);
  });
});

/** The output of the stopped process (stack.stop() forgets it; captured through the start hook below). */
const lastOutput = { value: '' };
if (s.up) {
  const stop = s.stop.bind(s);
  s.stop = async () => {
    lastOutput.value = s.api?.output() ?? lastOutput.value;
    await stop();
  };
}
