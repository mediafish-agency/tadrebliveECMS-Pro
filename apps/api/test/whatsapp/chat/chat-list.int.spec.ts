/**
 * C1's reads over HTTP (chat-world.ts: two real centers, the real gate / guards / modules): the conversation list —
 * newest activity first, the filters «الكل / غير المقروءة / المسندة إليّ / غير المسندة / المغلقة», the cursor (no skip, no
 * repeat, even on equal timestamps), the search (a student's name / code → their numbers, the number's digits, the
 * WhatsApp profile name; never another center's student); the live, batched matching (guardian / student / whatsapp /
 * portal contact, archived and suspended marked, at most 5, never another center's) with ChatMatch's fields ONLY; one
 * conversation (the window, the opt-out, the assignee); the thread's pages (newest first, each oldest first) with
 * statuses, media references, reactions attached to their target, replies resolved — and no storage key, Meta media id
 * or URL in any DTO.
 */
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { CHAT_LIMITS } from '@ecms/shared';
import { P, chatOn, openChatWorld, resetChat, rowsOf, type ChatWorld } from './chat-world.js';

const w: ChatWorld = await openChatWorld();

beforeEach(async () => {
  if (w.up) {
    await resetChat(w);
    await chatOn(w);
  }
}, 30_000);
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

interface ConvSeed {
  phone: string;
  name?: string | null;
  status?: 'open' | 'closed';
  assigned?: number | null;
  unread?: number;
  /** seconds ago of the last message */
  ago?: number;
  /** seconds ago of the last inbound (null = none) */
  inboundAgo?: number | null;
  /** an exact timestamp (ties) */
  at?: string;
}

async function conv(c: ConvSeed, side: 'a' | 'b' = 'a'): Promise<number> {
  const db = side === 'a' ? w.a.db : w.b.db;
  const at = c.at ? sql`${c.at}::timestamptz` : sql`now() - make_interval(secs => ${c.ago ?? 0})`;
  const inbound = c.inboundAgo === null ? sql`null` : sql`now() - make_interval(secs => ${c.inboundAgo ?? c.ago ?? 0})`;
  const r = await db.execute(sql`insert into wa_conversations (phone_e164, profile_name, status, assigned_to, unread, last_message_at, last_inbound_at, last_preview)
    values (${c.phone}, ${c.name ?? null}, ${c.status ?? 'open'}, ${c.assigned ?? null}, ${c.unread ?? 0}, ${at}, ${inbound}, 'مرحبًا') returning id`);
  return (r.rows[0] as { id: number }).id;
}

const list = async (q = '', who: 'admin' | 'secretary' | 'owner' = 'admin') => {
  const r = await w.call('GET', `/api/chat/conversations${q ? `?${q}` : ''}`, { who });
  expect(r.status, r.text).toBe(200);
  return r.json as { items: any[]; next: string | null };
};
const ids = (page: { items: any[] }) => page.items.map((i) => i.id);
const phoneOf = (n: number) => `+2010${String(10_000_000 + n).slice(-8)}`;

describe.skipIf(!w.up)('the conversation list', () => {
  it('newest activity first; the cursor pages through every row once, ties on the same microsecond included', async () => {
    const made: number[] = [];
    for (let i = 0; i < 64; i++) made.push(await conv({ phone: phoneOf(i), ago: i < 20 ? 0 : i * 10, at: i < 20 ? '2026-10-15 10:00:00.123456+00' : undefined }));
    // ties (the same last_message_at) come by id, newest id first; then the older ones
    const expected = (await rowsOf(w.a, sql`select id from wa_conversations where status = 'open' order by last_message_at desc, id desc`)).map((r) => r.id);
    const seen: number[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: { items: any[]; next: string | null } = await list(cursor ? `cursor=${cursor}` : '');
      expect(page.items.length).toBeLessThanOrEqual(CHAT_LIMITS.pageSize);
      seen.push(...ids(page));
      cursor = page.next;
      if (cursor) expect(cursor).toMatch(/^\d+_\d+$/);
      pages++;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toEqual(expected);
    expect(new Set(seen).size).toBe(made.length);
    // a cursor that is not ours: 422 validation (never 500)
    expect(await w.call('GET', '/api/chat/conversations?cursor=abc')).toMatchObject({ status: 422, json: { code: 'validation' } });
    expect(await w.call('GET', '/api/chat/conversations?cursor=99999999999999999999_1')).toMatchObject({ status: 422 });
  });

  it('the filters: all = open, unread, mine, unassigned (open only), closed', async () => {
    const me = w.a.users.admin;
    const other = w.a.users.secretary;
    const open = await conv({ phone: phoneOf(1), ago: 10 });
    const unread = await conv({ phone: phoneOf(2), unread: 3, ago: 20 });
    const mine = await conv({ phone: phoneOf(3), assigned: me, ago: 30 });
    const theirs = await conv({ phone: phoneOf(4), assigned: other, unread: 1, ago: 40 });
    const closed = await conv({ phone: phoneOf(5), status: 'closed', ago: 5 });
    const closedMine = await conv({ phone: phoneOf(6), status: 'closed', assigned: me, unread: 2, ago: 6 });
    expect(ids(await list())).toEqual([open, unread, mine, theirs]);
    expect(ids(await list('filter=all'))).toEqual([open, unread, mine, theirs]);
    expect(ids(await list('filter=unread'))).toEqual([unread, theirs]);
    expect(ids(await list('filter=mine'))).toEqual([mine]);
    expect(ids(await list('filter=mine', 'secretary'))).toEqual([theirs]);
    expect(ids(await list('filter=unassigned'))).toEqual([open, unread]);
    expect(ids(await list('filter=closed'))).toEqual([closed, closedMine]);
    expect(await w.call('GET', '/api/chat/conversations?filter=archived')).toMatchObject({ status: 422 });
    // the assignee as {id, name}
    const page = await list('filter=mine');
    expect(page.items[0].assignedTo).toEqual({ id: me, name: 'user admin', avatar: null });
  });

  it('the search: a student\'s name / code → their numbers, the digits of a number, the profile name; another center\'s students never', async () => {
    const g = await conv({ phone: P.guardian, name: 'Abu Youssef', ago: 1 });
    const s1 = await conv({ phone: P.s1, ago: 2 });
    const s2 = await conv({ phone: P.s2wa, ago: 3 });
    const s4g = await conv({ phone: P.s4g, ago: 4 });
    const s4c = await conv({ phone: P.s4c, name: 'أم سارة', ago: 5 });
    const stranger = await conv({ phone: P.stranger, name: 'أبو إسلام', ago: 6 });
    // «مريم» (S2): her guardian's number and her WhatsApp
    expect(ids(await list(`q=${encodeURIComponent('مريم')}`))).toEqual([g, s2]);
    // the family name: S1 and S2 → the guardian, S1's own, S2's WhatsApp
    expect(ids(await list(`q=${encodeURIComponent('أحمد')}`))).toEqual([g, s1, s2]);
    // a code → the student's numbers incl. the portal contact
    expect(ids(await list('q=st00004'))).toEqual([s4g, s4c]);
    // digits: local, international, with spaces; a part of the number
    expect(ids(await list(`q=${encodeURIComponent('010 3333 4444')}`))).toEqual([s4c]);
    expect(ids(await list(`q=${encodeURIComponent('+201099998888')}`))).toEqual([stranger]);
    expect(ids(await list('q=9998888'))).toEqual([stranger]);
    expect(ids(await list(`q=${encodeURIComponent('٠١٠٩٩٩٩٨٨٨٨')}`))).toEqual([stranger]); // Arabic-Indic digits
    // the profile name, Arabic-normalized (أ / ا) and case-insensitive
    expect(ids(await list(`q=${encodeURIComponent('ابو اسلام')}`))).toEqual([stranger]);
    expect(ids(await list('q=abu'))).toEqual([g]);
    // center B's student on the same guardian number is not A's
    expect(ids(await list(`q=${encodeURIComponent('المركز الآخر')}`))).toEqual([]);
    // the filter still applies; nothing → empty; too short → 422
    await w.a.db.execute(sql`update wa_conversations set status = 'closed' where id = ${s2}`);
    expect(ids(await list(`q=${encodeURIComponent('مريم')}`))).toEqual([g]);
    expect(ids(await list(`q=${encodeURIComponent('مريم')}&filter=closed`))).toEqual([s2]);
    expect(ids(await list('q=zzzz'))).toEqual([]);
    expect(await w.call('GET', '/api/chat/conversations?q=a')).toMatchObject({ status: 422 });
    // LIKE wildcards are text, not patterns
    expect(ids(await list(`q=${encodeURIComponent('%%')}`))).toEqual([]);
  });

  it('matching: live, every source, archived / suspended marked, active first, at most 5, ChatMatch fields only; B\'s students never', async () => {
    const g = await conv({ phone: P.guardian, ago: 1 });
    await conv({ phone: P.s1, ago: 2 });
    await conv({ phone: P.s2wa, ago: 3 });
    await conv({ phone: P.s3, ago: 4 });
    await conv({ phone: P.s4c, ago: 5 });
    await conv({ phone: P.s5g, ago: 6 });
    await conv({ phone: P.stranger, ago: 7 });
    await conv({ phone: P.abroad, ago: 8 });
    const page = await list();
    const by = new Map(page.items.map((i) => [i.phone, i.matches]));
    const { s1, s2, s3, s4, s5 } = w.a.students;
    expect(by.get(P.guardian)).toEqual([
      { studentId: s1, name: 'يوسف أحمد', code: 'ST00001', via: 'guardian', archived: false },
      { studentId: s2, name: 'مريم أحمد', code: 'ST00002', via: 'guardian', archived: false },
    ]);
    expect(by.get(P.s1)).toEqual([{ studentId: s1, name: 'يوسف أحمد', code: 'ST00001', via: 'student', archived: false }]);
    expect(by.get(P.s2wa)).toEqual([{ studentId: s2, name: 'مريم أحمد', code: 'ST00002', via: 'whatsapp', archived: false }]);
    expect(by.get(P.s3)).toEqual([{ studentId: s3, name: 'خالد محمود', code: 'ST00003', via: 'student', archived: true }]);
    expect(by.get(P.s4c)).toEqual([{ studentId: s4, name: 'سارة حسن', code: 'ST00004', via: 'contact', archived: false }]);
    expect(by.get(P.s5g)).toEqual([{ studentId: s5, name: 'عمر فاروق', code: 'ST00005', via: 'guardian', archived: true }]);
    expect(by.get(P.stranger)).toEqual([]);
    expect(by.get(P.abroad)).toEqual([]);
    // live: a number corrected on the record changes the match at once
    await w.a.db.execute(sql`update students set guardian_phone = null where id = ${s2}`);
    expect((await w.call('GET', `/api/chat/conversations/${g}`)).json.matches.map((m: any) => m.studentId)).toEqual([s1]);
    // the strongest `via` when one number is several of a student's; an archived one after the active ones; at most 5
    await w.a.db.execute(sql`update students set guardian_phone = ${P.guardian}, phone = ${P.guardian} where id = ${s2}`);
    await w.a.db.execute(sql`update students set guardian_phone = ${P.guardian} where id = ${s3}`);
    for (let i = 0; i < 5; i++) await w.a.db.execute(sql`insert into students (code, name_ar, guardian_phone) values (${`ST1000${i}`}, ${`أخ ${i}`}, ${P.guardian})`);
    const m = (await w.call('GET', `/api/chat/conversations/${g}`)).json.matches;
    expect(m).toHaveLength(CHAT_LIMITS.matchesMax);
    expect(m[1]).toMatchObject({ studentId: s2, via: 'guardian' });
    expect(m.some((x: any) => x.studentId === s3)).toBe(false); // archived: after the 6 active ones, past the cap
    for (const x of m) expect(Object.keys(x).sort()).toEqual(['archived', 'code', 'name', 'studentId', 'via']);
    // B sees its own student on the same number, never A's
    await chatOn(w, 'b');
    await conv({ phone: P.guardian }, 'b');
    const bPage = await w.call('GET', '/api/chat/conversations', { host: 'b' });
    expect(bPage.json.items[0].matches).toEqual([{ studentId: w.b.students.s1, name: 'طالب المركز الآخر', code: 'ST00001', via: 'guardian', archived: false }]);
  });

  it('one conversation: the window (until last inbound + 24 h), the opt-out, the preview; 404 chat_not_found; the DTO\'s keys', async () => {
    const fresh = await conv({ phone: P.s1, name: 'يوسف', inboundAgo: 3600, ago: 60, unread: 2 });
    const old = await conv({ phone: P.s4g, inboundAgo: 25 * 3600, ago: 10 });
    const never = await conv({ phone: P.stranger, inboundAgo: null });
    await w.a.db.execute(sql`insert into wa_optouts (phone_e164, source) values (${P.s4g}, 'keyword')`);
    const a = (await w.call('GET', `/api/chat/conversations/${fresh}`)).json;
    expect(Object.keys(a).sort()).toEqual(['assignedTo', 'id', 'lastInboundAt', 'lastMessageAt', 'lastPreview', 'matches', 'optOutSource', 'optedOut', 'phone', 'profileName', 'status', 'unread', 'windowOpenUntil'].sort());
    expect(a).toMatchObject({ id: fresh, phone: P.s1, profileName: 'يوسف', status: 'open', unread: 2, optedOut: false, optOutSource: null, lastPreview: 'مرحبًا', assignedTo: null });
    const until = Date.parse(a.windowOpenUntil);
    expect(until - Date.parse(a.lastInboundAt)).toBe(24 * 3600_000);
    expect(until).toBeGreaterThan(Date.now());
    expect((await w.call('GET', `/api/chat/conversations/${old}`)).json).toMatchObject({ windowOpenUntil: null, optedOut: true, optOutSource: 'keyword' });
    expect((await w.call('GET', `/api/chat/conversations/${never}`)).json).toMatchObject({ windowOpenUntil: null, lastInboundAt: null });
    expect(await w.call('GET', '/api/chat/conversations/999999')).toMatchObject({ status: 404, json: { code: 'chat_not_found' } });
    expect(await w.call('GET', '/api/chat/conversations/abc')).toMatchObject({ status: 400 });
    // ids beyond the database's integers: a 4xx, never a 500
    for (const p of ['/api/chat/conversations/99999999999', '/api/chat/conversations/99999999999/messages', '/api/chat/media/99999999999']) {
      expect((await w.call('GET', p)).status, p).toBe(422);
    }
    expect((await w.call('GET', `/api/chat/conversations/${fresh}/messages?before=99999999999`)).status).toBe(422);
    expect((await w.call('PATCH', `/api/chat/conversations/${fresh}`, { body: { assignTo: 99999999999 } })).status).toBe(422);
    // another center's conversation id is not this center's
    const inB = await conv({ phone: P.abroad }, 'b');
    if (!(await rowsOf(w.a, sql`select 1 from wa_conversations where id = ${inB}`)).length) {
      expect(await w.call('GET', `/api/chat/conversations/${inB}`)).toMatchObject({ status: 404 });
    }
    // an assignee whose account is gone reads as unassigned
    await w.a.db.execute(sql`update wa_conversations set assigned_to = 987654 where id = ${fresh}`);
    expect((await w.call('GET', `/api/chat/conversations/${fresh}`)).json.assignedTo).toBeNull();
  });
});

describe.skipIf(!w.up)('the thread', () => {
  it('pages: the newest 50 first, each page oldest first, `before` to the older ones; statuses, media, reactions, replies, templates, errors', async () => {
    const c = await conv({ phone: P.guardian, inboundAgo: 60 });
    const ins = async (v: Record<string, unknown>): Promise<number> => ((await w.a.db.execute(sql`insert into wa_messages (conversation_id, wamid, direction, kind, body, template_kind, template_name,
        media_id, context_wamid, extra, status, status_rank, error_code, error_title, source, student_id, sent_by)
      values (${c}, ${v.wamid ?? null}, ${v.direction ?? 'in'}, ${v.kind ?? 'text'}, ${v.body ?? null}, ${v.templateKind ?? null}, ${v.templateName ?? null},
        ${v.mediaId ?? null}, ${v.context ?? null}, ${v.extra ? JSON.stringify(v.extra) : null}::jsonb, ${v.status ?? 'received'}, 0, ${v.errorCode ?? null},
        ${v.errorTitle ?? null}, ${v.source ?? 'inbound'}, ${v.studentId ?? null}, ${v.sentBy ?? null}) returning id`)).rows[0] as { id: number }).id;
    const first = await ins({ wamid: 'wamid.FIRST', body: 'السلام عليكم' });
    for (let i = 0; i < 100; i++) await ins({ wamid: `wamid.N${i}`, body: `رسالة ${i}` });
    const media = (await w.a.db.execute(sql`insert into wa_media (conversation_id, direction, meta_media_id, storage_key, mime, bytes, filename, status)
      values (${c}, 'in', '123456789', ${`t${w.a.tenant.id}/wa/in/2026/10/abc.pdf`}, 'application/pdf', 2048, 'جدول.pdf', 'stored') returning id`)).rows[0] as { id: number };
    const doc = await ins({ wamid: 'wamid.DOC', kind: 'document', body: 'الجدول', mediaId: media.id });
    const reply = await ins({ wamid: 'wamid.REPLY', body: 'نعم', context: 'wamid.FIRST' });
    const reaction = await ins({ wamid: 'wamid.REACT', kind: 'reaction', body: '👍', extra: { emoji: '👍', targetWamid: 'wamid.DOC' } });
    const loc = await ins({ wamid: 'wamid.LOC', kind: 'location', body: 'المركز', extra: { lat: 30.0444, lng: 31.2357, name: 'المركز', address: 'القاهرة' } });
    const tpl = await ins({ direction: 'out', kind: 'template', body: 'نص القالب', templateKind: 'absence', templateName: 'ecms_absence_v1', status: 'failed', errorCode: 131026, errorTitle: 'Message undeliverable', source: 'reminder', studentId: w.a.students.s1 });
    const mine = await ins({ direction: 'out', body: 'أهلًا', status: 'read', source: 'chat', sentBy: w.a.users.secretary });
    const unsupported = await ins({ wamid: 'wamid.UNS', kind: 'unsupported', extra: { type: 'unknown' } });
    const total = 1 + 100 + 7;

    const r1 = await w.call('GET', `/api/chat/conversations/${c}/messages`);
    expect(r1.status).toBe(200);
    expect(r1.json.conversation).toMatchObject({ id: c, phone: P.guardian });
    const p1 = r1.json.items as any[];
    expect(p1).toHaveLength(CHAT_LIMITS.messagesPage);
    expect(p1.at(-1).id).toBe(unsupported);
    expect(p1.map((m) => m.id)).toEqual([...p1.map((m) => m.id)].sort((a, b) => a - b));
    const byId = new Map(p1.map((m) => [m.id, m]));
    expect(Object.keys(byId.get(doc)).sort()).toEqual(['at', 'body', 'direction', 'error', 'id', 'kind', 'location', 'media', 'reaction', 'replyTo', 'sentBy', 'source', 'status', 'studentId', 'template'].sort());
    expect(byId.get(doc)).toMatchObject({ kind: 'document', body: 'الجدول', media: { id: media.id, mime: 'application/pdf', bytes: 2048, filename: 'جدول.pdf', status: 'stored' } });
    expect(Object.keys(byId.get(doc).media).sort()).toEqual(['bytes', 'filename', 'id', 'mime', 'status']);
    expect(byId.get(reply)).toMatchObject({ replyTo: first, body: 'نعم' });
    expect(byId.get(reaction)).toMatchObject({ kind: 'reaction', body: null, reaction: { emoji: '👍', messageId: doc } });
    expect(byId.get(loc)).toMatchObject({ location: { lat: 30.0444, lng: 31.2357, name: 'المركز', address: 'القاهرة' } });
    expect(byId.get(tpl)).toMatchObject({ direction: 'out', template: { kind: 'absence', name: 'ecms_absence_v1' }, status: 'failed', error: { code: 131026, title: 'Message undeliverable' }, source: 'reminder', studentId: w.a.students.s1 });
    expect(byId.get(mine)).toMatchObject({ status: 'read', error: null, sentBy: { id: w.a.users.secretary, name: 'user secretary' }, source: 'chat' });
    expect(byId.get(unsupported)).toMatchObject({ kind: 'unsupported', body: null, media: null, location: null, reaction: null });
    // nothing private in a DTO: no storage key, no Meta media id, no URL
    expect(r1.text).not.toContain('/wa/');
    expect(r1.text).not.toContain('123456789');
    expect(r1.text).not.toMatch(/https?:/);
    // the older pages
    const r2 = await w.call('GET', `/api/chat/conversations/${c}/messages?before=${r1.json.before}`);
    expect(r2.json.items).toHaveLength(CHAT_LIMITS.messagesPage);
    expect(r2.json.items.at(-1).id).toBeLessThan(p1[0].id);
    const r3 = await w.call('GET', `/api/chat/conversations/${c}/messages?before=${r2.json.before}`);
    expect(r3.json.items).toHaveLength(total - 2 * CHAT_LIMITS.messagesPage);
    expect(r3.json.items[0].id).toBe(first);
    expect(r3.json.before).toBeNull();
    const all = [...r3.json.items, ...r2.json.items, ...p1].map((m: any) => m.id);
    expect(new Set(all).size).toBe(total);
    // a reaction whose target is on an older page still points at it
    const old = await ins({ wamid: 'wamid.R2', kind: 'reaction', extra: { emoji: '❤️', targetWamid: 'wamid.FIRST' } });
    expect((await w.call('GET', `/api/chat/conversations/${c}/messages`)).json.items.find((m: any) => m.id === old).reaction).toEqual({ emoji: '❤️', messageId: first });
    // a removed reaction (Meta's empty emoji) reads ''
    const removed = await ins({ wamid: 'wamid.R3', kind: 'reaction', extra: { emoji: null, targetWamid: 'wamid.DOC' } });
    expect((await w.call('GET', `/api/chat/conversations/${c}/messages`)).json.items.find((m: any) => m.id === removed).reaction).toEqual({ emoji: '', messageId: doc });
    expect(await w.call('GET', '/api/chat/conversations/999999/messages')).toMatchObject({ status: 404, json: { code: 'chat_not_found' } });
    expect(await w.call('GET', `/api/chat/conversations/${c}/messages?before=x`)).toMatchObject({ status: 422 });
  });
});
