/**
 * The fake Meta Graph + webhooks (wa-0) over real HTTP: M1 / M2 / C1 and the e2e trust it, so it is pinned here against
 * Meta's behaviour — debug_token (the app secret proven), the phone and its WABA, the subscription handshake, templates
 * submitted with the shared builders (whatsapp-templates.ts) and auto-approved / rejected / reclassified by SIGNED
 * webhooks, sends (named parameters checked, the 24-hour window, the pair rate limit, a locked account, a revoked
 * token, a number not on WhatsApp), status webhooks carrying biz_opaque_callback_data, inbound of every type with its
 * media behind the token, forged / duplicate / other-WABA deliveries, the PIN registration, media upload, read receipts
 * and the failure controls (a dropped answer after the message left: the in-doubt path).
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  WA_TEMPLATE_KINDS, WA_TEMPLATE_SET, templateMessage, templateParams, templateSubmissions, waOpaqueRef, type WaUtilityTemplateDef,
} from '@ecms/shared';
import { FAKE_META_ACCOUNT as A, signMetaWebhook, startFakeMetaGraph } from './fake-meta-graph.js';

const meta = await startFakeMetaGraph();
const V = 'v26.0';
const graph = async (method: string, path: string, o: { token?: string | null; body?: unknown; form?: FormData } = {}) => {
  const headers: Record<string, string> = {};
  if (o.token !== null) headers['authorization'] = `Bearer ${o.token ?? A.token}`;
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(`${meta.url}/${V}/${path}`, { method, headers, body: o.form ?? (o.body === undefined ? undefined : JSON.stringify(o.body)) });
  return { status: res.status, json: (await res.json()) as Record<string, any> };
};
const control = async <T = any>(path: string, body?: unknown): Promise<T> =>
  (await (await fetch(`${meta.url}${path}`, { method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body) })).json()) as T;

/** The center's webhook endpoint: answers the handshake for VERIFY, records every delivery with its signature check. */
const VERIFY = 'verify-token-123';
interface Hit { field: string; signatureOk: boolean; body: any }
const hits: Hit[] = [];
let receiver: Server;
let hookUrl = '';
const read = (req: IncomingMessage) => new Promise<Buffer>((r) => {
  const c: Buffer[] = [];
  req.on('data', (d: Buffer) => c.push(d));
  req.on('end', () => r(Buffer.concat(c)));
});
const waitFor = async (pred: () => boolean, ms = 3000) => {
  const t0 = Date.now();
  while (!pred()) {
    if (Date.now() - t0 > ms) throw new Error('timed out waiting for a webhook');
    await new Promise((r) => setTimeout(r, 10));
  }
};

beforeAll(async () => {
  receiver = createServer((req, res) => {
    void (async () => {
      const u = new URL(req.url ?? '/', 'http://x');
      if (req.method === 'GET') {
        const ok = u.searchParams.get('hub.mode') === 'subscribe' && u.searchParams.get('hub.verify_token') === VERIFY;
        res.writeHead(ok ? 200 : 403, { 'content-type': 'text/plain' });
        return void res.end(ok ? u.searchParams.get('hub.challenge') : 'no');
      }
      const raw = await read(req);
      const body = JSON.parse(raw.toString());
      hits.push({ field: body.entry?.[0]?.changes?.[0]?.field, signatureOk: req.headers['x-hub-signature-256'] === signMetaWebhook(A.appSecret, raw), body });
      res.writeHead(200);
      res.end();
    })();
  });
  await new Promise<void>((r) => receiver.listen(0, '127.0.0.1', () => r()));
  hookUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/api/public/wa/hook/${'k'.repeat(43)}`;
});
afterEach(async () => {
  await control('/__reset', {});
  hits.length = 0;
});
afterAll(async () => {
  await meta.close();
  receiver.closeAllConnections();
  await new Promise<void>((r) => receiver.close(() => r()));
});

const subscribe = async () => {
  const r = await fetch(`${meta.url}/${V}/${A.appId}/subscriptions?access_token=${A.appId}|${A.appSecret}`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ object: 'whatsapp_business_account', callback_url: hookUrl, verify_token: VERIFY, fields: 'messages,message_template_status_update' }),
  });
  return { status: r.status, json: (await r.json()) as Record<string, any> };
};
const approveAll = async () => {
  for (const kind of WA_TEMPLATE_KINDS) for (const sub of templateSubmissions(WA_TEMPLATE_SET[kind])) await graph('POST', `${A.wabaId}/message_templates`, { body: sub });
};

describe('the fake Meta Graph: credentials', () => {
  it('debug_token proves the app secret and lists the scopes; a revoked token is not valid', async () => {
    const ok = await fetch(`${meta.url}/${V}/debug_token?input_token=${A.token}&access_token=${A.appId}|${A.appSecret}`).then((r) => r.json()) as any;
    expect(ok.data).toMatchObject({ app_id: A.appId, is_valid: true, expires_at: 0, scopes: expect.arrayContaining(['whatsapp_business_messaging', 'whatsapp_business_management']) });
    const bad = await fetch(`${meta.url}/${V}/debug_token?input_token=${A.token}&access_token=${A.appId}|wrong`);
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as any).error.code).toBe(190);
    await control('/__accounts', { phoneNumberId: A.phoneNumberId, tokenRevoked: true });
    const revoked = await fetch(`${meta.url}/${V}/debug_token?input_token=${A.token}&access_token=${A.appId}|${A.appSecret}`).then((r) => r.json()) as any;
    expect(revoked.data.is_valid).toBe(false);
    expect((await graph('GET', A.phoneNumberId)).status).toBe(401);
  });

  it('a token of ANOTHER app: the app token\'s debug_token answers 400 #100 (as Meta); the token inspects itself; GET /{app} with the app token (a wrong secret: 190) or a token of that app', async () => {
    const OTHER = { phoneNumberId: '200000000000002', wabaId: '200000000000003', appId: '2000000000004', appSecret: 'b'.repeat(32), token: 'EAAotherAppToken0000000000000000000', appName: 'tadreb.live' };
    await control('/__accounts', OTHER);
    await control('/__accounts', { phoneNumberId: A.phoneNumberId, appName: 'mediafish' });
    const viaApp = await fetch(`${meta.url}/${V}/debug_token?input_token=${OTHER.token}&access_token=${A.appId}|${A.appSecret}`);
    expect(viaApp.status).toBe(400);
    expect(((await viaApp.json()) as any).error).toMatchObject({ code: 100, message: '(#100) The App_id in the input_token did not match the Viewing App' });
    const self = await fetch(`${meta.url}/${V}/debug_token?input_token=${OTHER.token}`, { headers: { authorization: `Bearer ${OTHER.token}` } }).then((r) => r.json()) as any;
    expect(self.data).toMatchObject({ app_id: OTHER.appId, is_valid: true });
    const app = await fetch(`${meta.url}/${V}/${A.appId}?fields=id,name&access_token=${A.appId}|${A.appSecret}`);
    expect([app.status, await app.json()]).toEqual([200, { id: A.appId, name: 'mediafish' }]);
    const badSecret = await fetch(`${meta.url}/${V}/${A.appId}?fields=id&access_token=${A.appId}|wrong`);
    expect([badSecret.status, ((await badSecret.json()) as any).error.code]).toEqual([400, 190]);
    expect(await fetch(`${meta.url}/${V}/${OTHER.appId}?fields=name`, { headers: { authorization: `Bearer ${OTHER.token}` } }).then((r) => r.json())).toEqual({ id: OTHER.appId, name: 'tadreb.live' });
    expect((await fetch(`${meta.url}/${V}/${A.appId}?fields=name`, { headers: { authorization: `Bearer ${OTHER.token}` } })).status).toBe(400);
  });

  it('a System User token generated in ANOTHER app holding this account\'s assets: #100 to the app token, its own app by self-inspection, the phone and the WABA reachable; POST subscribed_apps subscribes the TOKEN\'s app; the list with / without the configured app', async () => {
    await control('/__accounts', { phoneNumberId: A.phoneNumberId, appName: 'mediafish', tokenAppId: '9990000000001', tokenAppName: 'tadreb.live' });
    const viaApp = await fetch(`${meta.url}/${V}/debug_token?input_token=${A.token}&access_token=${A.appId}|${A.appSecret}`);
    expect([viaApp.status, ((await viaApp.json()) as any).error.code]).toEqual([400, 100]);
    const self = await graph('GET', `debug_token?input_token=${A.token}`);
    expect(self.json.data).toMatchObject({ app_id: '9990000000001', application: 'tadreb.live', is_valid: true });
    expect((await graph('GET', `${A.phoneNumberId}?fields=id`)).status).toBe(200);
    expect((await graph('GET', '9990000000001?fields=name')).json).toEqual({ id: '9990000000001', name: 'tadreb.live' });
    expect((await graph('GET', `${A.wabaId}/subscribed_apps`)).json).toEqual({ data: [] });
    await graph('POST', `${A.wabaId}/subscribed_apps`);
    expect((await graph('GET', `${A.wabaId}/subscribed_apps`)).json.data).toEqual([{ whatsapp_business_api_data: { id: '9990000000001', name: 'tadreb.live' } }]);
    await control('/__accounts', { phoneNumberId: A.phoneNumberId, subscribedAppIds: ['9990000000001', A.appId] });
    expect((await graph('GET', `${A.wabaId}/subscribed_apps`)).json.data.map((x: any) => x.whatsapp_business_api_data)).toEqual([
      { id: '9990000000001', name: 'tadreb.live' }, { id: A.appId, name: 'mediafish' },
    ]);
  });

  it('the phone\'s fields, the WABA\'s numbers; another account\'s token opens nothing; the PIN registers once', async () => {
    const phone = await graph('GET', `${A.phoneNumberId}?fields=display_phone_number,verified_name,quality_rating,messaging_limit_tier,platform_type`);
    expect(phone.json).toMatchObject({ id: A.phoneNumberId, verified_name: A.verifiedName, quality_rating: 'GREEN', messaging_limit_tier: 'TIER_1K', platform_type: 'CLOUD_API' });
    expect((await graph('GET', `${A.wabaId}/phone_numbers`)).json.data[0].id).toBe(A.phoneNumberId);
    await control('/__accounts', { phoneNumberId: '200000000000002', wabaId: '200000000000003', appId: '2000000000004', token: 'EAAotherCenterToken000000000000000', registered: false });
    expect((await graph('GET', A.phoneNumberId, { token: 'EAAotherCenterToken000000000000000' })).status).toBe(400);
    expect((await graph('GET', '200000000000002?fields=platform_type', { token: 'EAAotherCenterToken000000000000000' })).json.platform_type).toBe('NOT_APPLICABLE');
    expect((await graph('POST', '200000000000002/register', { token: 'EAAotherCenterToken000000000000000', body: { messaging_product: 'whatsapp', pin: '000000' } })).json.error.code).toBe(133005);
    expect((await graph('POST', '200000000000002/register', { token: 'EAAotherCenterToken000000000000000', body: { messaging_product: 'whatsapp', pin: A.pin } })).json).toEqual({ success: true });
    expect((await graph('GET', '200000000000002?fields=platform_type', { token: 'EAAotherCenterToken000000000000000' })).json.platform_type).toBe('CLOUD_API');
    expect((await graph('GET', A.phoneNumberId, { token: null })).status).toBe(401);
  });

  it('the subscription handshake: Meta checks the verify token first; the WABA subscribes the app', async () => {
    const bad = await fetch(`${meta.url}/${V}/${A.appId}/subscriptions?access_token=${A.appId}|${A.appSecret}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ object: 'whatsapp_business_account', callback_url: hookUrl, verify_token: 'wrong', fields: 'messages' }),
    });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as any).error.code).toBe(2200);
    expect((await subscribe()).json).toEqual({ success: true });
    expect((await graph('POST', `${A.wabaId}/subscribed_apps`)).json).toEqual({ success: true });
    expect((await graph('GET', `${A.wabaId}/subscribed_apps`)).json.data).toHaveLength(1);
  });

  it('GET the app\'s subscriptions: none, ours after the POST, another system\'s (a test sets it), inactive, an error', async () => {
    const list = async (secret = A.appSecret) => {
      const r = await fetch(`${meta.url}/${V}/${A.appId}/subscriptions?access_token=${A.appId}|${secret}`);
      return { status: r.status, json: (await r.json()) as Record<string, any> };
    };
    expect((await list()).json).toEqual({ data: [] });
    await subscribe();
    expect((await list()).json.data).toEqual([{ object: 'whatsapp_business_account', callback_url: hookUrl, active: true, fields: [{ name: 'messages', version: 'v26.0' }, { name: 'message_template_status_update', version: 'v26.0' }] }]);
    await control('/__accounts', { phoneNumberId: A.phoneNumberId, callbackUrl: 'https://odoo.example.com/whatsapp/webhook/abc?db=prod' });
    expect((await list()).json.data[0]).toMatchObject({ callback_url: 'https://odoo.example.com/whatsapp/webhook/abc?db=prod', active: true });
    await control('/__accounts', { phoneNumberId: A.phoneNumberId, callbackActive: false });
    expect((await list()).json.data[0]).toMatchObject({ active: false });
    const wrong = await list('wrong');
    expect([wrong.status, wrong.json.error.code]).toEqual([400, 190]);
    await control('/__faults', { path: '/subscriptions', kind: 'http500' });
    expect((await list()).status).toBe(500);
  });
});

describe('the fake Meta Graph: templates', () => {
  it('the shared set submits cleanly; each one is approved by a SIGNED webhook; a duplicate is refused', async () => {
    await subscribe();
    await approveAll();
    const n = WA_TEMPLATE_KINDS.length + 1; // the otp template in Arabic and English
    await waitFor(() => hits.filter((h) => h.field === 'message_template_status_update').length === n);
    expect(hits.every((h) => h.signatureOk)).toBe(true);
    expect(hits.map((h) => h.body.entry[0].changes[0].value.event)).toEqual(Array(n).fill('APPROVED'));
    const list = (await graph('GET', `${A.wabaId}/message_templates`)).json.data as { status: string; parameter_format: string; name: string }[];
    expect(list).toHaveLength(n);
    expect(list.every((t) => t.status === 'APPROVED')).toBe(true);
    const dup = await graph('POST', `${A.wabaId}/message_templates`, { body: templateSubmissions(WA_TEMPLATE_SET.absence)[0] });
    expect(dup.json.error.error_subcode).toBe(2388024);
  });

  it('Meta\'s rules: a parameter at the end, a missing example; rejected and reclassified by webhook', async () => {
    await subscribe();
    const [sub] = templateSubmissions(WA_TEMPLATE_SET.contact) as any[];
    const atEnd = { ...sub, name: 'x_end', components: [{ ...sub.components[0], text: 'نص ثم {{center}} {{student}}' }] };
    expect((await graph('POST', `${A.wabaId}/message_templates`, { body: atEnd })).json.error.error_subcode).toBe(2388299);
    const noExample = { ...sub, name: 'x_noex', components: [{ ...sub.components[0], example: { body_text_named_params: [] } }] };
    expect((await graph('POST', `${A.wabaId}/message_templates`, { body: noExample })).json.error.error_subcode).toBe(2388293);
    await control('/__env', { rejectTemplates: { ecms_due_v1: 'INVALID_FORMAT' }, reclassify: { ecms_contact_v1: 'MARKETING' } });
    await graph('POST', `${A.wabaId}/message_templates`, { body: templateSubmissions(WA_TEMPLATE_SET.due)[0] });
    await graph('POST', `${A.wabaId}/message_templates`, { body: sub });
    await waitFor(() => hits.length === 3);
    const values = hits.map((h) => ({ field: h.field, ...h.body.entry[0].changes[0].value }));
    expect(values).toEqual(expect.arrayContaining([
      expect.objectContaining({ field: 'message_template_status_update', message_template_name: 'ecms_due_v1', event: 'REJECTED', reason: 'INVALID_FORMAT' }),
      expect.objectContaining({ field: 'message_template_status_update', message_template_name: 'ecms_contact_v1', event: 'APPROVED' }),
      expect.objectContaining({ field: 'template_category_update', message_template_name: 'ecms_contact_v1', previous_category: 'UTILITY', new_category: 'MARKETING' }),
    ]));
  });
});

describe('the fake Meta Graph: sending', () => {
  const absence = WA_TEMPLATE_SET.absence as WaUtilityTemplateDef;
  const params = templateParams('absence', { student: 'يوسف', group: 'رياضيات', day: 'السبت', date: '03/10/2026', time: '4:00 م', center: 'مركز النور' });
  const sendTemplate = (to = '201012345678', p = params, opaque?: string) =>
    graph('POST', `${A.phoneNumberId}/messages`, { body: { messaging_product: 'whatsapp', to, type: 'template', template: templateMessage(absence, p), ...(opaque ? { biz_opaque_callback_data: opaque } : {}) } });
  const sendText = (to = '201012345678', text = 'السلام عليكم') =>
    graph('POST', `${A.phoneNumberId}/messages`, { body: { messaging_product: 'whatsapp', to, type: 'text', text: { body: text } } });

  it('an approved template with its named parameters: accepted, then sent / delivered webhooks carrying the opaque ref', async () => {
    await subscribe();
    await approveAll();
    const r = await sendTemplate('+201012345678', params, waOpaqueRef(42));
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ messaging_product: 'whatsapp', contacts: [{ wa_id: '201012345678' }], messages: [{ id: expect.stringMatching(/^wamid\./), message_status: 'accepted' }] });
    const wamid = r.json.messages[0].id;
    await waitFor(() => hits.filter((h) => h.body.entry[0].changes[0].value.statuses).length === 2);
    const statuses = hits.map((h) => h.body.entry[0].changes[0].value.statuses?.[0]).filter(Boolean);
    expect(statuses.map((s) => [s.id, s.status, s.biz_opaque_callback_data])).toEqual([[wamid, 'sent', 'o:42'], [wamid, 'delivered', 'o:42']]);
    // a missing / unknown parameter name: 132000; an unknown template: 132001
    const tpl = templateMessage(absence, params) as { components: { parameters: { parameter_name: string }[] }[] };
    const short = { ...tpl, components: [{ ...tpl.components[0], parameters: tpl.components[0]!.parameters.slice(1) }] };
    const renamed = { ...tpl, components: [{ ...tpl.components[0], parameters: tpl.components[0]!.parameters.map((x, i) => (i ? x : { ...x, parameter_name: 'name' })) }] };
    for (const template of [short, renamed]) {
      expect((await graph('POST', `${A.phoneNumberId}/messages`, { body: { messaging_product: 'whatsapp', to: '201099999999', type: 'template', template } })).json.error.code).toBe(132000);
    }
    expect((await graph('POST', `${A.phoneNumberId}/messages`, { body: { messaging_product: 'whatsapp', to: '201088888888', type: 'template', template: { name: 'nope', language: { code: 'ar' } } } })).json.error.code).toBe(132001);
    expect((await sendTemplate('201077777777', { ...params, student: 'سطر\nثانٍ' })).json.error.code).toBe(132000);
  });

  it('free text: outside the 24-hour window a failed webhook (131047); after an inbound message it goes; the window closes again', async () => {
    await subscribe();
    const r = await sendText();
    expect(r.status).toBe(200);
    await waitFor(() => hits.length === 1);
    expect(hits[0]!.body.entry[0].changes[0].value.statuses[0]).toMatchObject({ status: 'failed', errors: [{ code: 131047 }] });
    hits.length = 0;
    await control('/__inbound', { from: '201012345678', text: 'نعم' });
    await control('/__clock', { advanceMs: 7_000 });
    expect((await sendText()).status).toBe(200);
    await waitFor(() => hits.filter((h) => h.body.entry[0].changes[0].value.statuses).length === 2);
    await control('/__clock', { advanceMs: 25 * 3_600_000 });
    await control('/__env', { windowErrors: 'sync' });
    expect((await sendText()).json.error.code).toBe(131047);
  });

  it('the pair rate limit (6 s), a locked account (131031), a revoked token (401 / 190), a number not on WhatsApp (131026)', async () => {
    await subscribe();
    await approveAll();
    expect((await sendTemplate()).status).toBe(200);
    expect((await sendTemplate()).json.error.code).toBe(131056);
    await control('/__clock', { advanceMs: 6_000 });
    expect((await sendTemplate()).status).toBe(200);
    await control('/__env', { notOnWhatsApp: ['201055555555'] });
    expect((await sendTemplate('201055555555')).status).toBe(200);
    await waitFor(() => hits.some((h) => h.body.entry[0].changes[0].value.statuses?.[0]?.errors?.[0]?.code === 131026));
    await control('/__accounts', { phoneNumberId: A.phoneNumberId, locked: true });
    await control('/__clock', { advanceMs: 6_000 });
    expect((await sendTemplate()).json.error.code).toBe(131031);
    await control('/__accounts', { phoneNumberId: A.phoneNumberId, locked: false, tokenRevoked: true });
    const revoked = await sendTemplate();
    expect(revoked.status).toBe(401);
    expect(revoked.json.error.code).toBe(190);
  });

  it('a dropped answer after the message left (in doubt): recorded at Meta, resolved later by its status webhook', async () => {
    await subscribe();
    await approveAll();
    await control('/__faults', { path: '/messages', kind: 'drop_response', applied: true });
    await expect(sendTemplate('201012345678', params, waOpaqueRef(7))).rejects.toThrow();
    const [m] = await control<{ wamid: string; opaque: string }[]>('/__messages');
    expect(m).toMatchObject({ opaque: 'o:7' });
    await control('/__faults', [{ path: '/messages', kind: 'http500' }, { path: '/messages', kind: 'error', code: 190 }]);
    expect((await sendTemplate('201000000001')).status).toBe(500);
    expect((await sendTemplate('201000000002')).status).toBe(401);
    const calls = await control<{ version: string; path: string }[]>('/__calls');
    expect(calls.every((c) => c.version === V)).toBe(true);
    expect(JSON.stringify(calls)).not.toContain(A.token);
  });
});

describe('the fake Meta Graph: inbound, media, webhooks', () => {
  it('every inbound type, signed; media fetched with the token only; forged, duplicate and other-WABA deliveries', async () => {
    await subscribe();
    const types = ['text', 'image', 'document', 'audio', 'voice', 'video', 'sticker', 'location', 'reaction', 'button', 'order'];
    const out: { wamid: string; mediaId: string | null }[] = [];
    for (const type of types) out.push(await control('/__inbound', { from: '201012345678', type, text: 'إيقاف', media: Buffer.from(`bytes-${type}`).toString('base64'), filename: 'a.pdf', reactTo: 'wamid.X' }));
    await waitFor(() => hits.length === types.length);
    const msgs = hits.map((h) => h.body.entry[0].changes[0].value.messages[0]);
    expect(msgs.map((m) => m.type)).toEqual(['text', 'image', 'document', 'audio', 'audio', 'video', 'sticker', 'location', 'reaction', 'button', 'unsupported']);
    expect(hits.every((h) => h.signatureOk && h.body.entry[0].id === A.wabaId)).toBe(true);
    expect(hits[0]!.body.entry[0].changes[0].value.contacts[0]).toMatchObject({ wa_id: '201012345678' });
    expect(msgs[4].audio.voice).toBe(true);
    const doc = out[2]!;
    const info = await graph('GET', doc.mediaId!);
    expect(info.json).toMatchObject({ mime_type: 'application/pdf', file_size: 'bytes-document'.length, messaging_product: 'whatsapp' });
    const bytes = await fetch(info.json.url, { headers: { authorization: `Bearer ${A.token}` } });
    expect(await bytes.text()).toBe('bytes-document');
    expect((await fetch(info.json.url)).status).toBe(401);
    hits.length = 0;
    await control('/__inbound', { from: '201012345678', text: 'x', forged: true });
    await control('/__inbound', { from: '201012345678', text: 'y', duplicate: true });
    await control('/__inbound', { from: '201012345678', text: 'z', wabaId: '999999999999999', phoneNumberId: '888888888888888' });
    await waitFor(() => hits.length === 4);
    expect(hits[0]!.signatureOk).toBe(false);
    expect(hits[1]!.body).toEqual(hits[2]!.body);
    expect(hits[3]!.body.entry[0].id).toBe('999999999999999');
    expect(hits[3]!.body.entry[0].changes[0].value.metadata.phone_number_id).toBe('888888888888888');
  });

  it('outbound media upload (multipart), read receipts, the quality webhook', async () => {
    await subscribe();
    const form = new FormData();
    form.set('messaging_product', 'whatsapp');
    form.set('type', 'image/jpeg');
    form.set('file', new Blob([Buffer.from('jpeg-bytes')], { type: 'image/jpeg' }), 'a.jpg');
    const up = await graph('POST', `${A.phoneNumberId}/media`, { form });
    expect(up.json.id).toMatch(/^\d+$/);
    expect((await graph('GET', up.json.id)).json).toMatchObject({ mime_type: 'image/jpeg', file_size: 10 });
    expect((await graph('POST', `${A.phoneNumberId}/messages`, { body: { messaging_product: 'whatsapp', status: 'read', message_id: 'wamid.Z' } })).json).toEqual({ success: true });
    await control('/__quality', { event: 'DOWNGRADE', quality: 'YELLOW' });
    await waitFor(() => hits.length === 1);
    expect(hits[0]).toMatchObject({ field: 'phone_number_quality_update', signatureOk: true });
    expect((await graph('GET', A.phoneNumberId)).json.quality_rating).toBe('YELLOW');
  });
});
