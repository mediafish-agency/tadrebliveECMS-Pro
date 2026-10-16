/**
 * Q5 — area 2 ISOLATION (docs/CONTRACTS.md «Phase 5 — step 0 wa-0» Q's row: «a webhook of center A never lands in B;
 * other-WABA entries dropped; teachers 403 everywhere and no `chat` frames»), on the QA world: two real centers, BOTH
 * listed and connected (A = the fake's default account, B = ACCOUNT_B: another app, App Secret, WABA, number), their
 * inboxes on, the SAME guardian numbers and the same student / conversation ids in both.
 *   1. the webhook: A's key / signature / WABA / phone never inject into B (cross-key, cross-signature, foreign entries in
 *      a mixed delivery, a `messages` change without metadata, messages smuggled in another field, B's opaque ref / wamid
 *      through A's hook, the handshake with the other center's verify token, malformed and rotated keys);
 *   2. the inbox: DTOs, writes, media and SSE frames never cross centers (same ids, same numbers);
 *   3. teacher-limited users (incl. a custom role granting chat:* + whatsapp:manage), the accountant, an inactive account,
 *      another center's token, no token — on EVERY /api/chat and /api/whatsapp route (read from AppModule's metadata);
 *      teacher-limited streams receive no `chat` and no `wa_status` frame.
 * Tests named `Q5-I<n>` expose a filed bug.
 */
import './qa-env.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { apiRoutes } from '../../auth/routes-of.js';
import { signMetaWebhook } from '../../fakes/fake-meta-graph.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { privateWaPrefix } from '../../../src/core/storage/object-store.js';
import {
  ACCOUNT_A, ACCOUNT_B, PH, addSession, approveTemplates, clientKey, connect, drain, eventsCount, inbound, mark, metaMessages, oneOf, openQaWorld,
  resetQa, rowsOf, sql, until, type Host, type QaCenter, type QaWorld, type Who,
} from './qa-world.js';

const w: QaWorld = await openQaWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);
beforeEach(async () => {
  if (w.up) await resetQa(w);
}, 60_000);

/* ------------------------------------------------------------------ helpers */

const route = async (c: QaCenter) => (await platformDb().execute(sql`select hook_key, verify_token, forged_count from wa_routes where tenant_id = ${c.tenant.id}`))
  .rows[0] as { hook_key: string; verify_token: string; forged_count: number };

/** POST a raw body to a hook key with a signature (or none). */
async function postHook(key: string, raw: string, signature: string | null): Promise<number> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (signature) headers['x-hub-signature-256'] = signature;
  const r = await fetch(`${w.base}/api/public/wa/hook/${key}`, { method: 'POST', headers, body: raw });
  await r.body?.cancel();
  return r.status;
}

const ts = () => String(Math.floor(Date.now() / 1000));
let wamidSeq = 0;
const wamid = () => `wamid.Q5ISO${Date.now()}${++wamidSeq}`;
const meta = (phoneNumberId: string) => ({ messaging_product: 'whatsapp', metadata: { display_phone_number: '201000000001', phone_number_id: phoneNumberId } });
const textMsg = (from: string, body: string, id = wamid()) => ({ from: from.replace('+', ''), id, timestamp: ts(), type: 'text', text: { body } });
const entry = (waba: string, ...changes: unknown[]) => ({ id: waba, changes });
const body = (...entries: unknown[]) => JSON.stringify({ object: 'whatsapp_business_account', entry: entries });

const waCounts = async (c: QaCenter) => ({
  events: await eventsCount(c),
  conversations: Number((await oneOf(c, sql`select count(*)::int as n from wa_conversations`)).n),
  messages: Number((await oneOf(c, sql`select count(*)::int as n from wa_messages`)).n),
});

/** Both centers' next conversation / message / media ids the same (each database numbers its own rows). */
async function sameIds(): Promise<void> {
  for (const c of [w.a, w.b]) {
    for (const t of ['wa_conversations', 'wa_messages', 'wa_media']) await c.db.execute(sql.raw(`select setval(pg_get_serial_sequence('${t}', 'id'), 700000)`));
  }
}

async function bothConnected(o: { chat?: boolean } = {}): Promise<void> {
  await approveTemplates(w, 'a', { chat: o.chat ?? true });
  await approveTemplates(w, 'b', { chat: o.chat ?? true });
}

/* ================================================================== 1. the webhook */

describe.skipIf(!w.up)('1. the webhook: one center\'s key, signature, WABA or phone never reaches the other', () => {
  it('cross-key / cross-signature: an A-signed body on B\'s key (and the reverse) is 401, stored nowhere; only the KEY\'s route counts it forged', async () => {
    await bothConnected();
    const [ra, rb] = [await route(w.a), await route(w.b)];
    const [a0, b0] = [await waCounts(w.a), await waCounts(w.b)];
    const toB = body(entry(ACCOUNT_B.wabaId, { field: 'messages', value: { ...meta(ACCOUNT_B.phoneNumberId), messages: [textMsg(PH.guardian, 'حقن من مركز آخر')] } }));
    expect(await postHook(rb.hook_key, toB, signMetaWebhook(ACCOUNT_A.appSecret, toB))).toBe(401);
    const toA = body(entry(ACCOUNT_A.wabaId, { field: 'messages', value: { ...meta(ACCOUNT_A.phoneNumberId), messages: [textMsg(PH.guardian, 'حقن معاكس')] } }));
    expect(await postHook(ra.hook_key, toA, signMetaWebhook(ACCOUNT_B.appSecret, toA))).toBe(401);
    // unsigned, a signature of other bytes, an upper-case hex of the right one is fine (Meta's is lower-case), sha1
    expect(await postHook(ra.hook_key, toA, null)).toBe(401);
    expect(await postHook(ra.hook_key, toA, signMetaWebhook(ACCOUNT_A.appSecret, `${toA} `))).toBe(401);
    expect(await postHook(ra.hook_key, toA, signMetaWebhook(ACCOUNT_A.appSecret, toA).replace('sha256=', 'sha1='))).toBe(401);
    expect(await waCounts(w.a)).toEqual(a0);
    expect(await waCounts(w.b)).toEqual(b0);
    expect((await route(w.b)).forged_count).toBe(rb.forged_count + 1);
    expect((await route(w.a)).forged_count).toBe(ra.forged_count + 4);
  });

  it('A\'s own key and signature carrying B\'s WABA or B\'s phone: dropped (200, nothing stored in A, nothing in B)', async () => {
    await bothConnected();
    const ra = await route(w.a);
    const [a0, b0] = [await waCounts(w.a), await waCounts(w.b)];
    const variants = [
      // B's WABA and B's phone
      body(entry(ACCOUNT_B.wabaId, { field: 'messages', value: { ...meta(ACCOUNT_B.phoneNumberId), messages: [textMsg(PH.guardian, 'B كاملة')] } })),
      // A's WABA, B's phone
      body(entry(ACCOUNT_A.wabaId, { field: 'messages', value: { ...meta(ACCOUNT_B.phoneNumberId), messages: [textMsg(PH.guardian, 'هاتف B')] } })),
      // B's WABA, A's phone
      body(entry(ACCOUNT_B.wabaId, { field: 'messages', value: { ...meta(ACCOUNT_A.phoneNumberId), messages: [textMsg(PH.guardian, 'حساب B')] } })),
      // a `messages` change without metadata
      body(entry(ACCOUNT_A.wabaId, { field: 'messages', value: { messaging_product: 'whatsapp', messages: [textMsg(PH.guardian, 'بلا metadata')] } })),
      // B's template status
      body(entry(ACCOUNT_B.wabaId, { field: 'message_template_status_update', value: { event: 'REJECTED', message_template_name: 'ecms_absence_v1', message_template_language: 'ar', reason: 'ABUSIVE_CONTENT' } })),
    ];
    for (const v of variants) expect(await postHook(ra.hook_key, v, signMetaWebhook(ACCOUNT_A.appSecret, v))).toBe(200);
    await drain(w.a);
    await drain(w.b);
    expect(await waCounts(w.a)).toEqual(a0);
    expect(await waCounts(w.b)).toEqual(b0);
    for (const c of [w.a, w.b]) expect(await rowsOf(c, sql`select distinct status from wa_templates`)).toEqual([{ status: 'approved' }]);
  });

  it('a mixed delivery keeps exactly A\'s part: A\'s messages + statuses + template update stored; B\'s entries / changes dropped; messages smuggled into another field never become inbox rows', async () => {
    await bothConnected();
    const ra = await route(w.a);
    const b0 = await waCounts(w.b);
    const mine = wamid();
    const v = body(
      entry(ACCOUNT_A.wabaId,
        { field: 'messages', value: { ...meta(ACCOUNT_A.phoneNumberId), contacts: [{ wa_id: PH.guardian.slice(1), profile: { name: 'ولي أمر أ' } }], messages: [textMsg(PH.guardian, 'رسالة أ', mine)] } },
        { field: 'messages', value: { ...meta(ACCOUNT_B.phoneNumberId), messages: [textMsg(PH.s3g, 'رسالة إلى هاتف ب')] } },
        // an account update carrying a messages array: not an inbound message
        { field: 'account_update', value: { event: 'VERIFIED_ACCOUNT', messages: [textMsg(PH.stranger, 'مهرّبة')] } },
        { field: 'message_template_status_update', value: { event: 'PAUSED', message_template_name: 'ecms_due_v1', message_template_language: 'ar', reason: 'NONE' } }),
      entry(ACCOUNT_B.wabaId,
        { field: 'messages', value: { ...meta(ACCOUNT_B.phoneNumberId), messages: [textMsg(PH.guardian, 'رسالة ب')] } },
        { field: 'message_template_status_update', value: { event: 'PAUSED', message_template_name: 'ecms_absence_v1', message_template_language: 'ar', reason: 'NONE' } }),
    );
    expect(await postHook(ra.hook_key, v, signMetaWebhook(ACCOUNT_A.appSecret, v))).toBe(200);
    const [ev] = await rowsOf(w.a, sql`select payload from wa_webhook_events order by id desc limit 1`);
    const kept = JSON.stringify(ev.payload);
    expect(kept).not.toContain(ACCOUNT_B.wabaId);
    expect(kept).not.toContain(ACCOUNT_B.phoneNumberId);
    expect(kept).not.toContain('رسالة ب');
    expect(kept).not.toContain('رسالة إلى هاتف ب');
    await drain(w.a);
    await drain(w.b);
    expect(await rowsOf(w.a, sql`select body from wa_messages where direction = 'in' order by id`)).toEqual([{ body: 'رسالة أ' }]);
    expect(await rowsOf(w.a, sql`select phone_e164 from wa_conversations`)).toEqual([{ phone_e164: PH.guardian }]);
    expect((await oneOf(w.a, sql`select status from wa_templates where name = 'ecms_due_v1' and language = 'ar'`)).status).toBe('paused');
    expect((await oneOf(w.a, sql`select status from wa_templates where name = 'ecms_absence_v1' and language = 'ar'`)).status).toBe('approved');
    expect(await waCounts(w.b)).toEqual(b0);
    expect(await rowsOf(w.b, sql`select distinct status from wa_templates`)).toEqual([{ status: 'approved' }]);
  });

  it('B\'s outbox id / wamid in a status through A\'s hook never moves B\'s row (B\'s in-doubt send stays in doubt until B\'s own status)', async () => {
    await bothConnected();
    // an in-doubt send in B (Meta took it, the answer was lost)
    const { row } = await inbound(w, { from: PH.guardian, text: 'مرحبًا' }, 'b');
    await w.control('/__env', { autoStatuses: false });
    await w.control('/__faults', { path: '/messages', kind: 'drop_response', applied: true });
    const r = await w.call('POST', `/api/chat/conversations/${row.conversation_id}/messages`, { host: 'b', body: { clientKey: clientKey(), text: 'رد المركز ب' } });
    expect(r.status, r.text).toBe(200);
    await drain(w.b);
    const ob = await oneOf(w.b, sql`select id, status from wa_outbox`);
    expect(ob.status).toBe('in_doubt');
    const sentB = (await metaMessages(w)).find((m) => m.phoneNumberId === ACCOUNT_B.phoneNumberId)!;
    // the same numeric outbox id and B's wamid, sent through A's hook with A's signature
    const ra = await route(w.a);
    const st = body(entry(ACCOUNT_A.wabaId, { field: 'messages', value: { ...meta(ACCOUNT_A.phoneNumberId), statuses: [
      { id: sentB.wamid, status: 'delivered', timestamp: ts(), recipient_id: PH.guardian.slice(1), biz_opaque_callback_data: `o:${ob.id}` }] } }));
    expect(await postHook(ra.hook_key, st, signMetaWebhook(ACCOUNT_A.appSecret, st))).toBe(200);
    await drain(w.a);
    await drain(w.b);
    expect((await oneOf(w.b, sql`select status from wa_outbox where id = ${ob.id}`)).status).toBe('in_doubt');
    // B's own status resolves it
    await w.control('/__status', { wamid: sentB.wamid, status: 'sent' });
    await until(async () => (await oneOf(w.b, sql`select count(*)::int as n from wa_webhook_events where processed_at is null`)).n > 0, 5000, 'B\'s status');
    await drain(w.b);
    expect((await oneOf(w.b, sql`select status from wa_outbox where id = ${ob.id}`)).status).toBe('sent');
  });

  it('the handshake: the other center\'s verify token 403; a malformed or unknown key 404; a rotated key 404 at once for GET and POST (cached or not)', async () => {
    await bothConnected();
    const [ra, rb] = [await route(w.a), await route(w.b)];
    const hs = (key: string, token: string, challenge = '1234567') => fetch(`${w.base}/api/public/wa/hook/${key}?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(token)}&hub.challenge=${challenge}`);
    expect((await hs(ra.hook_key, rb.verify_token)).status).toBe(403);
    const ok = await hs(ra.hook_key, ra.verify_token);
    expect([ok.status, await ok.text()]).toEqual([200, '1234567']);
    expect((await hs(ra.hook_key, ra.verify_token, '<script>')).status).toBe(403);
    for (const bad of ['short', `${ra.hook_key}x`, ra.hook_key.slice(0, -1), '../../health', 'A'.repeat(43)]) {
      expect([bad, (await hs(encodeURIComponent(bad), ra.verify_token)).status]).toEqual([bad, 404]);
    }
    // warm the route cache with a POST, then rotate
    const v = body(entry(ACCOUNT_A.wabaId, { field: 'messages', value: { ...meta(ACCOUNT_A.phoneNumberId), messages: [textMsg(PH.guardian, 'قبل التدوير')] } }));
    expect(await postHook(ra.hook_key, v, signMetaWebhook(ACCOUNT_A.appSecret, v))).toBe(200);
    expect((await w.call('POST', '/api/whatsapp/settings/rotate-hook', { who: 'owner' })).status).toBe(200);
    const v2 = body(entry(ACCOUNT_A.wabaId, { field: 'messages', value: { ...meta(ACCOUNT_A.phoneNumberId), messages: [textMsg(PH.guardian, 'بعد التدوير')] } }));
    expect(await postHook(ra.hook_key, v2, signMetaWebhook(ACCOUNT_A.appSecret, v2))).toBe(404);
    expect((await hs(ra.hook_key, ra.verify_token)).status).toBe(404);
    const fresh = await route(w.a);
    expect(fresh.hook_key).not.toBe(ra.hook_key);
    expect(await postHook(fresh.hook_key, v2, signMetaWebhook(ACCOUNT_A.appSecret, v2))).toBe(200);
  });
});

/* ================================================================== 2. the inbox */

describe.skipIf(!w.up)('2. the inbox never crosses centers (the same numbers, the same ids)', () => {
  it('DTOs: each host shows its own conversation 1, its own messages and matches; B\'s students never in A\'s matches (and the reverse)', async () => {
    await bothConnected();
    await sameIds();
    const ia = await inbound(w, { from: PH.guardian, text: 'سؤال إلى النور' }, 'a');
    const ib = await inbound(w, { from: PH.guardian, text: 'سؤال إلى الأمل' }, 'b');
    expect(ia.row.conversation_id).toBe(ib.row.conversation_id);
    const id = ia.row.conversation_id as number;
    for (const [host, mineText, otherText, mineName, otherName] of [
      ['a', 'سؤال إلى النور', 'سؤال إلى الأمل', 'يوسف أحمد', 'طالب المركز الآخر'],
      ['b', 'سؤال إلى الأمل', 'سؤال إلى النور', 'طالب المركز الآخر', 'يوسف أحمد'],
    ] as const) {
      const list = await w.call('GET', '/api/chat/conversations', { host });
      const conv = await w.call('GET', `/api/chat/conversations/${id}`, { host });
      const thread = await w.call('GET', `/api/chat/conversations/${id}/messages`, { host });
      const search = await w.call('GET', `/api/chat/conversations?q=${encodeURIComponent(otherName.split(' ')[0]!)}`, { host });
      const all = [list.text, conv.text, thread.text].join('\n');
      expect(all).toContain(mineText);
      expect(all).toContain(mineName);
      expect(all).not.toContain(otherText);
      expect(all).not.toContain(otherName);
      expect(search.json.items.map((c: any) => c.matches.map((m: any) => m.name)).flat()).not.toContain(otherName);
    }
  });

  it('writes on B with A\'s ids (PATCH, read, messages, media, delete) only ever touch B\'s rows', async () => {
    await bothConnected();
    await sameIds();
    const ia = await inbound(w, { from: PH.guardian, text: 'أ' }, 'a');
    const ib = await inbound(w, { from: PH.guardian, text: 'ب' }, 'b');
    expect(ia.row.conversation_id).toBe(ib.row.conversation_id);
    // A's second conversation: an id B does not have
    await inbound(w, { from: PH.stranger, text: 'غريب في أ' }, 'a');
    const stranger = (await oneOf(w.a, sql`select id from wa_conversations where phone_e164 = ${PH.stranger}`)).id as number;
    const snapA = async () => rowsOf(w.a, sql`select c.id, c.status, c.assigned_to, c.unread, (select count(*)::int from wa_messages m where m.conversation_id = c.id) as n
      from wa_conversations c order by c.id`);
    const before = await snapA();
    // A's second conversation id does not exist in B
    for (const [m, p, b] of [
      ['PATCH', `/api/chat/conversations/${stranger}`, { status: 'closed' }], ['POST', `/api/chat/conversations/${stranger}/read`, undefined],
      ['POST', `/api/chat/conversations/${stranger}/messages`, { clientKey: clientKey(), text: 'x' }], ['DELETE', `/api/chat/conversations/${stranger}`, undefined],
      ['GET', `/api/chat/conversations/${stranger}`, undefined], ['GET', `/api/chat/conversations/${stranger}/messages`, undefined],
    ] as const) {
      const r = await w.call(m, p, { host: 'b', who: 'owner', body: b });
      expect([m, p, r.status, r.json?.code]).toEqual([m, p, 404, 'chat_not_found']);
    }
    // the shared id 1: B's own row changes, A's never
    const id = ia.row.conversation_id as number;
    expect((await w.call('PATCH', `/api/chat/conversations/${id}`, { host: 'b', body: { status: 'closed', assignTo: w.b.users.secretary, optedOut: true } })).status).toBe(200);
    expect((await w.call('POST', `/api/chat/conversations/${id}/read`, { host: 'b' })).status).toBe(200);
    expect((await w.call('DELETE', `/api/chat/conversations/${id}`, { host: 'b', who: 'owner' })).status).toBe(204);
    expect(await snapA()).toEqual(before);
    expect(await rowsOf(w.a, sql`select phone_e164 from wa_optouts`)).toEqual([]);
    expect(await rowsOf(w.b, sql`select phone_e164 from wa_optouts`)).toEqual([{ phone_e164: PH.guardian }]);
  });

  it('the media proxy: A\'s stored image never on B\'s host — B\'s row forged with A\'s key 404, rows not `stored` 404', async () => {
    await bothConnected();
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF q5 isolation')]);
    const img = await inbound(w, { from: PH.guardian, type: 'image', media: jpeg.toString('base64'), mime: 'image/jpeg' }, 'a');
    const m = await oneOf(w.a, sql`select id, storage_key, status from wa_media where id = ${img.row.media_id}`);
    expect(m.status).toBe('stored');
    expect(m.storage_key.startsWith(privateWaPrefix(w.a.tenant.id))).toBe(true);
    const own = await w.call('GET', `/api/chat/media/${m.id}`);
    expect(own.status).toBe(200);
    expect(own.bytes.equals(jpeg)).toBe(true);
    // B has no media row of that id
    expect((await w.call('GET', `/api/chat/media/${m.id}`, { host: 'b' })).json.code).toBe('chat_media_not_found');
    // B's rows pointing at A's object (a restored backup, a bug elsewhere), and B's rows in every non-stored state
    const ib = await inbound(w, { from: PH.guardian, text: 'ب' }, 'b');
    const forge = async (status: string, key: string | null) => (await oneOf(w.b, sql`insert into wa_media (conversation_id, direction, meta_media_id, mime, status, storage_key)
      values (${ib.row.conversation_id}, 'in', '123', 'image/jpeg', ${status}, ${key}) returning id`)).id as number;
    for (const [status, key] of [['stored', m.storage_key], ['stored', `../t${w.a.tenant.id}/wa/x`], ['pending', null], ['failed', null], ['blocked', null], ['too_large', null]] as const) {
      const id = await forge(status, key);
      const r = await w.call('GET', `/api/chat/media/${id}`, { host: 'b' });
      expect([status, key, r.status, r.json?.code]).toEqual([status, key, 404, 'chat_media_not_found']);
      expect(r.bytes.includes(Buffer.from('JFIF q5 isolation'))).toBe(false);
    }
  });

  it('SSE: B\'s readers get none of A\'s `chat` / `wa_status` frames (inbound, a reply and its ticks, read, assign, state, delete, a reminder send)', async () => {
    await bothConnected();
    const sb = await w.stream('admin', 'b');
    const sa = await w.stream('admin', 'a');
    const ia = await inbound(w, { from: PH.guardian, text: 'أ' }, 'a');
    const id = ia.row.conversation_id as number;
    await w.call('POST', `/api/chat/conversations/${id}/messages`, { body: { clientKey: clientKey(), text: 'رد' } });
    await drain(w.a);
    await w.call('POST', `/api/chat/conversations/${id}/read`);
    await w.call('PATCH', `/api/chat/conversations/${id}`, { body: { assignTo: w.a.users.secretary, status: 'closed' } });
    const sid = await addSession(w.a, w.a.seed.g1);
    await mark(w.a, sid, w.a.students.s1, 'absent');
    expect((await w.call('POST', '/api/reminders/send', { body: { kind: 'absence', studentId: w.a.students.s1, ref: { sessionId: sid }, clientKey: clientKey() } })).status).toBe(200);
    await drain(w.a);
    await w.call('DELETE', `/api/chat/conversations/${id}`, { who: 'owner' });
    await sa.next((e) => e.event === 'chat' && (e.data as any).k === 'deleted', 4000);
    await new Promise((r) => setTimeout(r, 300));
    expect(sa.events.length + 1).toBeGreaterThan(1);
    expect(sb.events.filter((e) => e.event === 'chat' || e.event === 'wa_status')).toEqual([]);
  });
});

/* ================================================================== 3. who */

type Route = { method: string; path: string };
const WA_ROUTES: Route[] = apiRoutes().filter((r) => r.wa !== null).map((r) => ({ method: r.method, path: r.path }));

/** A real path for a route (the conversation / media ids of A). */
const real = (r: Route, ids: { conv: number; media: number }) => r.path.replace('/conversations/:id', `/conversations/${ids.conv}`).replace('/media/:id', `/media/${ids.media}`);
/** A VALID body for each write (an invalid one would be refused by its pipe before the handler's access check). */
const bodyOf = (r: Route): unknown => (r.method === 'GET' || r.method === 'DELETE' ? undefined : r.path.endsWith('/messages') ? { clientKey: clientKey(), text: 'x' }
  : r.path.endsWith('/start') ? { clientKey: clientKey(), studentId: w.a.students.s1 } : r.path.endsWith('/settings') ? { dailyCap: 10 } : r.path.endsWith('/register') ? { pin: '123456' }
  : r.path.endsWith('/accept-notice') ? { version: 1 } : r.method === 'PATCH' ? { status: 'closed' } : {});

describe.skipIf(!w.up)('3. teacher-limited users and every other outsider on every WhatsApp / inbox route', () => {
  it('the route list is the whole surface (12 /api/chat + 11 /api/whatsapp)', () => {
    expect(WA_ROUTES.filter((r) => r.path.startsWith('/api/chat/')).length).toBe(12);
    expect(WA_ROUTES.filter((r) => r.path.startsWith('/api/whatsapp/')).length).toBe(11);
  });

  it('teacher and teacher + chat role: 403 forbidden on every route, A in full and in read_only; the accountant 403; nothing changed', async () => {
    await bothConnected();
    const ia = await inbound(w, { from: PH.guardian, text: 'مرحبًا' });
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('JFIF who')]);
    const img = await inbound(w, { from: PH.guardian, type: 'image', media: jpeg.toString('base64'), mime: 'image/jpeg' });
    const ids = { conv: ia.row.conversation_id as number, media: img.row.media_id as number };
    const before = JSON.stringify(await rowsOf(w.a, sql`select * from wa_conversations order by id`)) + JSON.stringify(await rowsOf(w.a, sql`select * from wa_settings`));
    const sentBefore = (await metaMessages(w)).length;
    const bad: string[] = [];
    for (const host of ['a', 'readonly'] as Host[]) {
      for (const who of ['teacher', 'teacherchat', 'accountant'] as Who[]) {
        for (const r of WA_ROUTES) {
          const res = await w.call(r.method, real(r, ids), { host, who, body: bodyOf(r) });
          // read_only refuses connecting / submitting for everyone first (SubscriptionAccess runs before the permissions)
          const ok = res.status === 403 || (host === 'readonly' && res.status === 402 && res.json?.code === 'subscription_read_only');
          if (!ok) bad.push(`${host} ${who} ${r.method} ${r.path} → ${res.status} ${res.text.slice(0, 80)}`);
        }
      }
    }
    expect(bad).toEqual([]);
    const after = JSON.stringify(await rowsOf(w.a, sql`select * from wa_conversations order by id`)) + JSON.stringify(await rowsOf(w.a, sql`select * from wa_settings`));
    expect(after).toBe(before);
    expect((await metaMessages(w)).length).toBe(sentBefore);
  });

  it('no token, another center\'s token, an inactive account, a portal-shaped audience: 401 on every route, before any gate', async () => {
    await bothConnected();
    const ids = { conv: 1, media: 1 };
    const tokenB = await w.token('owner', 'b');
    const bad: string[] = [];
    for (const r of WA_ROUTES) {
      for (const [label, o] of [['none', { who: null }], ['B owner on A', { token: tokenB }], ['inactive admin', { who: 'inactive' as Who }]] as const) {
        const res = await w.call(r.method, real(r, ids), { ...o, body: bodyOf(r) } as never);
        if (res.status !== 401) bad.push(`${label} ${r.method} ${r.path} → ${res.status} ${res.text.slice(0, 80)}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('Q5-I1: teacher-limited streams (teacher, teacher + chat role) receive no `chat` and no `wa_status` frame — neither for the inbox nor for other people\'s / automatic sends', async () => {
    await bothConnected();
    const teacher = await w.stream('teacher');
    const teacherchat = await w.stream('teacherchat');
    const admin = await w.stream('admin');
    expect([teacher.status, teacherchat.status]).toEqual([200, 200]);
    // the inbox: an inbound, a reply and its ticks
    const ia = await inbound(w, { from: PH.guardian, text: 'سؤال' });
    await w.call('POST', `/api/chat/conversations/${ia.row.conversation_id}/messages`, { who: 'secretary', body: { clientKey: clientKey(), text: 'الرد' } });
    await drain(w.a);
    // the front desk's one-click dues reminder (money: never a teacher's) and an absence of the teacher's own group
    await w.a.db.execute(sql`insert into installments (student_id, kind, due_date, amount) values (${w.a.students.s3}, 'monthly', current_date - 3, 300)`);
    const due = await w.call('POST', '/api/reminders/send', { who: 'admin', body: { kind: 'due', studentId: w.a.students.s3, ref: {}, clientKey: clientKey() } });
    expect(due.status, due.text).toBe(200);
    await drain(w.a);
    await admin.next((e) => e.event === 'wa_status' && (e.data as any).logId === due.json.logId, 4000);
    await new Promise((r) => setTimeout(r, 400));
    const leaked = (s: typeof teacher) => s.events.filter((e) => e.event === 'chat' || e.event === 'wa_status').map((e) => `${e.event} ${JSON.stringify(e.data)}`);
    expect({ teacher: leaked(teacher), teacherchat: leaked(teacherchat) }).toEqual({ teacher: [], teacherchat: [] });
  });

  it('the inbox gate answers before the permission: a teacher can tell whether the inbox is on (404 chat_disabled / 403) — documented order, Info', async () => {
    await approveTemplates(w, 'a', { chat: false });
    expect((await w.call('GET', '/api/chat/conversations', { who: 'teacher' })).json.code).toBe('chat_disabled');
    await w.call('PUT', '/api/whatsapp/settings', { who: 'owner', body: { chatEnabled: true } });
    expect((await w.call('GET', '/api/chat/conversations', { who: 'teacher' })).status).toBe(403);
    // unlisted: the settings answer wa_unavailable to a teacher too (no WhatsApp at all)
    await w.listCenters([w.b.tenant.id]);
    expect((await w.call('GET', '/api/whatsapp/settings', { who: 'teacher' })).json.code).toBe('wa_unavailable');
    void connect;
  });
});
