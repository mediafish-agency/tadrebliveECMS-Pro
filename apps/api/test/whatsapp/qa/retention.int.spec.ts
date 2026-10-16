/**
 * Q5 — area 4: WhatsApp RETENTION & PRIVACY, end to end on two real centers (qa-world.ts): data made through the API
 * (a connected center with its inbox on, inbound media downloaded into private storage, outbound uploads, one-click
 * reminders, a portal login link sent through the center's number, opt-outs), then:
 *  - P's purge (whatsapp/retention.ts purgeWhatsappData) on that data: R25 conversations 12 months after the LAST
 *    message (private files removed first and really gone from disk), a live send keeps its conversation, R26 events,
 *    R27 terminal outbox rows and the login-token scrub (payload AND alt_payload; every spelling the stored text masks),
 *    R28 OTP sends; never the opt-outs (they still block), never another center's rows / files (B holds the same data),
 *    never reminder_log (wa_message_id SET NULL; the history still answers);
 *  - «حذف المحادثة» (DELETE /api/chat/conversations/:id): objects + rows, a queued / in-flight send, a pending inbound
 *    download, the phone in no spelling anywhere, the opt-out kept, a new inbound = a fresh conversation, who may;
 *  - login tokens masked in everything the inbox keeps or shows, in every spelling (compared with the portal's own
 *    fragment parser and request-log.ts redactPath).
 * Bug ids Q5-R*: a test named after one fails on the current code (see the final report).
 */
import './qa-env.js';
import { chmodSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { cairoToday, toArabicDigits } from '@ecms/shared';
import { privateMedia } from '../../../src/core/storage/object-store.js';
import { WA_RETENTION, purgeWhatsappData } from '../../../src/whatsapp/retention.js';
import { resetPairSpacingForTests } from '../../../src/whatsapp/core/wa-outbox.js';
import { sendPortalLink } from '../../../src/whatsapp/send/wa-portal-link.js';
import {
  PH, addSession, approveTemplates, clientKey, drain, eventsCount, inCenter, inbound, mark, metaMessages, oneOf, openQaWorld, resetQa, rowsOf, settle,
  sql, until, type QaCenter, type QaWorld,
} from './qa-world.js';

const w: QaWorld = await openQaWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);
beforeEach(async () => {
  if (w.up) await resetQa(w);
}, 60_000);

/* ------------------------------------------------------------------ helpers */

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF q5 retention image bytes')]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('q5 png body')]);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A fresh 43-character base64url login token (PORTAL_LINK_TOKEN_RE), recognisable in any dump. */
let tokSeq = 0;
const token = (): string => `Q5tok${String(++tokSeq).padStart(4, '0')}` + 'aB3_-x9Kq7Zr2Lm5Np8Wv4Yt6Hs1Jd0Fg'.slice(0, 43 - 9);
const loginUrl = (t: string) => `https://q5w-a.ecms.tadreb.live/portal/login#t=${t}`;

/** Every file below the private root (relative paths), optionally below a prefix. */
function files(prefix = ''): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    if (!existsSync(d)) return;
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(relative(w.mediaDir, p));
    }
  };
  walk(join(w.mediaDir, prefix));
  return out.sort();
}
const ownFiles = (c: QaCenter) => files(`t${c.tenant.id}/wa`);

const count = async (c: QaCenter, table: string, where = 'true'): Promise<number> =>
  Number((await oneOf(c, sql.raw(`select count(*)::int as n from ${table} where ${where}`))).n);
const waCounts = async (c: QaCenter) => ({
  conversations: await count(c, 'wa_conversations'), messages: await count(c, 'wa_messages'), media: await count(c, 'wa_media'), outbox: await count(c, 'wa_outbox'),
});

/** Send everything queued of a center (the pair spacing forgotten between rows). */
async function flush(c: QaCenter): Promise<void> {
  for (let i = 0; i < 10; i++) {
    resetPairSpacingForTests();
    await c.db.execute(sql`update wa_outbox set due_at = now() where status = 'queued'`);
    await drain(c);
    if (!(await count(c, 'wa_outbox', `status = 'queued'`))) return;
  }
}

/** Wait for `n` more stored webhook events of `c` than `before`, then drain (statuses). */
async function statuses(c: QaCenter, before: number, n: number): Promise<void> {
  await settle(c, before, n, 8000);
}

const chatSend = (side: 'a' | 'b', id: number, text: string, who: any = 'admin') =>
  w.call('POST', `/api/chat/conversations/${id}/messages`, { host: side, who, body: { clientKey: clientKey(), text } });
const chatUpload = (side: 'a' | 'b', id: number, bytes: Buffer, name: string, caption?: string) => {
  const fd = new FormData();
  fd.set('file', new Blob([new Uint8Array(bytes)], { type: 'application/octet-stream' }), name);
  fd.set('clientKey', clientKey());
  if (caption) fd.set('caption', caption);
  return w.call('POST', `/api/chat/conversations/${id}/media`, { host: side, raw: fd });
};

/** Age a center's rows by `ms` (everything WhatsApp keeps a time on), so a purge at the real now sees them old. */
async function age(c: QaCenter, ms: number, where: { conversationId?: number } = {}): Promise<void> {
  const iv = sql.raw(`interval '${Math.round(ms / 1000)} seconds'`);
  const conv = where.conversationId;
  const onConv = (col: string) => (conv === undefined ? sql`true` : sql`${sql.raw(col)} = ${conv}`);
  await c.db.execute(sql`update wa_conversations set last_message_at = last_message_at - ${iv}, last_inbound_at = last_inbound_at - ${iv},
    created_at = created_at - ${iv} where ${onConv('id')}`);
  await c.db.execute(sql`update wa_messages set created_at = created_at - ${iv} where ${onConv('conversation_id')}`);
  await c.db.execute(sql`update wa_outbox set created_at = created_at - ${iv}, updated_at = updated_at - ${iv} where ${onConv('conversation_id')}`);
}

const purge = (c: QaCenter, now = new Date()) => purgeWhatsappData(c.conn, c.tenant.id, now);

/** The number in every spelling a person or a log could carry it. */
function phoneSpellings(e164: string): string[] {
  const intl = e164.slice(1); // 201012345678
  const national = `0${e164.slice(3)}`; // 01012345678
  const bare = e164.slice(3); // 1012345678
  return [e164, intl, national, bare, `+20 ${bare}`, `0${bare.slice(0, 2)} ${bare.slice(2)}`, toArabicDigits(national), toArabicDigits(e164), `٠${toArabicDigits(bare)}`];
}

/** Center `side` connected, templates approved, its inbox on; an inbound from the guardian opens the window. */
async function ready(side: 'a' | 'b' = 'a'): Promise<void> {
  await approveTemplates(w, side, { chat: true });
}

/** The conversation id of a number in a center. */
const convOf = async (c: QaCenter, phone: string): Promise<number | undefined> =>
  (await rowsOf(c, sql`select id from wa_conversations where phone_e164 = ${phone}`))[0]?.id;

/** An absence of S1 in a new session of G1 today (the one-click reminder's subject). */
async function absenceOfS1(c: QaCenter): Promise<{ sessionId: number }> {
  const sessionId = await addSession(c, c.seed.g1);
  await mark(c, sessionId, c.students.s1, 'absent');
  return { sessionId };
}
const remind = (side: 'a' | 'b', sessionId: number, o: { clientKey?: string; force?: boolean } = {}) => w.call('POST', '/api/reminders/send', {
  host: side, who: 'admin', body: { kind: 'absence', studentId: w.center(side).students.s1, ref: { sessionId }, clientKey: o.clientKey ?? clientKey(), ...(o.force ? { force: true } : {}) },
});

/**
 * The same WhatsApp life in a center: an inbound image (downloaded into private storage), an inbound text, an outbound
 * upload, a reminder (log row), all sent; returns the guardian's conversation id and the reminder's log id.
 */
async function life(side: 'a' | 'b'): Promise<{ conv: number; logId: number; messageId: number }> {
  const c = w.center(side);
  await ready(side);
  const img = await inbound(w, { from: PH.guardian, type: 'image', media: JPEG.toString('base64'), mime: 'image/jpeg', caption: 'صورة الواجب' }, side);
  expect((await oneOf(c, sql`select status from wa_media where id = ${img.row.media_id}`)).status).toBe('stored');
  await inbound(w, { from: PH.guardian, text: 'شكرًا لكم' }, side);
  const conv = img.row.conversation_id as number;
  const up = await chatUpload(side, conv, PNG, 'الواجب.png', 'تم التصحيح');
  expect(up.status, up.text).toBe(200);
  const { sessionId } = await absenceOfS1(c);
  const r = await remind(side, sessionId);
  expect(r.status, r.text).toBe(200);
  await flush(c);
  return { conv, logId: r.json.logId, messageId: r.json.messageId };
}

/* ================================================================== R25–R28 on real data */

describe.skipIf(!w.up)('P\'s purge on data made through the API', () => {
  it('R25: an expired conversation goes with its private files (inbound + outbound), messages, media and outbox; B (the same data) untouched; the opt-out, reminder_log and the history stay', async () => {
    const A = await life('a');
    const B = await life('b');
    // the guardian stops messages in both centers (the keyword)
    await inbound(w, { from: PH.guardian, text: 'إيقاف' }, 'a');
    await inbound(w, { from: PH.guardian, text: 'إيقاف' }, 'b');
    const aFiles = ownFiles(w.a);
    const bFiles = ownFiles(w.b);
    expect(aFiles).toHaveLength(2); // the inbound image + the outbound upload
    expect(bFiles).toHaveLength(2);
    expect(aFiles.every((f) => f.startsWith(`t${w.a.tenant.id}/wa/`))).toBe(true);
    const bBefore = await waCounts(w.b);
    // both centers' rows 13 months old: only A is purged
    const thirteen = 400 * DAY;
    await age(w.a, thirteen);
    await age(w.b, thirteen);
    const r = await purge(w.a);
    expect(r).toMatchObject({ conversations: 1, objects: 2, objectsLeft: 0, done: true });
    // A: rows and files gone
    expect(await waCounts(w.a)).toEqual({ conversations: 0, messages: 0, media: 0, outbox: 0 });
    expect(ownFiles(w.a)).toEqual([]);
    for (const f of aFiles) expect(existsSync(join(w.mediaDir, f)), f).toBe(false);
    // B: every row and file as it was
    expect(await waCounts(w.b)).toEqual(bBefore);
    expect(ownFiles(w.b)).toEqual(bFiles);
    // never the opt-out (it is about the number); never the reminder history (its link to the message only)
    expect(await rowsOf(w.a, sql`select phone_e164, source from wa_optouts`)).toEqual([{ phone_e164: PH.guardian, source: 'keyword' }]);
    expect(await rowsOf(w.a, sql`select id, wa_message_id, channel from reminder_log`)).toEqual([{ id: A.logId, wa_message_id: null, channel: 'wa_api' }]);
    const h = await w.call('GET', `/api/reminders/history?studentId=${w.a.students.s1}`, { who: 'admin' });
    expect(h.status, h.text).toBe(200);
    expect(h.json.find((e: any) => e.id === A.logId)).toMatchObject({ channel: 'wa_api', kind: 'absence', waStatus: null });
    // the opt-out still blocks: a reminder (with force) and the chat's start
    const { sessionId } = await absenceOfS1(w.a);
    const again = await remind('a', sessionId, { force: true });
    expect([again.status, again.json?.code]).toEqual([409, 'wa_opted_out']);
    const start = await w.call('POST', '/api/chat/start', { who: 'admin', body: { studentId: w.a.students.s1, phone: PH.guardian, clientKey: clientKey() } });
    expect([start.status, start.json?.code]).toEqual([409, 'wa_opted_out']);
    // the guardian writes again: a fresh conversation, nothing of the old one
    const fresh = await inbound(w, { from: PH.guardian, text: 'مرحبًا من جديد' }, 'a');
    expect(fresh.row.conversation_id).not.toBe(A.conv);
    expect(await waCounts(w.a)).toMatchObject({ conversations: 1, messages: 1, media: 0 });
    // idempotent: nothing more today
    expect(await purge(w.a)).toMatchObject({ conversations: 0, objects: 0, outbox: 0, scrubbed: 0, webhookEvents: 0, otpSends: 0, done: true });
    // B's own purge takes B's (its tenant id, its files)
    expect(await purge(w.b)).toMatchObject({ conversations: 1, objects: 2 });
    expect(ownFiles(w.b)).toEqual([]);
    expect(await rowsOf(w.b, sql`select wa_message_id from reminder_log`)).toEqual([{ wa_message_id: null }]);
    void B;
  });

  it('R25: an old conversation with ONE recent message stays (old messages and files with it); just past 12 months after the last message it goes', async () => {
    await ready('a');
    const first = await inbound(w, { from: PH.guardian, type: 'image', media: JPEG.toString('base64'), mime: 'image/jpeg' });
    const conv = first.row.conversation_id as number;
    await age(w.a, 500 * DAY);
    await inbound(w, { from: PH.guardian, text: 'رسالة حديثة' });
    expect(await purge(w.a)).toMatchObject({ conversations: 0, objects: 0 });
    expect(await waCounts(w.a)).toMatchObject({ conversations: 1, messages: 2, media: 1 });
    expect(ownFiles(w.a)).toHaveLength(1);
    // the last message 12 months and a day ago: the whole conversation goes
    await w.a.db.execute(sql`update wa_conversations set last_message_at = now() - interval '12 months 1 day' where id = ${conv}`);
    expect(await purge(w.a)).toMatchObject({ conversations: 1, objects: 1 });
    expect(ownFiles(w.a)).toEqual([]);
    // a day short of 12 months: kept
    const again = await inbound(w, { from: PH.guardian, text: 'ثالثة' });
    await w.a.db.execute(sql`update wa_conversations set last_message_at = now() - interval '12 months' + interval '1 day' where id = ${again.row.conversation_id}`);
    expect(await purge(w.a)).toMatchObject({ conversations: 0 });
  });

  it('R25: an expired conversation with a LIVE send (queued, in doubt) waits for it — the send is never dropped; once it is terminal the conversation goes', async () => {
    await ready('a');
    // only the statuses this test sends (the fake's automatic sent / delivered would race the in-doubt step)
    await w.control('/__env', { autoStatuses: false });
    const { row } = await inbound(w, { from: PH.guardian, text: 'سؤال' });
    const conv = row.conversation_id as number;
    const q = await chatSend('a', conv, 'الرد على سؤالك');
    expect(q.status, q.text).toBe(200);
    await age(w.a, 400 * DAY);
    // queued (the worker has not run): kept, the row untouched
    expect(await purge(w.a)).toMatchObject({ conversations: 0, outbox: 0 });
    expect(await rowsOf(w.a, sql`select status from wa_outbox`)).toEqual([{ status: 'queued' }]);
    // in doubt (Meta took it, the answer was lost): kept too
    await w.control('/__faults', { path: '/messages', kind: 'drop_response', applied: true });
    await flush(w.a);
    expect(await rowsOf(w.a, sql`select status from wa_outbox`)).toEqual([{ status: 'in_doubt' }]);
    await age(w.a, 400 * DAY);
    expect(await purge(w.a)).toMatchObject({ conversations: 0 });
    expect(await count(w.a, 'wa_messages')).toBe(2);
    // Meta's status settles it (sent): a terminal row — the conversation goes now
    const [m] = await metaMessages(w);
    const before = await eventsCount(w.a);
    await w.control('/__status', { wamid: m.wamid, status: 'delivered' });
    await statuses(w.a, before, 1);
    expect((await oneOf(w.a, sql`select status from wa_outbox`)).status).toBe('sent');
    await age(w.a, 400 * DAY);
    expect(await purge(w.a)).toMatchObject({ conversations: 1 });
    expect(await waCounts(w.a)).toEqual({ conversations: 0, messages: 0, media: 0, outbox: 0 });
  });

  it('R27: a portal login link sent through the center\'s number — stored masked at once; the outbox payload AND alt_payload hold the token for 24 h, then masked (valid JSON, updated_at kept); a live row keeps it', async () => {
    await ready('a');
    await inbound(w, { from: PH.guardian, text: 'أريد الدخول إلى البوابة' }); // the window is open: free text + the template as alt
    const t = token();
    const url = loginUrl(t);
    const sent = await inCenter(w.a, () => sendPortalLink(w.a.conn, w.a.tenant, {
      linkId: 9001, studentId: w.a.students.s1, phoneE164: PH.guardian, url, centerAr: 'مركز النور', userId: w.a.users.admin,
      message: `رابط الدخول إلى البوابة: ${url}\nصالح لمدة 24 ساعة ولمرة واحدة.`,
    }));
    expect(sent).toMatchObject({ status: 'pending' });
    const [ob] = await rowsOf(w.a, sql`select id, payload::text as p, alt_payload::text as a, updated_at from wa_outbox`);
    expect(ob.p).toContain(t);
    expect(ob.a).toContain(t);
    // what the inbox keeps never holds it: the message, the preview, the list, the thread; nothing in reminder_log
    expect(JSON.stringify(await rowsOf(w.a, sql`select body from wa_messages`))).not.toContain(t);
    expect(JSON.stringify(await rowsOf(w.a, sql`select last_preview from wa_conversations`))).not.toContain(t);
    expect((await w.call('GET', '/api/chat/conversations')).text).not.toContain(t);
    expect(JSON.stringify(await rowsOf(w.a, sql`select message from reminder_log`))).not.toContain(t);
    await flush(w.a);
    expect((await metaMessages(w)).find((m: any) => m.type === 'text')?.body.text.body).toContain(url);
    const [{ updated_at: updatedAt }] = await rowsOf(w.a, sql`select updated_at from wa_outbox where id = ${ob.id}`);
    // 23 hours on: still there (the link lives 24 h); 25 hours on: masked in both, valid JSON, updated_at unchanged
    expect((await purge(w.a, new Date(Date.now() + 23 * HOUR))).scrubbed).toBe(0);
    expect((await purge(w.a, new Date(Date.now() + 25 * HOUR))).scrubbed).toBe(1);
    const [after] = await rowsOf(w.a, sql`select payload, alt_payload, payload::text as p, alt_payload::text as a, updated_at from wa_outbox where id = ${ob.id}`);
    expect(after.p).not.toContain(t);
    expect(after.a).not.toContain(t);
    expect(after.payload.text.body).toContain('/portal/login#t=…');
    expect(JSON.stringify(after.alt_payload)).toContain('/portal/login#t=…');
    expect(new Date(after.updated_at).getTime()).toBe(new Date(updatedAt).getTime());
    // a LIVE row (a second link, queued: the worker has not run) keeps its token — it has not left yet
    const t2 = token();
    await inCenter(w.a, () => sendPortalLink(w.a.conn, w.a.tenant, {
      linkId: 9002, studentId: w.a.students.s1, phoneE164: PH.guardian, url: loginUrl(t2), centerAr: 'مركز النور', userId: w.a.users.admin, message: `الرابط: ${loginUrl(t2)}`,
    }));
    await w.a.db.execute(sql`update wa_outbox set created_at = now() - interval '3 days' where status = 'queued'`);
    expect((await purge(w.a)).scrubbed).toBe(0);
    expect((await oneOf(w.a, sql`select payload::text as p from wa_outbox where status = 'queued'`)).p).toContain(t2);
    // 30 days after its last update the terminal row goes, the live one stays
    await w.a.db.execute(sql`update wa_outbox set updated_at = now() - interval '31 days' where id = ${ob.id}`);
    expect((await purge(w.a)).outbox).toBe(1);
    expect(await rowsOf(w.a, sql`select status from wa_outbox`)).toEqual([{ status: 'queued' }]);
  });

  it('Q5-R1: R27\'s scrub masks a login token in every spelling the stored text masks (%23t=, %23T=, #T=, #t%3D) — a chat text\'s outbox payload keeps none past 24 h', async () => {
    await ready('a');
    const { row } = await inbound(w, { from: PH.guardian, text: 'الرابط لا يعمل' });
    const conv = row.conversation_id as number;
    const spellings: Record<string, (t: string) => string> = {
      '#t=': (t) => `https://q5w-a.ecms.tadreb.live/portal/login#t=${t}`,
      '%23t=': (t) => `https://q5w-a.ecms.tadreb.live/portal/login%23t=${t}`,
      '%23T=': (t) => `https://q5w-a.ecms.tadreb.live/portal/login%23T=${t}`,
      '#T=': (t) => `https://q5w-a.ecms.tadreb.live/portal/login#T=${t}`,
      '#t%3D': (t) => `https://q5w-a.ecms.tadreb.live/portal/login#t%3D${t}`,
      '%23t%3D': (t) => `https://q5w-a.ecms.tadreb.live/portal/login%23t%3D${t}`,
    };
    const tokens: Record<string, string> = {};
    for (const [name, f] of Object.entries(spellings)) {
      tokens[name] = token();
      const r = await chatSend('a', conv, `جرّب هذا الرابط: ${f(tokens[name]!)}`);
      expect(r.status, r.text).toBe(200);
      // the stored text masks every one of them (maskPortalLoginToken)
      expect(r.json.body, name).not.toContain(tokens[name]);
    }
    await flush(w.a);
    expect(await count(w.a, 'wa_outbox', `status = 'sent'`)).toBe(Object.keys(spellings).length);
    await purge(w.a, new Date(Date.now() + 25 * HOUR));
    const payloads = (await rowsOf(w.a, sql`select payload::text as p from wa_outbox`)).map((x) => x.p as string).join('\n');
    const kept = Object.entries(tokens).filter(([, t]) => payloads.includes(t)).map(([n]) => n);
    expect(kept, 'spellings whose live token outlived the 24-hour scrub').toEqual([]);
  });

  it('R26 / R28 on real events and OTP sends: a processed event 7 days after processing, one never processed 7 days after receipt; OTP sends 7 days; a younger one stays', async () => {
    await ready('a');
    await inbound(w, { from: PH.guardian, text: 'مرحبًا' });
    const processed = await count(w.a, 'wa_webhook_events', 'processed_at is not null');
    expect(processed).toBeGreaterThan(0);
    // an event stored while the worker does not run (never processed)
    const before = await eventsCount(w.a);
    await w.control('/__inbound', { from: PH.s3g, text: 'لم تُعالج بعد' });
    await until(async () => (await eventsCount(w.a)) > before, 6000, 'the stored event');
    expect(await count(w.a, 'wa_webhook_events', 'processed_at is null')).toBe(1);
    // the OTP route's rows (what M2's sender writes: no code, no number)
    // 2 days old and new: 8 / 6 days old at «6 days on», 10 / 8 at «8 days on»
    for (const [i, days] of [[1, 2], [2, 0]] as const) {
      await w.a.db.execute(sql`insert into wa_otp_sends (idem_key, language, status, created_at) values (${`otp:q5:${i}`}, 'ar', 'accepted', now() - make_interval(days => ${days}))`);
    }
    // 6 days on: nothing but the OTP send that is then 8 days old
    expect(await purge(w.a, new Date(Date.now() + 6 * DAY))).toMatchObject({ webhookEvents: 0, otpSends: 1 });
    // 8 days on: every event (processed or not) and the other OTP send
    const total = await count(w.a, 'wa_webhook_events');
    expect(await purge(w.a, new Date(Date.now() + 8 * DAY))).toMatchObject({ webhookEvents: total, otpSends: 1 });
    expect(await count(w.a, 'wa_webhook_events')).toBe(0);
    // never the conversations, messages or opt-outs on these rules
    expect(await count(w.a, 'wa_messages')).toBe(1);
  });
});

/* ================================================================== «حذف المحادثة» */

describe.skipIf(!w.up)('«حذف المحادثة» (DELETE /api/chat/conversations/:id)', () => {
  it('who may: whatsapp:manage only (owner, admin, the chat-role teacher refused all the same); never another center\'s conversation; nothing deleted by a refusal', async () => {
    await ready('a');
    await ready('b');
    const { row } = await inbound(w, { from: PH.guardian, type: 'image', media: JPEG.toString('base64'), mime: 'image/jpeg' });
    const conv = row.conversation_id as number;
    const keep = await waCounts(w.a);
    for (const who of ['secretary', 'teacher', 'teacherchat', 'accountant'] as const) {
      const r = await w.call('DELETE', `/api/chat/conversations/${conv}`, { who });
      expect(r.status, `${who} ${r.text}`).toBe(403);
    }
    expect((await w.call('DELETE', `/api/chat/conversations/${conv}`, { who: 'inactive' })).status).toBe(401);
    expect((await w.call('DELETE', `/api/chat/conversations/${conv}`, { who: null })).status).toBe(401);
    // B's admin on B's host: B has no such conversation (another center's id is simply not there)
    expect(await count(w.b, 'wa_conversations', `id = ${conv}`)).toBe(0);
    const b = await w.call('DELETE', `/api/chat/conversations/${conv}`, { host: 'b', who: 'admin' });
    expect([b.status, b.json?.code]).toEqual([404, 'chat_not_found']);
    // A's token presented on B's host
    const cross = await w.call('DELETE', `/api/chat/conversations/${conv}`, { host: 'b', token: await w.token('owner', 'a') });
    expect(cross.status).toBe(401);
    expect(await waCounts(w.a)).toEqual(keep);
    expect(ownFiles(w.a)).toHaveLength(1);
    // the owner may
    expect((await w.call('DELETE', `/api/chat/conversations/${conv}`, { who: 'owner' })).status).toBe(204);
    expect(await waCounts(w.a)).toEqual({ conversations: 0, messages: 0, media: 0, outbox: 0 });
    expect(ownFiles(w.a)).toEqual([]);
  });

  it('a queued send goes with the rows and never reaches Meta; the phone in no spelling in the audit row, the notifications, the stream or the logs; the opt-out stays and blocks; a new inbound is a fresh conversation', async () => {
    await ready('a');
    const sse = await w.stream('admin');
    const { row } = await inbound(w, { from: PH.guardian, type: 'image', media: JPEG.toString('base64'), mime: 'image/jpeg', name: 'أبو يوسف' });
    const conv = row.conversation_id as number;
    expect((await chatUpload('a', conv, PNG, 'رد.png')).status).toBe(200);
    expect((await w.call('PATCH', `/api/chat/conversations/${conv}`, { who: 'admin', body: { optedOut: true } })).status).toBe(200);
    const q = await chatSend('a', conv, 'رسالة لم تُرسل بعد');
    expect(q.status, q.text).toBe(200);
    expect(await rowsOf(w.a, sql`select status from wa_outbox where message_id = ${q.json.id}`)).toEqual([{ status: 'queued' }]);
    const sentBefore = (await metaMessages(w)).length;
    w.clearLogs();
    const del = await w.call('DELETE', `/api/chat/conversations/${conv}`, { who: 'admin' });
    expect(del.status, del.text).toBe(204);
    expect(await waCounts(w.a)).toEqual({ conversations: 0, messages: 0, media: 0, outbox: 0 });
    expect(ownFiles(w.a)).toEqual([]);
    // the worker finds nothing to send
    await flush(w.a);
    expect(await metaMessages(w)).toHaveLength(sentBefore);
    // the deleted event reaches the stream as {c, k} only
    const ev = await sse.next((e) => e.event === 'chat' && (e.data as any).k === 'deleted');
    expect(ev.data).toEqual({ c: conv, k: 'deleted' });
    sse.close();
    // no spelling of the number anywhere the deletion wrote
    const audit = JSON.stringify(await rowsOf(w.a, sql`select model, changes from audit_log where model like 'wa-%'`));
    const notes = JSON.stringify(await rowsOf(w.a, sql`select * from notifications`));
    const logs = w.logs().join('\n');
    const frames = JSON.stringify(sse.events);
    for (const s of phoneSpellings(PH.guardian)) {
      expect(audit, `audit ${s}`).not.toContain(s);
      expect(notes, `notifications ${s}`).not.toContain(s);
      expect(logs, `logs ${s}`).not.toContain(s);
      expect(frames, `stream ${s}`).not.toContain(s);
    }
    expect(await rowsOf(w.a, sql`select changes from audit_log where model = 'wa-conversation'`)).toEqual([
      { changes: { phone: ['010****5678', null], messages: [3, null], media: [2, null] } },
    ]);
    // the opt-out is about the number: kept, and it still blocks a template
    expect(await rowsOf(w.a, sql`select phone_e164, source from wa_optouts`)).toEqual([{ phone_e164: PH.guardian, source: 'staff' }]);
    const start = await w.call('POST', '/api/chat/start', { who: 'admin', body: { studentId: w.a.students.s1, phone: PH.guardian, clientKey: clientKey() } });
    expect([start.status, start.json?.code]).toEqual([409, 'wa_opted_out']);
    // the guardian writes again: a new conversation with only that message
    const again = await inbound(w, { from: PH.guardian, text: 'هل وصلت رسالتي؟' });
    expect(again.row.conversation_id).not.toBe(conv);
    expect(await waCounts(w.a)).toEqual({ conversations: 1, messages: 1, media: 0, outbox: 0 });
    const page = await w.call('GET', `/api/chat/conversations/${again.row.conversation_id}/messages`);
    expect(page.json.items.map((m: any) => m.body)).toEqual(['هل وصلت رسالتي؟']);
    expect(page.json.conversation).toMatchObject({ optedOut: true, unread: 1 });
  });

  it('a send in flight (Meta took it, the answer is late) while the conversation is deleted: nothing comes back — no row, no conversation, the late statuses ignored', async () => {
    await ready('a');
    const { row } = await inbound(w, { from: PH.guardian, text: 'سؤال' });
    const conv = row.conversation_id as number;
    expect((await chatSend('a', conv, 'جوابنا')).status).toBe(200);
    // Meta accepts the message, then holds the answer 1.5 s and drops it
    await w.control('/__faults', { path: '/messages', kind: 'timeout', applied: true, delayMs: 1500 });
    resetPairSpacingForTests();
    const pass = drain(w.a);
    await until(async () => (await metaMessages(w)).length > 0, 5000, 'Meta took the send');
    expect((await oneOf(w.a, sql`select status from wa_outbox`)).status).toBe('sending');
    const del = await w.call('DELETE', `/api/chat/conversations/${conv}`, { who: 'admin' });
    expect(del.status, del.text).toBe(204);
    await pass;
    expect(await waCounts(w.a)).toEqual({ conversations: 0, messages: 0, media: 0, outbox: 0 });
    // Meta's statuses for that message arrive: ignored, nothing recreated
    const [m] = await metaMessages(w);
    const before = await eventsCount(w.a);
    await w.control('/__status', { wamid: m.wamid, status: 'delivered' });
    await statuses(w.a, before, 1);
    expect(await waCounts(w.a)).toEqual({ conversations: 0, messages: 0, media: 0, outbox: 0 });
  });

  it('an inbound download still running when the conversation is deleted: the file it stores is removed again, no row comes back', async () => {
    await ready('a');
    const first = await inbound(w, { from: PH.guardian, text: 'سأرسل صورة' });
    const conv = first.row.conversation_id as number;
    // the image arrives; the worker's download is held at the private store's write
    const store = privateMedia();
    const realPut = store.put.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let putKey = '';
    (store as any).put = async (key: string, bytes: Buffer, o: any) => {
      putKey = key;
      await gate;
      return realPut(key, bytes, o);
    };
    try {
      const before = await eventsCount(w.a);
      await w.control('/__inbound', { from: PH.guardian, type: 'image', media: JPEG.toString('base64'), mime: 'image/jpeg' });
      await until(async () => (await eventsCount(w.a)) > before, 6000, 'the image event');
      const pass = drain(w.a);
      await until(() => putKey !== '', 6000, 'the download reaching the store');
      expect(await rowsOf(w.a, sql`select status from wa_media`)).toEqual([{ status: 'pending' }]);
      const del = await w.call('DELETE', `/api/chat/conversations/${conv}`, { who: 'admin' });
      expect(del.status, del.text).toBe(204);
      release();
      await pass;
      expect(existsSync(join(w.mediaDir, putKey)), 'the downloaded file').toBe(false);
      expect(ownFiles(w.a)).toEqual([]);
      expect(await waCounts(w.a)).toEqual({ conversations: 0, messages: 0, media: 0, outbox: 0 });
    } finally {
      (store as any).put = realPut;
      release?.();
    }
  });

  it('Q5-R3: a store that does not remove the files (a permission error) never leaves a deleted conversation\'s private files without a row', async () => {
    await ready('a');
    const { row } = await inbound(w, { from: PH.guardian, type: 'image', media: JPEG.toString('base64'), mime: 'image/jpeg' });
    const conv = row.conversation_id as number;
    const [m] = await rowsOf(w.a, sql`select storage_key from wa_media`);
    const dir = dirname(join(w.mediaDir, m.storage_key));
    chmodSync(dir, 0o500); // the file cannot be unlinked
    let status = 0;
    try {
      status = (await w.call('DELETE', `/api/chat/conversations/${conv}`, { who: 'admin' })).status;
    } finally {
      chmodSync(dir, 0o700);
    }
    const fileLeft = existsSync(join(w.mediaDir, m.storage_key));
    const rowLeft = (await count(w.a, 'wa_media', `storage_key = '${m.storage_key}'`)) > 0;
    // either the file is gone, or the call failed and kept its row (retention's rule: objects proven gone first)
    expect({ status, orphanFile: fileLeft && !rowLeft }).toEqual(fileLeft ? { status: 503, orphanFile: false } : { status: 204, orphanFile: false });
  });

  it('Q5-R4: a send Meta refused stays «not sent» once its conversation is deleted — the absences list and wa_recently_sent', async () => {
    await ready('a');
    await w.control('/__env', { notOnWhatsApp: [PH.guardian] });
    const { sessionId } = await absenceOfS1(w.a);
    const r = await remind('a', sessionId);
    expect(r.status, r.text).toBe(200);
    const before = await eventsCount(w.a);
    await flush(w.a);
    await statuses(w.a, before, 1);
    expect((await oneOf(w.a, sql`select status from wa_messages where id = ${r.json.messageId}`)).status).toBe('failed');
    const sentAt = async () => (await w.call('GET', `/api/reminders/absences?date=${cairoToday()}`, { who: 'admin' })).json
      .find((x: any) => x.studentId === w.a.students.s1 && x.sessionId === sessionId)?.lastSentAt ?? null;
    expect(await sentAt()).toBeNull(); // M2's rule: a failed API send is not «sent»
    const conv = (await convOf(w.a, PH.guardian))!;
    expect((await w.call('DELETE', `/api/chat/conversations/${conv}`, { who: 'admin' })).status).toBe(204);
    // the guardian never got it: still not «sent», and a second try is not «recently sent»
    await w.control('/__env', { notOnWhatsApp: [] });
    expect(await sentAt()).toBeNull();
    const retry = await remind('a', sessionId);
    expect([retry.status, retry.json?.code]).toEqual([200, undefined]);
  });
});

/* ================================================================== login tokens masked everywhere */

describe.skipIf(!w.up)('a portal login token is never kept usable by the inbox', () => {
  it('every spelling the shared rule masks — out text, out caption, in text, in caption — in the rows, the previews, the list, the thread, the search and the stream', async () => {
    await ready('a');
    const sse = await w.stream('admin');
    const { row } = await inbound(w, { from: PH.guardian, text: 'مرحبًا' });
    const conv = row.conversation_id as number;
    const base = 'https://q5w-a.ecms.tadreb.live/portal/login';
    const forms: [string, (t: string, u: string) => string][] = [
      ['#t= in a URL', (t) => `الرابط: ${base}#t=${t}`],
      ['%23t=', (t) => `الرابط: ${base}%23t=${t}`],
      ['%23T=', (t) => `الرابط: ${base}%23T=${t}`],
      ['#t%3D', (t) => `الرابط: ${base}#t%3D${t}`],
      ['#T=', (t) => `الرابط: ${base}#T=${t}`],
      ['inside a longer URL', (t) => `افتح https://wrap.example/r?u=${base}#t=${t}&utm_source=wa ثم أكمل`],
      ['two tokens', (t, u) => `الأول ${base}#t=${t} والثاني ${base}#t=${u}`],
      ['at the very end', (t) => `${base}#t=${t}`],
      ['then punctuation', (t) => `الرابط (${base}#t=${t}). شكرًا،`],
      ['then Arabic, no space', (t) => `${base}#t=${t}شكرًا`],
    ];
    const used: Record<string, string[]> = {};
    for (const [name, f] of forms) {
      const t = token();
      const u = token();
      used[name] = [t, ...(f(t, u).includes(u) ? [u] : [])];
      const text = f(t, u);
      expect((await chatSend('a', conv, `خارج: ${text}`)).status).toBe(200);
      expect((await chatUpload('a', conv, PNG, 'صورة.png', `تعليق: ${text}`)).status).toBe(200);
      await inbound(w, { from: PH.guardian, text: `داخل: ${text}` });
      await inbound(w, { from: PH.guardian, type: 'image', media: JPEG.toString('base64'), mime: 'image/jpeg', caption: `تعليق وارد: ${text}` });
    }
    const all = Object.values(used).flat();
    const where: Record<string, string> = {
      messages: JSON.stringify(await rowsOf(w.a, sql`select body from wa_messages`)),
      previews: JSON.stringify(await rowsOf(w.a, sql`select last_preview from wa_conversations`)),
      list: (await w.call('GET', '/api/chat/conversations')).text,
      one: (await w.call('GET', `/api/chat/conversations/${conv}`)).text,
      thread: (await w.call('GET', `/api/chat/conversations/${conv}/messages`)).text,
      stream: JSON.stringify(sse.events),
      logs: w.logs().join('\n'),
    };
    sse.close();
    const leaks = Object.entries(where).flatMap(([k, text]) => Object.entries(used).filter(([, ts]) => ts.some((t) => text.includes(t))).map(([n]) => `${k}: ${n}`));
    expect(leaks).toEqual([]);
    // the thread shows the masked form
    expect(where.thread).toContain('#t=…');
    expect(where.thread).toContain('%23t=…');
    // the search finds nothing by a token
    for (const t of all.slice(0, 3)) {
      const s = await w.call('GET', `/api/chat/conversations?q=${encodeURIComponent(t)}`);
      expect(s.status).toBe(200);
      expect(s.json.items).toEqual([]);
    }
  });

  it('Q5-R2 (fixed): a login link the portal itself accepts with another fragment parameter first (#x=1&t=…, #&t=…), and the same link encoded on the way (once or twice), are stored with the token masked', async () => {
    await ready('a');
    const { row } = await inbound(w, { from: PH.guardian, text: 'مرحبًا' });
    const conv = row.conversation_id as number;
    const base = 'https://q5w-a.ecms.tadreb.live/portal/login';
    // apps/web portal-link-early.ts linkTokenFromHash takes `t` from ANY `&`-part of the fragment
    const forms: [string, (t: string) => string][] = [
      ['#x=1&t=', (t) => `${base}#x=1&t=${t}`],
      ['#&t=', (t) => `${base}#&t=${t}`],
      ['%23x=1%26t%3D', (t) => `${base}%23x=1%26t%3D${t}`],
      ['%2523t%253D (twice encoded)', (t) => `${base}%2523t%253D${t}`],
    ];
    const used: Record<string, string> = {};
    for (const [name, f] of forms) {
      used[name] = token();
      expect((await chatSend('a', conv, `الرابط: ${f(used[name]!)}`)).status).toBe(200);
      await inbound(w, { from: PH.guardian, text: `رابطي: ${f(used[name]!)}` });
    }
    const stored = JSON.stringify(await rowsOf(w.a, sql`select body from wa_messages`)) + (await w.call('GET', `/api/chat/conversations/${conv}/messages`)).text;
    expect(Object.entries(used).filter(([, t]) => stored.includes(t)).map(([n]) => n)).toEqual([]);
  });

  it('Q5-R5 (fixed): an inbound location whose name / address carries a login link is stored and shown with the token masked (the thread\'s location)', async () => {
    await ready('a');
    const t = token();
    const u = token();
    const { row } = await inbound(w, {
      from: PH.guardian, type: 'location',
      location: { latitude: 30.0444, longitude: 31.2357, name: `مكان ${loginUrl(t)}`, address: `العنوان ${loginUrl(u)}` },
    });
    const thread = (await w.call('GET', `/api/chat/conversations/${row.conversation_id}/messages`)).text;
    const kept = JSON.stringify(await rowsOf(w.a, sql`select body, extra from wa_messages`));
    expect({ thread: [t, u].filter((x) => thread.includes(x)).length, stored: [t, u].filter((x) => kept.includes(x)).length }).toEqual({ thread: 0, stored: 0 });
  });
});

void WA_RETENTION;
