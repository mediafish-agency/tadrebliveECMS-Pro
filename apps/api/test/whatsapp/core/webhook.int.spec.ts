/**
 * M1's webhook over HTTP with the fake Meta's SIGNED deliveries (wa-world.ts): the GET handshake (constant-time verify
 * token, ≤ 64-digit challenge, text/plain, «تم التحقق»), the POST — the HMAC over the raw body checked first (forged /
 * missing: 401, the forged counter + an ops alert, nothing stored), entries of another WABA / phone dropped (no
 * cross-center injection), a replayed delivery a no-op (body_sha256), events older than 7 days ignored, a locked center's
 * inbound still kept — and the processor turning stored events into the inbox's rows (every inbound type, opt-out
 * keyword, redelivered wamid) and statuses (rank only up, failed terminal unless delivered).
 */
import { connect, credsB, openWaWorld, resetWa, rowsOf, until, ACCOUNT_B, type WaWorld } from './wa-world.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { platformDb } from '../../../src/db/platform-db.js';
import { drainWaCenter } from '../../../src/whatsapp/core/wa-drain.js';
import { waOutbox } from '../../../src/whatsapp/core/wa-outbox.js';
import { FAKE_META_ACCOUNT as A, signMetaWebhook } from '../../fakes/fake-meta-graph.js';

const w: WaWorld = await openWaWorld();

beforeEach(async () => {
  if (w.up) await resetWa(w);
});
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const keyOf = (dto: { webhook: { url: string } }) => dto.webhook.url.split('/').pop()!;
const events = async (c = w.a) => rowsOf(c, sql`select id, payload, processed_at from wa_webhook_events order by id`);
const post = (key: string, raw: string, sig?: string | null) => fetch(`${w.base}/api/public/wa/hook/${key}`, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(sig === null ? {} : { 'x-hub-signature-256': sig ?? signMetaWebhook(A.appSecret, raw) }) }, body: raw,
});
const inboundBody = (o: { waba?: string; phone?: string; from?: string; ts?: number; text?: string; id?: string } = {}) => JSON.stringify({
  object: 'whatsapp_business_account',
  entry: [{
    id: o.waba ?? A.wabaId,
    changes: [{
      field: 'messages',
      value: {
        messaging_product: 'whatsapp', metadata: { display_phone_number: '201000000001', phone_number_id: o.phone ?? A.phoneNumberId },
        contacts: [{ profile: { name: 'ولي أمر' }, wa_id: o.from ?? '201012345678' }],
        messages: [{ from: o.from ?? '201012345678', id: o.id ?? `wamid.T${Math.random().toString(36).slice(2)}`, timestamp: String(o.ts ?? Math.floor(Date.now() / 1000)), type: 'text', text: { body: o.text ?? 'السلام عليكم' } }],
      },
    }],
  }],
});

describe.skipIf(!w.up)('the webhook: the GET handshake', () => {
  it('answers the challenge (text/plain) only for subscribe + the verify token; marks the route verified', async () => {
    const dto = await connect(w, 'a', { webhook: false, enable: false });
    const key = keyOf(dto);
    const vt = dto.webhook.verifyToken as string;
    const get = (q: string) => fetch(`${w.base}/api/public/wa/hook/${key}?${q}`);
    const ok = await get(`hub.mode=subscribe&hub.verify_token=${encodeURIComponent(vt)}&hub.challenge=1158201444`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toMatch(/^text\/plain/);
    expect(await ok.text()).toBe('1158201444');
    const r = (await platformDb().execute(sql`select verified_at from wa_routes where tenant_id = ${w.a.tenant.id}`)).rows[0] as { verified_at: Date | null };
    expect(r.verified_at).not.toBeNull();
    for (const q of [
      `hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1`, `hub.mode=unsubscribe&hub.verify_token=${vt}&hub.challenge=1`,
      `hub.mode=subscribe&hub.verify_token=${vt}&hub.challenge=<script>`, `hub.mode=subscribe&hub.verify_token=${vt}&hub.challenge=${'9'.repeat(65)}`,
      `hub.mode=subscribe&hub.challenge=1`,
    ]) expect((await get(q)).status, q).toBe(403);
    expect((await fetch(`${w.base}/api/public/wa/hook/${'z'.repeat(43)}?hub.mode=subscribe&hub.verify_token=${vt}&hub.challenge=1`)).status).toBe(404);
    expect((await fetch(`${w.base}/api/public/wa/hook/short?hub.mode=subscribe`)).status).toBe(404);
    // B's verify token does not open A's hook
    const dtoB = await connect(w, 'b', { webhook: false, enable: false });
    expect((await get(`hub.mode=subscribe&hub.verify_token=${dtoB.webhook.verifyToken}&hub.challenge=1`)).status).toBe(403);
  });
});

describe.skipIf(!w.up)('the webhook: signed deliveries', () => {
  it('a signed inbound message is stored once and processed into the inbox; a replay is a no-op', async () => {
    await connect(w);
    await w.control('/__inbound', { from: '201012345678', text: 'نعم', name: 'أبو يوسف', duplicate: true });
    await until(async () => (await w.control<any[]>('/__webhooks')).filter((h) => h.field === 'messages').length >= 2, 5000, 'two deliveries');
    const hooks = (await w.control<any[]>('/__webhooks')).filter((h) => h.field === 'messages');
    expect(hooks.map((h) => h.status)).toEqual([200, 200]);
    expect(await events()).toHaveLength(1);
    const d = await drainWaCenter(w.a.conn, w.a.tenant);
    expect(d.events).toBe(1);
    const [conv] = await rowsOf(w.a, sql`select * from wa_conversations`);
    expect(conv).toMatchObject({ phone_e164: '+201012345678', wa_id: '201012345678', profile_name: 'أبو يوسف', status: 'open', unread: 1, last_preview: 'نعم' });
    expect(conv.last_inbound_at).not.toBeNull();
    const [m] = await rowsOf(w.a, sql`select * from wa_messages`);
    expect(m).toMatchObject({ direction: 'in', kind: 'text', body: 'نعم', status: 'received', source: 'inbound' });
    expect((await events())[0].processed_at).not.toBeNull();
    // the route's newest authentic event
    const r = (await platformDb().execute(sql`select last_event_at from wa_routes where tenant_id = ${w.a.tenant.id}`)).rows[0] as { last_event_at: Date | null };
    expect(r.last_event_at).not.toBeNull();
  });

  it('forged or unsigned: 401, nothing stored, the route\'s forged counter + an ops alert', async () => {
    const dto = await connect(w);
    await w.control('/__inbound', { from: '201012345678', text: 'x', forged: true });
    await until(async () => (await w.control<any[]>('/__webhooks')).some((h) => h.field === 'messages'), 5000, 'the forged delivery');
    expect((await w.control<any[]>('/__webhooks')).find((h) => h.field === 'messages')).toMatchObject({ status: 401, signatureOk: false });
    expect((await post(keyOf(dto), inboundBody(), null)).status).toBe(401);
    expect((await post(keyOf(dto), inboundBody(), 'sha256=zz')).status).toBe(401);
    expect(await events()).toHaveLength(0);
    const r = (await platformDb().execute(sql`select forged_count, forged_at from wa_routes where tenant_id = ${w.a.tenant.id}`)).rows[0] as { forged_count: number; forged_at: Date | null };
    expect(r.forged_count).toBe(3);
    const alerts = (await platformDb().execute(sql`select kind, subject, count from ops_alerts where kind = 'whatsapp_webhook_forged'`)).rows as { subject: string }[];
    expect(alerts.map((a) => a.subject)).toContain(`tenant:${w.a.tenant.id}`);
  });

  it('no cross-center injection: another WABA / phone dropped; B\'s hook refuses A\'s signature; B never sees A\'s events', async () => {
    const dtoA = await connect(w);
    const dtoB = await connect(w, 'b');
    // signed by A's app, but an entry of another WABA / phone: dropped, nothing stored (200: Meta must not retry)
    const res = await w.control('/__inbound', { from: '201012345678', text: 'z', wabaId: ACCOUNT_B.wabaId, phoneNumberId: ACCOUNT_B.phoneNumberId });
    expect(res.status).toBe(200);
    expect((await post(keyOf(dtoA), inboundBody({ phone: '999999999999999' }))).status).toBe(200);
    expect(await events(w.a)).toHaveLength(0);
    // A's signature on B's hook: refused; B's own signature with A's WABA inside: dropped
    expect((await post(keyOf(dtoB), inboundBody({ waba: ACCOUNT_B.wabaId, phone: ACCOUNT_B.phoneNumberId }))).status).toBe(401);
    const raw = inboundBody();
    expect((await post(keyOf(dtoB), raw, signMetaWebhook(ACCOUNT_B.appSecret, raw))).status).toBe(200);
    expect(await events(w.b)).toHaveLength(0);
    // B's own event lands in B only
    const own = inboundBody({ waba: ACCOUNT_B.wabaId, phone: ACCOUNT_B.phoneNumberId });
    expect((await post(keyOf(dtoB), own, signMetaWebhook(ACCOUNT_B.appSecret, own))).status).toBe(200);
    expect(await events(w.b)).toHaveLength(1);
    expect(await events(w.a)).toHaveLength(0);
    void credsB;
  });

  it('events older than 7 days are ignored; a mixed delivery keeps only the fresh part', async () => {
    const dto = await connect(w);
    const old = Math.floor(Date.now() / 1000) - 8 * 86_400;
    expect((await post(keyOf(dto), inboundBody({ ts: old }))).status).toBe(200);
    expect(await events()).toHaveLength(0);
    const mixed = JSON.parse(inboundBody());
    mixed.entry[0].changes[0].value.messages.push({ from: '201012345678', id: 'wamid.OLD', timestamp: String(old), type: 'text', text: { body: 'قديم' } });
    const raw = JSON.stringify(mixed);
    expect((await post(keyOf(dto), raw)).status).toBe(200);
    const [e] = await events();
    expect(e.payload.entry[0].changes[0].value.messages).toHaveLength(1);
  });

  it('a locked (billing_only) center still keeps its inbound; nothing goes out', async () => {
    await connect(w);
    await platformDb().execute(sql`update tenants set access = 'billing_only' where id = ${w.a.tenant.id}`);
    try {
      const { invalidateWaRoutes } = await import('../../../src/whatsapp/core/wa-routes.js');
      invalidateWaRoutes();
      await w.control('/__inbound', { from: '201012345678', text: 'مرحبا' });
      await until(async () => (await events()).length === 1, 5000, 'the stored event');
      await w.a.db.transaction(async (tx) => {
        await waOutbox.queueMessage(tx as never, { phoneE164: '+201012345678', purpose: 'chat', idemKey: 'chat:locked1', kind: 'text', body: 'رد', payload: { type: 'text', text: { body: 'رد' } } });
      });
      const d = await drainWaCenter(w.a.conn, w.tenantA('billing_only'));
      expect(d).toMatchObject({ events: 1, sent: 0, skipped: 'locked' });
      expect(await rowsOf(w.a, sql`select direction from wa_messages order by id`)).toEqual([{ direction: 'out' }, { direction: 'in' }]);
      expect((await w.control<any[]>('/__messages'))).toHaveLength(0);
      // a queued send held back more than 24 h expires (its message failed)
      await w.a.db.execute(sql`update wa_outbox set due_at = now() - interval '25 hours'`);
      expect((await drainWaCenter(w.a.conn, w.tenantA('billing_only'))).expired).toBe(1);
      expect(await rowsOf(w.a, sql`select status from wa_outbox`)).toEqual([{ status: 'expired' }]);
      expect(await rowsOf(w.a, sql`select status, error_title from wa_messages where direction = 'out'`)).toEqual([{ status: 'failed', error_title: 'expired' }]);
    } finally {
      await platformDb().execute(sql`update tenants set access = 'full' where id = ${w.a.tenant.id}`);
    }
  });
});

describe.skipIf(!w.up)('the processor: the phone and the account', () => {
  it('a quality drop refreshes the rating from Meta (one notification a day); a ban pauses (account_locked); an approved name is kept', async () => {
    await connect(w);
    const deliver = async (payload: unknown) => {
      const n = (await events()).length;
      await w.control('/__webhook', { payload });
      await until(async () => (await events()).length === n + 1, 5000, 'the event');
      return drainWaCenter(w.a.conn, w.a.tenant);
    };
    const n0 = (await events()).length;
    await w.control('/__quality', { event: 'DOWNGRADE', quality: 'YELLOW', tier: 'TIER_250' });
    await until(async () => (await events()).length === n0 + 1, 5000, 'the quality event');
    await drainWaCenter(w.a.conn, w.a.tenant);
    expect((await rowsOf(w.a, sql`select quality, tier from wa_settings`))[0]).toEqual({ quality: 'YELLOW', tier: 'TIER_250' });
    await w.control('/__clock', { advanceMs: 1000 });
    await w.control('/__quality', { event: 'FLAGGED', quality: 'YELLOW' });
    await until(async () => (await events()).length === n0 + 2, 5000, 'the second quality event');
    await drainWaCenter(w.a.conn, w.a.tenant);
    expect(await rowsOf(w.a, sql`select kind, params from notifications`)).toEqual([{ kind: 'whatsapp.quality_low', params: { quality: 'YELLOW', tier: 'TIER_250' } }]);
    const entry = (field: string, value: unknown) => ({ object: 'whatsapp_business_account', entry: [{ id: A.wabaId, changes: [{ field, value }] }] });
    await deliver(entry('phone_number_name_update', { display_phone_number: '201000000001', decision: 'APPROVED', requested_verified_name: 'مركز النور الجديد' }));
    expect((await rowsOf(w.a, sql`select verified_name from wa_settings`))[0].verified_name).toBe('مركز النور الجديد');
    await deliver(entry('account_update', { event: 'DISABLED_UPDATE', ban_info: { waba_ban_state: 'REINSTATE' } }));
    expect((await rowsOf(w.a, sql`select paused_reason from wa_settings`))[0].paused_reason).toBeNull();
    await deliver(entry('account_update', { event: 'DISABLED_UPDATE', ban_info: { waba_ban_state: 'DISABLE' } }));
    expect((await rowsOf(w.a, sql`select paused_reason from wa_settings`))[0].paused_reason).toBe('account_locked');
    expect((await rowsOf(w.a, sql`select kind from notifications order by id`)).map((r) => r.kind)).toEqual(['whatsapp.quality_low', 'whatsapp.paused']);
    // another WABA's account update never reaches this center
    const n = (await events()).length;
    await w.control('/__webhook', { payload: { object: 'whatsapp_business_account', entry: [{ id: '999999999999999', changes: [{ field: 'account_update', value: { event: 'DISABLED_UPDATE' } }] }] } });
    await new Promise((r) => setTimeout(r, 100));
    expect((await events()).length).toBe(n);
  });
});

describe.skipIf(!w.up)('the processor: inbound of every type, statuses', () => {
  it('every inbound type maps onto the inbox rows; media rows wait for the download; «إيقاف» opts the number out', async () => {
    await connect(w);
    const types = ['image', 'document', 'audio', 'voice', 'video', 'sticker', 'location', 'reaction', 'button', 'order'];
    for (const type of types) {
      await w.control('/__inbound', { from: '201012345678', type, caption: type === 'image' ? 'صورة الواجب' : undefined, media: Buffer.from('x').toString('base64'), filename: 'a.pdf', reactTo: 'wamid.X', text: 'نعم' });
    }
    await w.control('/__inbound', { from: '201099999999', text: 'إيقاف' });
    await until(async () => (await events()).length === types.length + 1, 8000, 'the events');
    const d = await drainWaCenter(w.a.conn, w.a.tenant);
    expect(d.events).toBe(types.length + 1);
    const msgs = await rowsOf(w.a, sql`select m.kind, m.body, m.extra, m.media_id is not null as has_media, c.phone_e164 from wa_messages m
      join wa_conversations c on c.id = m.conversation_id order by m.id`);
    expect(msgs.map((m) => m.kind)).toEqual(['image', 'document', 'audio', 'audio', 'video', 'sticker', 'location', 'reaction', 'text', 'unsupported', 'text']);
    expect(msgs[0]).toMatchObject({ body: 'صورة الواجب', has_media: true });
    expect(msgs[3].extra).toEqual({ voice: true });
    expect(msgs[6].extra).toMatchObject({ lat: 30.0444, lng: 31.2357 });
    expect(msgs[7].extra).toEqual({ emoji: '👍', targetWamid: 'wamid.X' });
    expect(msgs[8]).toMatchObject({ body: 'نعم', extra: { button: 'نعم' } });
    expect(msgs[9].extra).toEqual({ type: 'unsupported' });
    const [conv] = await rowsOf(w.a, sql`select unread from wa_conversations where phone_e164 = '+201012345678'`);
    expect(conv.unread).toBe(types.length - 1); // the reaction does not count
    expect(await rowsOf(w.a, sql`select phone_e164, source from wa_optouts`)).toEqual([{ phone_e164: '+201099999999', source: 'keyword' }]);
    const media = await rowsOf(w.a, sql`select status from wa_media`);
    expect(media).toHaveLength(6);
  });

  it('statuses only move up; failed is terminal unless a later delivered / read; out-of-order and replays are harmless', async () => {
    await connect(w);
    await w.control('/__env', { autoStatuses: false });
    await w.a.db.transaction(async (tx) => {
      await waOutbox.queueMessage(tx as never, { phoneE164: '+201012345678', purpose: 'chat', idemKey: 'chat:s1', kind: 'text', body: 'أهلًا', payload: { type: 'text', text: { body: 'أهلًا' } } });
    });
    await w.control('/__inbound', { from: '201012345678', text: 'نافذة' });
    await until(async () => (await events()).length === 1, 5000, 'the inbound');
    expect((await drainWaCenter(w.a.conn, w.a.tenant, { minGapMs: 0 })).sent).toBe(1);
    const [{ wamid }] = await rowsOf(w.a, sql`select wamid from wa_messages where direction = 'out'`);
    const status = async (s: string, code?: number) => {
      const n = (await events()).length;
      // Meta's timestamps are seconds: a later status is another body (the same body again is a replay: deduplicated)
      await w.control('/__clock', { advanceMs: 1000 });
      await w.control('/__status', { wamid, status: s, errorCode: code });
      await until(async () => (await events()).length === n + 1, 5000, `status ${s}`);
      await drainWaCenter(w.a.conn, w.a.tenant);
      return (await rowsOf(w.a, sql`select status, status_rank, error_code from wa_messages where wamid = ${wamid}`))[0];
    };
    expect(await status('read')).toMatchObject({ status: 'read', status_rank: 50 });
    expect(await status('delivered')).toMatchObject({ status: 'read' });
    expect(await status('sent')).toMatchObject({ status: 'read' });
    expect(await status('failed', 131026)).toMatchObject({ status: 'read', error_code: null });
    // another message: failed, then a late delivered wins; a later sent does not undo it
    await w.a.db.execute(sql`update wa_messages set status = 'accepted', status_rank = 20 where wamid = ${wamid}`);
    expect(await status('failed', 131026)).toMatchObject({ status: 'failed', error_code: 131026 });
    expect(await status('sent')).toMatchObject({ status: 'failed' });
    expect(await status('delivered')).toMatchObject({ status: 'delivered' });
    // the same delivery twice (a replay): one event only
    const n = (await events()).length;
    await w.control('/__clock', { advanceMs: 1000 });
    await w.control('/__status', { wamid, status: 'read', duplicate: true });
    await until(async () => (await w.control<any[]>('/__webhooks')).filter((h) => h.field === 'messages').length >= 2, 5000, 'two deliveries');
    await new Promise((r) => setTimeout(r, 100));
    expect((await events()).length).toBe(n + 1);
  });
});
