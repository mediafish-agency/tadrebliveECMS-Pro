/**
 * C1's edges over HTTP (chat-world.ts):
 *  - who: every /api/chat route refuses a teacher-limited user — also one whose custom role grants chat:read /
 *    chat:reply / whatsapp:manage — and the accountant (403); owner / admin / the front desk in; DELETE whatsapp:manage;
 *  - the center's mode: read_only reads AND writes; billing_only 402 on every route; the inbox off → 404 chat_disabled;
 *  - the media proxy: the sniffed type, nosniff, CSP `default-src 'none'; sandbox`, inline for images / audio / video,
 *    documents as attachments with a safe name, private caching that varies on the token, 404 for anything not stored in
 *    THIS center (another center's id, a key outside the center's prefix, pending / blocked), 401 without the header —
 *    a token in the URL opens nothing;
 *  - the live side: `chat {c, k}` frames to the inbox's readers only (owner, admin, front desk — never a teacher, a
 *    teacher with a chat role, the accountant, another center), for an inbound message, a send, its statuses, a read,
 *    an assignment, a close, a delete; the badge (open conversations with unread messages) for readers only, fresh after
 *    each change;
 *  - inbound of every type end to end through the fake's SIGNED webhook → the thread's DTOs.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { NotifStreamEvent } from '@ecms/shared';
import { resetPairSpacingForTests } from '../../../src/whatsapp/core/wa-outbox.js';
import { P, approveTemplates, chatOn, drain, inbound, key, openChatWorld, resetChat, rowsOf, type ChatHost, type ChatWho, type ChatWorld } from './chat-world.js';

const w: ChatWorld = await openChatWorld();

beforeEach(async () => {
  if (w.up) {
    await resetChat(w);
    await w.control('/__env', { pairSpacingMs: 0 });
  }
}, 30_000);
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF fake image bytes')]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('png body')]);
const PDF = Buffer.from('%PDF-1.4\n% fake\n%%EOF\n');
const OGG = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(40, 3)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(40, 4)]);
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(24, 5)]);
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(64, 1)]);

const b64 = (b: Buffer) => b.toString('base64');

/** Every inbox route with a valid body (a write reaching its handler). */
function routes(id: number, mediaId: number): { m: string; p: string; body?: unknown; form?: boolean; manage?: boolean }[] {
  return [
    { m: 'GET', p: '/api/chat/conversations' },
    { m: 'GET', p: `/api/chat/conversations/${id}` },
    { m: 'GET', p: `/api/chat/conversations/${id}/messages` },
    { m: 'POST', p: `/api/chat/conversations/${id}/messages`, body: { text: 'مرحبًا' } },
    { m: 'POST', p: `/api/chat/conversations/${id}/media`, form: true },
    { m: 'PATCH', p: `/api/chat/conversations/${id}`, body: { assignTo: null } },
    { m: 'POST', p: `/api/chat/conversations/${id}/read` },
    { m: 'POST', p: '/api/chat/start', body: { studentId: w.a.students.s4 } },
    { m: 'GET', p: '/api/chat/templates' },
    { m: 'GET', p: '/api/chat/assignees' },
    { m: 'GET', p: `/api/chat/media/${mediaId}` },
    { m: 'DELETE', p: `/api/chat/conversations/${id}`, manage: true },
  ];
}

async function hit(r: ReturnType<typeof routes>[number], who: ChatWho, host: ChatHost = 'a') {
  if (r.form) {
    const fd = new FormData();
    fd.set('file', new Blob([new Uint8Array(PNG)], { type: 'image/png' }), 'a.png');
    fd.set('clientKey', key());
    return w.call(r.m, r.p, { who, host, raw: fd });
  }
  const body = r.body === undefined ? undefined : r.m === 'POST' && (r.p.endsWith('/messages') || r.p.endsWith('/start')) ? { ...(r.body as object), clientKey: key() } : r.body;
  return w.call(r.m, r.p, { who, host, body });
}

/** Center A on, templates approved, one conversation with an open window and a stored image. */
async function scene(): Promise<{ id: number; mediaId: number }> {
  await chatOn(w);
  await approveTemplates(w);
  const { row } = await inbound(w, { from: P.guardian, type: 'image', media: b64(JPEG), caption: 'الواجب' });
  const [m] = await rowsOf(w.a, sql`select id, status from wa_media where id = ${row.media_id}`);
  expect(m.status).toBe('stored');
  return { id: row.conversation_id, mediaId: m.id };
}

describe.skipIf(!w.up)('who may use the inbox', () => {
  it('a teacher-limited user (even with a chat role) and the accountant: 403 on every route; owner / admin / front desk in; DELETE whatsapp:manage only', async () => {
    const { id, mediaId } = await scene();
    for (const r of routes(id, mediaId)) {
      for (const who of ['teacher', 'teacherchat', 'accountant'] as const) {
        const res = await hit(r, who);
        expect(res.status, `${r.m} ${r.p} ${who}`).toBe(403);
        expect(res.json?.code, `${r.m} ${r.p} ${who}`).toBe('forbidden');
      }
    }
    // nothing was written by the refusals
    expect(await rowsOf(w.a, sql`select id from wa_outbox`)).toHaveLength(0);
    expect(await rowsOf(w.a, sql`select id from wa_conversations`)).toHaveLength(1);
    for (const r of routes(id, mediaId)) {
      if (r.manage) continue;
      for (const who of ['owner', 'admin', 'secretary'] as const) {
        resetPairSpacingForTests();
        const res = await hit(r, who);
        expect(res.status, `${r.m} ${r.p} ${who} ${res.text.slice(0, 200)}`).toBe(200);
      }
    }
    expect((await hit(routes(id, mediaId).at(-1)!, 'secretary')).status).toBe(403);
    expect((await hit(routes(id, mediaId).at(-1)!, 'owner')).status).toBe(204);
    // no token at all: 401 first
    expect(await w.call('GET', '/api/chat/conversations', { who: null })).toMatchObject({ status: 401 });
  });

  it('read_only: reads AND writes; billing_only: 402 on every route; the inbox off: 404 chat_disabled — but «حذف المحادثة» (R5 Q2: erasure always possible)', async () => {
    const { id, mediaId } = await scene();
    for (const r of routes(id, mediaId)) {
      const res = await hit(r, 'owner', 'locked');
      expect(res.status, `${r.m} ${r.p} billing_only`).toBe(402);
    }
    for (const r of routes(id, mediaId)) {
      const res = await hit(r, 'admin', 'readonly');
      expect(res.status, `${r.m} ${r.p} read_only ${res.text.slice(0, 200)}`).toBe(r.manage ? 204 : 200);
    }
    // a second conversation (with its stored image) to erase once the inbox is off
    const { row: r2 } = await inbound(w, { from: P.s1, type: 'image', media: b64(JPEG), caption: 'صورة' });
    const second = { id: r2.conversation_id as number, mediaId: r2.media_id as number };
    expect((await rowsOf(w.a, sql`select status from wa_media where id = ${second.mediaId}`))[0].status).toBe('stored');
    await w.call('PUT', '/api/whatsapp/settings', { who: 'owner', body: { chatEnabled: false } });
    for (const r of routes(second.id, second.mediaId)) {
      if (r.manage) continue;
      const res = await hit(r, 'owner');
      expect(res, `${r.m} ${r.p} off`).toMatchObject({ status: 404, json: { code: 'chat_disabled' } });
    }
    const erase = routes(second.id, second.mediaId).find((r) => r.manage)!;
    expect((await hit(erase, 'secretary')).status, 'whatsapp:manage only').toBe(403);
    expect((await hit(erase, 'owner')).status, 'erased with the inbox off').toBe(204);
    expect(await rowsOf(w.a, sql`select id from wa_media where id = ${second.mediaId}`)).toEqual([]);
  });
});

describe.skipIf(!w.up)('the media proxy', () => {
  it('headers: the sniffed type, nosniff, sandbox, inline for images / audio / video, attachments for documents, private caching', async () => {
    await chatOn(w);
    const items = [
      { type: 'image', bytes: JPEG, mime: 'image/jpeg', inline: true },
      { type: 'sticker', bytes: WEBP, mime: 'image/webp', inline: true },
      { type: 'voice', bytes: OGG, mime: 'audio/ogg', inline: true },
      { type: 'video', bytes: MP4, mime: 'video/mp4', inline: true },
      { type: 'document', bytes: PDF, mime: 'application/pdf', inline: false, filename: 'نتيجة "الشهر".html' },
    ];
    for (const it of items) {
      const { row } = await inbound(w, { from: P.guardian, type: it.type, media: b64(it.bytes), ...(it.filename ? { filename: it.filename } : {}) });
      const r = await w.call('GET', `/api/chat/media/${row.media_id}`, { who: 'secretary' });
      expect(r.status, it.type).toBe(200);
      expect(r.bytes.equals(it.bytes), it.type).toBe(true);
      expect(r.headers.get('content-type'), it.type).toBe(it.mime);
      expect(r.headers.get('content-length')).toBe(String(it.bytes.length));
      expect(r.headers.get('x-content-type-options')).toBe('nosniff');
      expect(r.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
      expect(r.headers.get('cache-control')).toBe('private, max-age=300');
      expect(r.headers.get('vary')).toMatch(/Authorization/);
      expect(r.headers.get('cross-origin-resource-policy')).toBe('same-origin');
      const cd = r.headers.get('content-disposition')!;
      if (it.inline) {
        expect(cd, it.type).toMatch(new RegExp(`^inline; filename="media-${row.media_id}\\.(jpg|webp|ogg|mp4)"`));
      } else {
        // the sniffed type's extension, no quote, RFC 5987 for the Arabic name
        expect(cd).toBe(`attachment; filename="_____ _____.pdf"; filename*=UTF-8''${encodeURIComponent('نتيجة الشهر.pdf')}`);
      }
    }
  });

  it('404 for anything not stored in THIS center; 401 without the header (a token in the URL opens nothing); 403 for a teacher', async () => {
    await chatOn(w);
    await chatOn(w, 'b');
    const { row } = await inbound(w, { from: P.guardian, type: 'image', media: b64(JPEG) });
    const id = row.media_id as number;
    expect((await w.call('GET', `/api/chat/media/${id}`)).status).toBe(200);
    // B has no such object: 404 (its own database)
    expect(await w.call('GET', `/api/chat/media/${id}`, { host: 'b' })).toMatchObject({ status: 404, json: { code: 'chat_media_not_found' } });
    // a row of B pointing at A's object: refused by the prefix check
    const aKey = (await rowsOf(w.a, sql`select storage_key from wa_media where id = ${id}`))[0].storage_key;
    const [conv] = await rowsOf(w.b, sql`insert into wa_conversations (phone_e164) values (${P.guardian}) returning id`);
    const [forged] = await rowsOf(w.b, sql`insert into wa_media (conversation_id, direction, storage_key, mime, status) values (${conv.id}, 'in', ${aKey}, 'image/jpeg', 'stored') returning id`);
    expect(await w.call('GET', `/api/chat/media/${forged.id}`, { host: 'b' })).toMatchObject({ status: 404, json: { code: 'chat_media_not_found' } });
    // pending / blocked / missing
    const [pending] = await rowsOf(w.a, sql`insert into wa_media (conversation_id, direction, meta_media_id, status) values (${row.conversation_id}, 'in', '42', 'pending') returning id`);
    expect(await w.call('GET', `/api/chat/media/${pending.id}`)).toMatchObject({ status: 404, json: { code: 'chat_media_not_found' } });
    const { row: exe } = await inbound(w, { from: P.guardian, type: 'document', media: b64(EXE), mime: 'application/pdf', filename: 'x.pdf' });
    expect((await rowsOf(w.a, sql`select status from wa_media where id = ${exe.media_id}`))[0].status).toBe('blocked');
    expect(await w.call('GET', `/api/chat/media/${exe.media_id}`)).toMatchObject({ status: 404 });
    expect(await w.call('GET', '/api/chat/media/999999')).toMatchObject({ status: 404 });
    // the object gone from the store: 404, never a 500
    await w.a.db.execute(sql`update wa_media set storage_key = ${`t${w.a.tenant.id}/wa/in/2026/01/missing.jpg`} where id = ${pending.id}`);
    await w.a.db.execute(sql`update wa_media set status = 'stored' where id = ${pending.id}`);
    expect(await w.call('GET', `/api/chat/media/${pending.id}`)).toMatchObject({ status: 404 });
    // no header: 401, whatever the URL carries
    const token = await w.token('admin');
    expect(await w.call('GET', `/api/chat/media/${id}?access_token=${token}`, { who: null })).toMatchObject({ status: 401 });
    expect(await w.call('GET', `/api/chat/media/${id}?token=${token}`, { who: null })).toMatchObject({ status: 401 });
    expect(await w.call('GET', `/api/chat/media/${id}`, { who: 'teacher' })).toMatchObject({ status: 403 });
    // the thread names the object by id only
    const t = await w.call('GET', `/api/chat/conversations/${row.conversation_id}/messages`);
    expect(t.text).not.toContain(aKey);
    expect(t.text).not.toContain('/__media/');
  });
});

describe.skipIf(!w.up)('live', () => {
  const chatFrames = (events: NotifStreamEvent[]) => events.filter((e) => e.event === 'chat');

  it('`chat {c, k}` to the inbox\'s readers only: message, status, read, assign, state, deleted; never a teacher, the accountant, another center', async () => {
    await chatOn(w);
    await approveTemplates(w);
    const readers = await Promise.all((['owner', 'admin', 'secretary'] as const).map((who) => w.stream(who)));
    const others = await Promise.all((['teacher', 'teacherchat', 'accountant'] as const).map((who) => w.stream(who)));
    const bAdmin = await w.stream('admin', 'b');
    for (const s of [...readers, ...others, bAdmin]) {
      expect(s.status).toBe(200);
      await s.next((e) => e.event === 'hello');
    }
    const { row } = await inbound(w, { from: P.guardian, text: 'السلام عليكم' });
    const c = row.conversation_id as number;
    for (const s of readers) expect((await s.next((e) => e.event === 'chat')).data).toEqual({ c, k: 'message' });
    const sent = await w.call('POST', `/api/chat/conversations/${c}/messages`, { body: { text: 'وعليكم السلام', clientKey: key() } });
    expect(sent.status).toBe(200);
    for (const s of readers) expect((await s.next((e) => e.event === 'chat')).data).toEqual({ c, k: 'message' });
    resetPairSpacingForTests();
    await drain(w);
    for (const s of readers) expect((await s.next((e) => e.event === 'chat')).data).toEqual({ c, k: 'status' });
    await w.call('POST', `/api/chat/conversations/${c}/read`);
    for (const s of readers) expect((await s.next((e) => e.event === 'chat' && (e.data as any).k !== 'status')).data).toEqual({ c, k: 'read' });
    await w.call('PATCH', `/api/chat/conversations/${c}`, { body: { assignTo: w.a.users.secretary } });
    for (const s of readers) expect((await s.next((e) => e.event === 'chat' && (e.data as any).k === 'assign')).data).toEqual({ c, k: 'assign' });
    await w.call('PATCH', `/api/chat/conversations/${c}`, { body: { status: 'closed' } });
    for (const s of readers) expect((await s.next((e) => e.event === 'chat' && (e.data as any).k === 'state')).data).toEqual({ c, k: 'state' });
    expect((await w.call('DELETE', `/api/chat/conversations/${c}`)).status).toBe(204);
    for (const s of readers) expect((await s.next((e) => e.event === 'chat' && (e.data as any).k === 'deleted')).data).toEqual({ c, k: 'deleted' });
    // the others got nothing of it (the hub writes every stream of the center in one pass)
    await new Promise((r) => setTimeout(r, 200));
    for (const s of [...others, bAdmin]) expect(chatFrames(s.events)).toEqual([]);
    for (const s of [...readers, ...others, bAdmin]) s.close();
  });

  it('the badge: open conversations with unread messages, for the inbox\'s readers only; fresh after an inbound, a read, a close', async () => {
    await chatOn(w);
    const badges = async (who: ChatWho) => (await w.call('GET', '/api/notifications/badges', { who })).json;
    expect((await badges('admin')).chatUnread).toBe(0);
    const { row: g } = await inbound(w, { from: P.guardian, text: 'أ' });
    await inbound(w, { from: P.guardian, text: 'ب' });
    const { row: s1 } = await inbound(w, { from: P.s1, text: 'ج' });
    expect((await badges('admin')).chatUnread).toBe(2);
    expect((await badges('secretary')).chatUnread).toBe(2);
    expect((await badges('owner')).chatUnread).toBe(2);
    for (const who of ['teacher', 'teacherchat', 'accountant'] as const) expect('chatUnread' in (await badges(who)), who).toBe(false);
    await w.call('POST', `/api/chat/conversations/${g.conversation_id}/read`);
    expect((await badges('admin')).chatUnread).toBe(1);
    await w.call('PATCH', `/api/chat/conversations/${s1.conversation_id}`, { body: { status: 'closed' } });
    expect((await badges('admin')).chatUnread).toBe(0);
    // a new inbound reopens it: counted again
    await inbound(w, { from: P.s1, text: 'د' });
    expect((await badges('admin')).chatUnread).toBe(1);
    // the inbox off: no badge at all
    await w.call('PUT', '/api/whatsapp/settings', { who: 'owner', body: { chatEnabled: false } });
    expect('chatUnread' in (await badges('admin'))).toBe(false);
    // a center whose WhatsApp is not on: no badge (B is listed, never connected)
    expect('chatUnread' in (await w.call('GET', '/api/notifications/badges', { host: 'b' })).json).toBe(false);
  });
});

describe.skipIf(!w.up)('inbound of every type, end to end (signed webhook → processor → the thread)', () => {
  it('text, image, document, audio, voice, video, sticker, location, reaction, button, unsupported, a reply', async () => {
    await chatOn(w);
    const from = P.s4c;
    const text = await inbound(w, { from, text: 'مرحبًا، أنا والدة سارة', name: 'أم سارة' });
    const image = await inbound(w, { from, type: 'image', media: b64(JPEG), caption: 'صورة الواجب' });
    const doc = await inbound(w, { from, type: 'document', media: b64(PDF), filename: 'شهادة.pdf', caption: 'الشهادة' });
    const audio = await inbound(w, { from, type: 'audio', media: b64(OGG) });
    const voice = await inbound(w, { from, type: 'voice', media: b64(OGG) });
    const video = await inbound(w, { from, type: 'video', media: b64(MP4) });
    const sticker = await inbound(w, { from, type: 'sticker', media: b64(WEBP) });
    const loc = await inbound(w, { from, type: 'location', location: { latitude: 30.05, longitude: 31.24, name: 'البيت', address: 'مدينة نصر' } });
    const reaction = await inbound(w, { from, type: 'reaction', reactTo: image.wamid, emoji: '❤️' });
    const button = await inbound(w, { from, type: 'button', text: 'تأكيد' });
    const odd = await inbound(w, { from, type: 'contacts' });
    const reply = await inbound(w, { from, text: 'بخصوص هذه الصورة', context: image.wamid });
    const id = text.row.conversation_id as number;
    const conv = (await w.call('GET', `/api/chat/conversations/${id}`)).json;
    // the profile name is the one Meta sent last (the fake's default after the first message)
    expect(conv).toMatchObject({ phone: P.s4c, profileName: 'ولي أمر', status: 'open', unread: 11, lastPreview: 'بخصوص هذه الصورة', matches: [{ studentId: w.a.students.s4, via: 'contact' }] });
    expect(Date.parse(conv.windowOpenUntil)).toBeGreaterThan(Date.now() + 23 * 3600_000);
    const page = (await w.call('GET', `/api/chat/conversations/${id}/messages`)).json.items as any[];
    const by = (r: { row: any }) => page.find((m) => m.id === r.row.id);
    expect(page).toHaveLength(12);
    expect(page.every((m) => m.direction === 'in' && m.source === 'inbound' && m.status === 'received')).toBe(true);
    expect(by(text)).toMatchObject({ kind: 'text', body: 'مرحبًا، أنا والدة سارة', media: null });
    expect(by(image)).toMatchObject({ kind: 'image', body: 'صورة الواجب', media: { mime: 'image/jpeg', bytes: JPEG.length, status: 'stored' } });
    expect(by(doc)).toMatchObject({ kind: 'document', body: 'الشهادة', media: { mime: 'application/pdf', filename: 'شهادة.pdf', status: 'stored' } });
    expect(by(audio)).toMatchObject({ kind: 'audio', media: { mime: 'audio/ogg', status: 'stored' } });
    expect(by(voice)).toMatchObject({ kind: 'audio', media: { mime: 'audio/ogg', status: 'stored' } });
    expect(by(video)).toMatchObject({ kind: 'video', media: { mime: 'video/mp4', status: 'stored' } });
    expect(by(sticker)).toMatchObject({ kind: 'sticker', body: null, media: { mime: 'image/webp', status: 'stored' } });
    expect(by(loc)).toMatchObject({ kind: 'location', location: { lat: 30.05, lng: 31.24, name: 'البيت', address: 'مدينة نصر' } });
    expect(by(reaction)).toMatchObject({ kind: 'reaction', body: null, reaction: { emoji: '❤️', messageId: image.row.id } });
    expect(by(button)).toMatchObject({ kind: 'text', body: 'تأكيد' });
    expect(by(odd)).toMatchObject({ kind: 'unsupported', body: null });
    expect(by(reply)).toMatchObject({ kind: 'text', replyTo: image.row.id });
    // every stored object is served (bytes as Meta sent them)
    for (const r of [image, doc, audio, voice, video, sticker]) {
      const m = by(r).media;
      expect((await w.call('GET', `/api/chat/media/${m.id}`)).status).toBe(200);
    }
    // a redelivered message is one message
    await inbound(w, { from, text: 'مكرر', duplicate: true });
    expect((await w.call('GET', `/api/chat/conversations/${id}/messages`)).json.items.filter((m: any) => m.body === 'مكرر')).toHaveLength(1);
    // B never sees A's conversations
    await chatOn(w, 'b');
    expect((await w.call('GET', '/api/chat/conversations', { host: 'b' })).json.items).toEqual([]);
  });
});
