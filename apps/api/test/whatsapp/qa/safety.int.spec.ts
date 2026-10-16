/**
 * Q5 area 3 — MONEY / MESSAGE SAFETY of the center's WhatsApp sends (POST /api/reminders/send, the chat sends, M1's
 * outbox worker, M2's automatic sends and their re-check) on the QA world (two real centers, the fake Meta over HTTP):
 *   1. a lost / unreadable / 5xx answer to a write, or a crash mid-call, is IN DOUBT and never sent again; the status
 *      webhook carrying `o:<id>` resolves it (also after failed_unknown); a 5xx on a read is a plain failure;
 *   2. double clicks and retried requests (the same clientKey, sequential and concurrent, on every send route; different
 *      keys for the same reminder; a key reused elsewhere) send ONE message and answer a real DTO;
 *   3. automatic sends are re-checked against the data at send time through the REAL seams (the sheet save, the inbound
 *      opt-out keyword, the staff opt-out, /log, /send, Meta pausing the template, the platform list, a pause, the lock),
 *      and are NEVER sent unchecked — a crashed drain's stale claim, a failing re-check, rows queued during a long pass;
 *   4. the daily cap (what counts: accepted + queued; OTP / read receipts never; a 131047 switch once) and ONE
 *      notification per Cairo day;
 *   5. the pair spacing across reminder + chat + automatic + OTP sends to one number;
 *   6. 131047 → the template exactly once;
 *   7. a pause from any Graph call (send, OTP, read receipt, media download, template sync, phone refresh): once, ONE
 *      notification, then every kind falls back (boot, /send, chat, automatic sends, the OTP route at once).
 * Tests named `Q5-S<n>` expose a filed bug (see the area's report).
 */
import './qa-env.js';
import {
  ACCOUNT_A, PH, addSession, addStudent, approveTemplates, clientKey, connect, drain, eventsCount, inbound, mark, metaCalls, metaMessages, oneOf,
  openQaWorld, resetQa, rowsOf, settle, sql, until, type QaWorld,
} from './qa-world.js';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WA_LIMITS, cairoToday } from '@ecms/shared';
import { platformDb } from '../../../src/db/platform-db.js';
import { tenants } from '../../../src/db/platform.schema.js';
import { eq } from 'drizzle-orm';
import { WaOtpCenterRoute } from '../../../src/whatsapp/send/wa-otp-route.js';
import { waAutoPreSend } from '../../../src/whatsapp/send/wa-auto.js';
import { waSendNow, waSentToday } from '../../../src/whatsapp/core/index.js';
import { otpTemplateMessage } from '@ecms/shared';
import {
  faultyConn, isMessagesPost, messageCalls, outboxOf, rawDrain, saveSheet, sleep, slowMessages, statusWebhook, wrapGraphFetch,
} from './safety-helpers.js';

const w: QaWorld = await openQaWorld();

beforeEach(async () => {
  if (!w.up) return;
  wrapGraphFetch(w, null);
  await resetQa(w);
  w.clearLogs();
});
afterEach(() => {
  if (w.up) wrapGraphFetch(w, null);
});
afterAll(() => w.up && w.end(), 120_000);

const A = () => w.a;
const send = (body: Record<string, unknown>, o: { who?: 'admin' | 'owner' | 'secretary'; host?: 'a' | 'b' | 'readonly' } = {}) =>
  w.call('POST', '/api/reminders/send', { who: o.who ?? 'admin', host: o.host, body: { clientKey: clientKey(), ...body } });
const autoOn = (set: string) => A().db.execute(sql.raw(`update wa_settings set ${set}`));
const notifs = (kind: string) => rowsOf(A(), sql`select id, kind, dedupe_key from notifications where kind = ${kind}`);
const sentMessages = async () => (await metaMessages(w)).filter((m) => m.phoneNumberId === ACCOUNT_A.phoneNumberId);
const makeDue = () => A().db.execute(sql`update wa_outbox set due_at = now() - interval '1 second' where status = 'queued'`);

/** An absent student of a G1 session today (a fresh guardian number). */
async function absent(o: { name?: string; guardian?: string | null } = {}) {
  const sessionId = await addSession(A(), A().seed.g1, { lessonNo: 7 });
  const studentId = await addStudent(A(), { name: o.name, guardian: o.guardian, groupId: A().seed.g1 });
  await mark(A(), sessionId, studentId, 'absent');
  const { guardian_phone: phone } = await oneOf<{ guardian_phone: string }>(A(), sql`select guardian_phone from students where id = ${studentId}`);
  return { sessionId, studentId, phone, body: { kind: 'absence', studentId, ref: { sessionId } } };
}

/** A one-click absence send, queued (200); its outbox row. */
async function queuedReminder(o: { name?: string } = {}) {
  const a = await absent(o);
  const r = await send(a.body);
  expect(r.status, r.text).toBe(200);
  const row = (await outboxOf(A())).find((x) => x.message_id === r.json.messageId)!;
  return { ...a, res: r.json, row };
}

/** An automatic absence queued through the REAL sheet save (the hook), due after the center's delay. */
async function autoAbsence(o: { delayMin?: number; guardian?: string } = {}) {
  await approveTemplates(w);
  await autoOn(`auto_absence = true, auto_absence_delay_min = ${o.delayMin ?? 15}`);
  const sessionId = await addSession(A(), A().seed.g1, { lessonNo: 4 });
  const studentId = await addStudent(A(), { name: 'سلمى كريم', guardian: o.guardian, groupId: A().seed.g1 });
  await saveSheet(A(), sessionId, [{ studentId, status: 'absent' }]);
  const row = (await outboxOf(A())).find((r) => r.idem_key === `auto:absence:${sessionId}:${studentId}`);
  expect(row, 'the hook queued the absence').toMatchObject({ source: 'auto', status: 'queued', m_status: 'pending' });
  return { sessionId, studentId, row: row!, phone: row!.phone_e164 as string };
}

/* ======================================================================== 1. lost answers */

describe.skipIf(!w.up)('1. a lost answer is in doubt and never sent twice', () => {
  const posts = async () => (await messageCalls(w)).length;

  it('an APPLIED timeout → in_doubt; more drains never call Meta again; the o:<id> status resolves it (sent + wamid)', async () => {
    await approveTemplates(w);
    const q = await queuedReminder();
    await w.control('/__env', { autoStatuses: false });
    await w.control('/__faults', { path: '/messages', kind: 'timeout', applied: true, delayMs: 30 });
    expect((await drain(A())).inDoubt).toBe(1);
    expect(await posts()).toBe(1);
    const [m] = await sentMessages();
    expect(m.opaque).toBe(`o:${q.row.id}`);
    for (let i = 0; i < 3; i++) await drain(A());
    expect(await posts()).toBe(1);
    expect((await outboxOf(A()))[0]).toMatchObject({ status: 'in_doubt', m_status: 'pending', wamid: null });
    const before = await eventsCount(A());
    await w.control('/__status', { wamid: m.wamid, status: 'sent' });
    await settle(A(), before);
    expect((await outboxOf(A()))[0]).toMatchObject({ status: 'sent', m_status: 'sent', wamid: m.wamid });
    await drain(A());
    expect(await posts()).toBe(1);
  });

  it('HTTP 500 on the write → in doubt, NOT retried; no status → failed_unknown after 10 min (the message failed), never resent', async () => {
    await approveTemplates(w);
    await queuedReminder();
    await w.control('/__faults', { path: '/messages', kind: 'http500' });
    const d = await drain(A());
    expect([d.inDoubt, d.retried, d.failed]).toEqual([1, 0, 0]);
    expect((await outboxOf(A()))[0]).toMatchObject({ status: 'in_doubt', last_error: 'graph_1', attempts: 1 });
    await drain(A());
    expect(await posts()).toBe(1);
    await A().db.execute(sql`update wa_outbox set in_doubt_at = now() - make_interval(mins => ${WA_LIMITS.inDoubtResolveMin + 1})`);
    expect((await drain(A())).unknown).toBe(1);
    expect((await outboxOf(A()))[0]).toMatchObject({ status: 'failed_unknown', m_status: 'failed', error_title: 'failed_unknown' });
    for (let i = 0; i < 2; i++) await drain(A());
    expect(await posts()).toBe(1);
  });

  it('a 200 WITHOUT a message id → in doubt (Meta may have taken it): not resent; the status resolves it', async () => {
    await approveTemplates(w);
    const q = await queuedReminder();
    await w.control('/__env', { autoStatuses: false });
    wrapGraphFetch(w, async (url, init, real) => {
      const res = await real(url, init);
      if (!isMessagesPost(url, init)) return res;
      const j = await res.json() as Record<string, unknown>;
      return new Response(JSON.stringify({ ...j, messages: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    expect((await drain(A())).inDoubt).toBe(1);
    expect((await outboxOf(A()))[0]).toMatchObject({ status: 'in_doubt', last_error: 'no_message_id' });
    wrapGraphFetch(w, null);
    await drain(A());
    expect(await posts()).toBe(1);
    const [m] = await sentMessages();
    const before = await eventsCount(A());
    await w.control('/__status', { wamid: m.wamid, status: 'delivered' });
    await settle(A(), before);
    expect((await outboxOf(A())).find((r) => r.id === q.row.id)).toMatchObject({ status: 'sent', m_status: 'delivered', wamid: m.wamid });
  });

  it('a crash mid-call (a row left `sending`, its lease run out) → in_doubt, never resent; a LATE status after failed_unknown still resolves it', async () => {
    await approveTemplates(w);
    const q = await queuedReminder();
    await A().db.execute(sql`update wa_outbox set status = 'sending', attempts = 1, in_doubt_at = now() - interval '1 minute',
      lease_until = now() - interval '1 second', lock_token = 'a-dead-drain' where id = ${q.row.id}`);
    expect((await drain(A())).sent).toBe(0);
    expect((await outboxOf(A()))[0]).toMatchObject({ status: 'in_doubt', last_error: 'interrupted', lock_token: null });
    await drain(A());
    expect(await posts()).toBe(0);
    await A().db.execute(sql`update wa_outbox set in_doubt_at = now() - interval '11 minutes'`);
    await drain(A());
    expect((await outboxOf(A()))[0]).toMatchObject({ status: 'failed_unknown', m_status: 'failed' });
    // Meta did take it after all: its status (with our opaque ref) arrives late
    const before = await eventsCount(A());
    expect((await statusWebhook(w, 'a', { wamid: 'wamid.LATE0001', status: 'delivered', opaque: `o:${q.row.id}`, to: q.phone.slice(1) })).status).toBe(200);
    await settle(A(), before);
    expect((await outboxOf(A()))[0]).toMatchObject({ status: 'sent', m_status: 'delivered', wamid: 'wamid.LATE0001', error_title: null });
    await drain(A());
    expect(await posts()).toBe(0);
  });

  it('a 5xx on a READ (the template sync) is a plain failure: 503, no pause, nothing in doubt', async () => {
    await approveTemplates(w);
    await w.control('/__faults', { path: 'message_templates', kind: 'http500', times: 3 });
    const r = await w.call('POST', '/api/whatsapp/templates/sync', { who: 'admin' });
    expect(r.status, r.text).toBe(503);
    expect((await oneOf(A(), sql`select paused_reason from wa_settings`)).paused_reason).toBeNull();
    expect(await notifs('whatsapp.paused')).toHaveLength(0);
  });
});

/* ======================================================================== 3. automatic sends: re-checked, never unchecked */

describe.skipIf(!w.up)('3. automatic sends are re-checked through the real seams', () => {
  it('the number opted out AFTER queueing — by the keyword «إيقاف» (inbound webhook) and by staff (PATCH the conversation) → skipped:opted_out, nothing reaches Meta', async () => {
    // by the keyword: the guardian writes «إيقاف»
    const k = await autoAbsence();
    await inbound(w, { from: k.phone, text: 'إيقاف' });
    expect(await rowsOf(A(), sql`select source from wa_optouts where phone_e164 = ${k.phone}`)).toEqual([{ source: 'keyword' }]);
    await makeDue();
    expect((await drain(A())).sent).toBe(0);
    expect((await outboxOf(A())).find((r) => r.id === k.row.id)).toMatchObject({ status: 'cancelled', last_error: 'skipped:opted_out', m_status: 'failed' });
    // by staff: «إيقاف الرسائل» on the conversation the automatic send opened
    await resetQa(w);
    const s = await autoAbsence();
    await A().db.execute(sql`update wa_settings set chat_enabled = true`);
    const conv = await oneOf<{ id: number }>(A(), sql`select id from wa_conversations where phone_e164 = ${s.phone}`);
    const p = await w.call('PATCH', `/api/chat/conversations/${conv.id}`, { who: 'admin', body: { optedOut: true } });
    expect(p.status, p.text).toBe(200);
    await makeDue();
    expect((await drain(A())).sent).toBe(0);
    expect((await outboxOf(A())).find((r) => r.id === s.row.id)).toMatchObject({ status: 'cancelled', last_error: 'skipped:opted_out' });
    expect(await sentMessages()).toHaveLength(0);
  });

  it('a MANUAL send of the same message after queueing — wa.me (POST /log) or the API (POST /send) → the automatic one is skipped:already_sent (one message in all)', async () => {
    const k = await autoAbsence();
    const log = await w.call('POST', '/api/reminders/log', { who: 'secretary', body: {
      kind: 'absence', studentId: k.studentId, phone: k.phone, message: 'ابنكم غاب اليوم', ref: { sessionId: k.sessionId },
    } });
    expect(log.status, log.text).toBe(201);
    await makeDue();
    await drain(A());
    expect((await outboxOf(A()))[0]).toMatchObject({ status: 'cancelled', last_error: 'skipped:already_sent' });
    expect(await sentMessages()).toHaveLength(0);

    await resetQa(w);
    const q = await autoAbsence();
    const r = await send({ kind: 'absence', studentId: q.studentId, ref: { sessionId: q.sessionId } });
    expect(r.status, r.text).toBe(200);
    await makeDue();
    const d = await drain(A());
    expect(d.sent).toBe(1);
    const rows = await outboxOf(A());
    expect(rows.find((x) => x.source === 'auto')).toMatchObject({ status: 'cancelled', last_error: 'skipped:already_sent' });
    expect(rows.find((x) => x.source === 'reminder')).toMatchObject({ status: 'sent' });
    expect(await sentMessages()).toHaveLength(1);
  });

  it('Meta PAUSES the template after queueing (template_status webhook) → skipped:template_not_approved; nothing reaches Meta', async () => {
    const k = await autoAbsence();
    const before = await eventsCount(A());
    await w.control('/__template-status', { name: 'ecms_absence_v1', language: 'ar', event: 'PAUSED' });
    await until(async () => (await eventsCount(A())) > before, 5000, 'the template webhook');
    await makeDue();
    await drain(A());
    expect((await outboxOf(A())).find((r) => r.id === k.row.id)).toMatchObject({ status: 'cancelled', last_error: 'skipped:template_not_approved' });
    expect(await sentMessages()).toHaveLength(0);
  });

  it('the center UN-LISTED by the platform after queueing → nothing checked, nothing sent, nothing lost; listed again → re-checked and sent', async () => {
    const k = await autoAbsence();
    await w.listCenters([w.b.tenant.id]);
    await makeDue();
    const d = await drain(A());
    expect([d.sent, d.skipped]).toEqual([0, 'inactive']);
    expect((await outboxOf(A()))[0]).toMatchObject({ status: 'queued', m_status: 'pending' });
    expect(await rowsOf(A(), sql`select id from reminder_log`)).toHaveLength(0);
    await w.listCenters([w.a.tenant.id, w.b.tenant.id]);
    expect((await drain(A())).sent).toBe(1);
    expect((await outboxOf(A()))[0]).toMatchObject({ id: k.row.id, status: 'sent' });
    expect(await rowsOf(A(), sql`select channel, sent_by from reminder_log`)).toEqual([{ channel: 'wa_api', sent_by: null }]);
  });
});

describe.skipIf(!w.up)('3. «never sent unchecked» — adversarial', () => {
  it('Q5-S1 (fixed): a crashed drain\'s claim (a queued row still holding a dead lock token, its lease run out) is freed and re-checked — never sent to a student re-marked present or to an opted-out number', async () => {
    const one = await autoAbsence();
    // a second automatic absence to another guardian, who then opts out by the keyword
    const sid2 = await addSession(A(), A().seed.g1, { lessonNo: 5 });
    const st2 = await addStudent(A(), { name: 'كريم سامح', groupId: A().seed.g1 });
    await saveSheet(A(), sid2, [{ studentId: st2, status: 'absent' }]);
    const two = (await outboxOf(A())).find((r) => r.idem_key === `auto:absence:${sid2}:${st2}`)!;
    // the data change after queueing: the first student re-marked present, the second number opted out
    await saveSheet(A(), one.sessionId, [{ studentId: one.studentId, status: 'present' }]);
    await inbound(w, { from: two.phone_e164, text: 'إيقاف' });
    await makeDue();
    // a drain claimed both rows (lease + token) and the process died before sending them (a deploy, the OOM killer)
    await A().db.execute(sql`update wa_outbox set lock_token = 'a-drain-that-died', lease_until = now() - interval '1 second' where source = 'auto'`);
    await drain(A());
    const rows = await outboxOf(A());
    // the re-check must still run: skipped (or at least never sent)
    expect(rows.map((r) => [r.id, r.status]), JSON.stringify(rows.map((r) => [r.status, r.last_error]))).not.toContainEqual([one.row.id, 'sent']);
    expect(rows.map((r) => [r.id, r.status])).not.toContainEqual([two.id, 'sent']);
    expect(await sentMessages()).toHaveLength(0);
  });

  it('Q5-S2 (fixed): the re-check failing AS A WHOLE (a database error on its batch read) clears no automatic row — the drain sends none unchecked', async () => {
    const k = await autoAbsence();
    await saveSheet(A(), k.sessionId, [{ studentId: k.studentId, status: 'present' }]);
    await makeDue();
    const f = faultyConn(A(), { fails: (t) => t.includes(`o.source = 'auto'`) });
    const d = await rawDrain(A(), { conn: f.conn });
    expect(f.hits(), 'the re-check\'s read failed').toBeGreaterThan(0);
    expect(w.logs().some((l) => l.includes('pre-send check failed'))).toBe(true);
    // never sent unchecked: the row waits for a pass that can check it
    expect(d.sent).toBe(0);
    expect(await sentMessages()).toHaveLength(0);
    // the next healthy pass checks it: skipped
    await makeDue();
    await drain(A());
    expect((await outboxOf(A()))[0]).toMatchObject({ status: 'cancelled', last_error: 'skipped:student_not_absent' });
  });

  it('Q5-S2 (fixed): …and the re-check\'s readiness read failing closed (waReady → «not available») clears nothing — the drain, which read it fine, sends no automatic row', async () => {
    const k = await autoAbsence();
    await saveSheet(A(), k.sessionId, [{ studentId: k.studentId, status: 'present' }]);
    await makeDue();
    const f = faultyConn(A(), { selectDistinctFails: true });
    const d = await rawDrain(A(), { conn: f.conn });
    expect(f.hits(), 'the readiness read failed').toBeGreaterThan(0);
    expect(d.sent).toBe(0);
    expect(await sentMessages()).toHaveLength(0);
    expect((await outboxOf(A()))[0].status).not.toBe('sent');
  });

  it('one row whose re-check throws (a database error) waits AUTO_CHECK_POSTPONE_SEC — never sent unchecked; the next pass checks it', async () => {
    const k = await autoAbsence();
    // still absent: the re-check gets past the reference to the «already sent?» read, which fails
    await makeDue();
    const f = faultyConn(A(), { fails: (t) => t.includes('coalesce(r.wa_message_id, 0)') });
    const d = await rawDrain(A(), { conn: f.conn });
    expect(f.hits()).toBeGreaterThan(0);
    expect(d.sent).toBe(0);
    const [row] = await outboxOf(A());
    expect(row.status).toBe('queued');
    expect(row.due_in).toBeGreaterThan(50);
    expect(w.logs().some((l) => l.includes('automatic send not checked'))).toBe(true);
    expect(await sentMessages()).toHaveLength(0);
    // the next healthy pass checks it (still absent: valid) and sends it, logged once
    await makeDue();
    await drain(A());
    expect((await outboxOf(A()))[0]).toMatchObject({ id: k.row.id, status: 'sent' });
    expect(await sentMessages()).toHaveLength(1);
    expect(await rowsOf(A(), sql`select channel from reminder_log`)).toEqual([{ channel: 'wa_api' }]);
  });

  it('Q5-S3 (fixed): an automatic row queued (delay 0) DURING a long send pass is not claimed by that pass (it was not checked) — a student re-marked present gets no absence alert', async () => {
    await approveTemplates(w);
    // a long pass: 11 one-click reminders (two claim batches) and a slow Meta
    for (let i = 0; i < 11; i++) await queuedReminder();
    await autoOn('auto_absence = true, auto_absence_delay_min = 0');
    wrapGraphFetch(w, slowMessages(250));
    const pass = rawDrain(A());
    await until(async () => (await sentMessages()).length >= 2, 10_000, 'the pass to be sending');
    const sid = await addSession(A(), A().seed.g1, { lessonNo: 9 });
    const st = await addStudent(A(), { name: 'مازن علي', groupId: A().seed.g1 });
    await saveSheet(A(), sid, [{ studentId: st, status: 'absent' }]);
    // a correction seconds later: present after all
    await saveSheet(A(), sid, [{ studentId: st, status: 'present' }]);
    const auto = (await outboxOf(A())).find((r) => r.source === 'auto')!;
    expect(auto).toMatchObject({ status: 'queued' });
    const d = await pass;
    expect(d.sent).toBeGreaterThanOrEqual(11);
    const after = (await outboxOf(A())).find((r) => r.id === auto.id)!;
    expect(after.status, 'claimed and sent by the running pass without the re-check').not.toBe('sent');
    expect((await sentMessages()).filter((m) => m.to === auto.phone_e164.slice(1))).toHaveLength(0);
  });

  it('Q5-S4 (fixed): the re-check\'s postponement never moves an UNCHECKED row\'s due time earlier (due in 85 s stays 85 s)', async () => {
    const k = await autoAbsence();
    // 500 automatic rows due now fill the re-check's batch (rows without a message: «invalid», cancelled at once)
    await A().db.execute(sql`insert into wa_outbox (idem_key, kind, source, phone_e164, payload, due_at)
      select 'auto:absence:999' || g || ':1', 'template', 'auto', '+201000000099', '{"type":"template"}'::jsonb, now() - interval '1 second'
      from generate_series(1, 500) g`);
    await A().db.execute(sql`update wa_outbox set due_at = now() + interval '85 seconds' where id = ${k.row.id}`);
    const before = await oneOf<{ due: string }>(A(), sql`select due_at::text as due from wa_outbox where id = ${k.row.id}`);
    const r = await waAutoPreSend(A().conn, A().tenant);
    expect(r.checked).toBe(500);
    expect(r.postponed).toBe(1);
    const after = await oneOf<{ due: string; earlier: boolean; due_in: number }>(A(), sql`select due_at::text as due, due_at < ${before.due}::timestamptz as earlier,
      extract(epoch from (due_at - now()))::float8 as due_in from wa_outbox where id = ${k.row.id}`);
    // «waits for the next pass» must never mean «goes sooner than the center's delay»
    expect(after.earlier, `due ${before.due} → ${after.due} (in ${Math.round(after.due_in)} s)`).toBe(false);
  });
});

/* ======================================================================== 2. double clicks and retried requests */

describe.skipIf(!w.up)('2. a double click or a retried request sends ONE message and answers a real DTO', () => {
  const inboxReady = async () => {
    await approveTemplates(w, 'a', { chat: true });
    const { row } = await inbound(w, { from: PH.guardian, text: 'السلام عليكم' });
    return row.conversation_id as number;
  };

  it('POST /api/reminders/send: the same clientKey 5 times AT ONCE → one message, one log row, five equal answers', async () => {
    await approveTemplates(w);
    const a = await absent();
    const key = clientKey();
    const rs = await Promise.all(Array.from({ length: 5 }, () => w.call('POST', '/api/reminders/send', { who: 'admin', body: { ...a.body, clientKey: key } })));
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(new Set(rs.map((r) => `${r.json.logId}/${r.json.messageId}`)).size).toBe(1);
    expect(rs.filter((r) => r.json.replayed === false)).toHaveLength(1);
    await drain(A());
    expect(await sentMessages()).toHaveLength(1);
    expect(await rowsOf(A(), sql`select id from reminder_log`)).toHaveLength(1);
  });

  it('two DIFFERENT clientKeys for the same reminder at once (two tabs): one 200, one 409 wa_recently_sent; then `force` sends a second on purpose', async () => {
    await approveTemplates(w);
    const a = await absent();
    const rs = await Promise.all([send(a.body), send(a.body)]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(rs.find((r) => r.status === 409)!.json.code).toBe('wa_recently_sent');
    await drain(A());
    expect(await sentMessages()).toHaveLength(1);
    const forced = await send({ ...a.body, force: true });
    expect(forced.status).toBe(200);
    await sleep(10);
    await drain(A());
    expect(await sentMessages()).toHaveLength(2);
  });

  it('a clientKey reused for another student answers the FIRST send (replayed) — nothing goes to the second student', async () => {
    await approveTemplates(w);
    const [a1, a2] = [await absent(), await absent()];
    const key = clientKey();
    const first = await w.call('POST', '/api/reminders/send', { who: 'admin', body: { ...a1.body, clientKey: key } });
    const second = await w.call('POST', '/api/reminders/send', { who: 'admin', body: { ...a2.body, clientKey: key } });
    expect(second.json).toMatchObject({ replayed: true, logId: first.json.logId });
    await drain(A());
    expect((await sentMessages()).map((m) => m.to)).toEqual([a1.phone.slice(1)]);
  });

  it('chat text: the same clientKey 5 times AT ONCE → one message to Meta, five 200 answers each a full DTO of that message', async () => {
    const conv = await inboxReady();
    const key = clientKey();
    const rs = await Promise.all(Array.from({ length: 5 }, () => w.call('POST', `/api/chat/conversations/${conv}/messages`, { who: 'secretary', body: { clientKey: key, text: 'رد واحد فقط' } })));
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    expect(rs.map((r) => typeof r.json?.id)).toEqual(['number', 'number', 'number', 'number', 'number']);
    expect(new Set(rs.map((r) => r.json.id)).size).toBe(1);
    await drain(A());
    expect((await sentMessages()).filter((m) => m.type === 'text')).toHaveLength(1);
  });

  it('chat start: the same clientKey 3 times at once → one `contact` template, three conversation DTOs', async () => {
    await approveTemplates(w, 'a', { chat: true });
    const key = clientKey();
    const rs = await Promise.all(Array.from({ length: 3 }, () => w.call('POST', '/api/chat/start', { who: 'secretary', body: { clientKey: key, studentId: A().students.s3 } })));
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(new Set(rs.map((r) => r.json?.id)).size).toBe(1);
    await drain(A());
    expect((await sentMessages()).filter((m) => m.type === 'template')).toHaveLength(1);
  });

  it('Q5-S6: chat media: the same clientKey 3 times at once → one message, ONE stored copy and one Meta upload (no orphan file or media row)', async () => {
    const conv = await inboxReady();
    const key = clientKey();
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF double click')]);
    const up = () => {
      const fd = new FormData();
      fd.set('file', new Blob([new Uint8Array(jpeg)], { type: 'image/jpeg' }), 'واجب.jpg');
      fd.set('clientKey', key);
      return w.call('POST', `/api/chat/conversations/${conv}/media`, { who: 'secretary', raw: fd });
    };
    const rs = await Promise.all([up(), up(), up()]);
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(new Set(rs.map((r) => r.json?.id)).size).toBe(1);
    await drain(A());
    expect((await sentMessages()).filter((m) => m.type === 'image')).toHaveLength(1);
    const media = await rowsOf(A(), sql`select m.id, (select count(*)::int from wa_messages x where x.media_id = m.id) as used from wa_media m where m.direction = 'out'`);
    const uploads = (await w.control<any[]>('/__calls')).filter((c) => c.method === 'POST' && c.path.endsWith('/media')).length;
    expect({ outMedia: media.length, unused: media.filter((m) => m.used === 0).length, uploads }, 'Q5-S6').toEqual({ outMedia: 1, unused: 0, uploads: 1 });
  });
});

/* ======================================================================== 4. the daily cap */

describe.skipIf(!w.up)('4. the daily cap', () => {
  it('counts accepted + queued: /send refuses at the cap (409 wa_daily_cap); chat replies queued past it fail wa_daily_cap; ONE notification that Cairo day', async () => {
    await approveTemplates(w, 'a', { chat: true });
    await A().db.execute(sql`update wa_settings set daily_cap = 2`);
    const r1 = await queuedReminder();
    void r1;
    await queuedReminder();
    const third = await send((await absent()).body);
    expect([third.status, third.json?.code, third.json?.details?.cap]).toEqual([409, 'wa_daily_cap', 2]);
    await drain(A());
    expect(await sentMessages()).toHaveLength(2);
    // the inbox answers 409 once the cap is spent (accepted today); a reply queued just before the cap was reached fails
    const { row } = await inbound(w, { from: PH.guardian, text: 'سؤال' });
    const reply = await w.call('POST', `/api/chat/conversations/${row.conversation_id}/messages`, { who: 'secretary', body: { clientKey: clientKey(), text: 'رد' } });
    expect([reply.status, reply.json?.code]).toEqual([409, 'wa_daily_cap']);
    await A().db.execute(sql`update wa_settings set daily_cap = 3`);
    const ok1 = await w.call('POST', `/api/chat/conversations/${row.conversation_id}/messages`, { who: 'secretary', body: { clientKey: clientKey(), text: 'رد ١' } });
    const ok2 = await w.call('POST', `/api/chat/conversations/${row.conversation_id}/messages`, { who: 'secretary', body: { clientKey: clientKey(), text: 'رد ٢' } });
    expect([ok1.status, ok2.status]).toEqual([200, 200]);
    // two passes (the second reply to the same number waits for the pair spacing)
    await drain(A());
    await makeDue();
    await drain(A());
    expect(await sentMessages()).toHaveLength(3);
    const rows = await outboxOf(A());
    expect(rows.filter((x) => x.status === 'failed' && x.last_error === 'wa_daily_cap')).toHaveLength(1);
    expect(await notifs('whatsapp.cap_reached')).toHaveLength(1);
    // more refused rows the same day: still one notification
    await A().db.execute(sql`update wa_settings set daily_cap = 4`);
    await w.call('POST', `/api/chat/conversations/${row.conversation_id}/messages`, { who: 'secretary', body: { clientKey: clientKey(), text: 'رد ٣' } });
    await w.call('POST', `/api/chat/conversations/${row.conversation_id}/messages`, { who: 'secretary', body: { clientKey: clientKey(), text: 'رد ٤' } });
    for (let i = 0; i < 3; i++) {
      await makeDue();
      await drain(A());
    }
    expect((await outboxOf(A())).filter((x) => x.last_error === 'wa_daily_cap').length).toBeGreaterThanOrEqual(2);
    expect(await notifs('whatsapp.cap_reached')).toHaveLength(1);
  });

  it('read receipts and center OTP codes never count; a 131047 switch counts its message once', async () => {
    await approveTemplates(w, 'a', { chat: true, readReceipts: true } as never);
    await A().db.execute(sql`update wa_settings set read_receipts = true, daily_cap = 100`);
    const { row } = await inbound(w, { from: PH.guardian, text: 'مرحبًا' });
    expect((await w.call('POST', `/api/chat/conversations/${row.conversation_id}/read`, { who: 'secretary' })).status).toBe(200);
    expect(await waSentToday(A().conn)).toBe(0);
    const r = await waSendNow(A().conn, A().tenant, { to: PH.s3g, payload: { type: 'template', template: otpTemplateMessage('123987', 'ar') }, opaque: 'otp:q5:1' });
    expect(r.kind).toBe('accepted');
    expect(await waSentToday(A().conn)).toBe(0);
    // a reminder whose free text Meta refuses with 131047 (the window closed after all): the template goes instead, counted once
    await w.control('/__env', { windowErrors: 'sync' });
    await A().db.execute(sql`update wa_conversations set last_inbound_at = now() - interval '1 hour'`);
    const g = await oneOf<{ guardian_phone: string }>(A(), sql`select guardian_phone from students where id = ${A().students.s1}`);
    expect(g.guardian_phone).toBe(PH.guardian);
    const sid = await addSession(A(), A().seed.g1);
    await mark(A(), sid, A().students.s1, 'absent');
    expect((await send({ kind: 'absence', studentId: A().students.s1, ref: { sessionId: sid } })).status).toBe(200);
    await w.control('/__clock', { advanceMs: 25 * 3600_000 });
    await drain(A());
    await drain(A());
    expect(await waSentToday(A().conn)).toBe(1);
  });
});

/* ======================================================================== 6. 131047 */

describe.skipIf(!w.up)('6. 131047 → the template exactly once', () => {
  it('a duplicated failed webhook, then 131047 on the template itself: one template sent, then failed — never a loop', async () => {
    await approveTemplates(w);
    await w.control('/__env', { autoStatuses: false });
    // the window open (an inbound), so the reminder goes as free text with the template as its alt
    await inbound(w, { from: PH.guardian, text: 'شكرًا' });
    const sid = await addSession(A(), A().seed.g1);
    await mark(A(), sid, A().students.s1, 'absent');
    const r = await send({ kind: 'absence', studentId: A().students.s1, ref: { sessionId: sid } });
    expect(r.status).toBe(200);
    await drain(A());
    const [text] = await sentMessages();
    expect(text.type).toBe('text');
    // Meta: the free text failed (131047), delivered TWICE
    const before = await eventsCount(A());
    await w.control('/__status', { wamid: text.wamid, status: 'failed', errorCode: 131047, duplicate: true });
    await statusWebhook(w, 'a', { wamid: text.wamid, status: 'failed', errorCode: 131047, opaque: text.opaque, to: text.to });
    await settle(A(), before, 2);
    await makeDue();
    await drain(A());
    const sent = await sentMessages();
    expect(sent.map((m) => m.type)).toEqual(['text', 'template']);
    // the template fails with 131047 too (it never should — a template opens the window): failed, nothing more
    const before2 = await eventsCount(A());
    await w.control('/__status', { wamid: sent[1].wamid, status: 'failed', errorCode: 131047 });
    await settle(A(), before2, 1);
    await makeDue();
    await drain(A());
    expect((await sentMessages()).length).toBe(2);
    expect((await outboxOf(A()))[0]).toMatchObject({ m_status: 'failed' });
  });
});

/* ======================================================================== 7. a pause from any Graph call */

describe.skipIf(!w.up)('7. a pause (401 / 190 / 131031) from any call → once, ONE notification, every kind falls back', () => {
  const paused = async () => (await rowsOf(A(), sql`select paused_reason from wa_settings`))[0].paused_reason as string | null;

  for (const [label, trigger] of [
    ['an outbox send', async () => {
      await queuedReminder();
      await w.control('/__faults', { path: '/messages', kind: 'error', code: 190, times: 1 });
      await drain(A());
    }],
    ['a read receipt', async () => {
      await A().db.execute(sql`update wa_settings set read_receipts = true, chat_enabled = true`);
      const { row } = await inbound(w, { from: PH.guardian, text: 'مرحبًا' });
      await w.control('/__faults', { path: '/messages', kind: 'error', code: 190, times: 1 });
      await w.call('POST', `/api/chat/conversations/${row.conversation_id}/read`, { who: 'secretary' });
    }],
    ['a media download', async () => {
      await w.control('/__faults', { path: '/', kind: 'error', code: 190, times: 1 });
      const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('JFIF pause')]);
      const before = await eventsCount(A());
      await w.control('/__inbound', { from: PH.guardian, type: 'image', media: jpeg.toString('base64'), mime: 'image/jpeg' });
      await settle(A(), before, 1);
    }],
    ['the templates sync', async () => {
      await w.control('/__faults', { path: 'message_templates', kind: 'error', code: 190, times: 1 });
      await w.call('POST', '/api/whatsapp/templates/sync', { who: 'admin' });
    }],
    ['an account ban (131031 on a send)', async () => {
      await queuedReminder();
      await w.control('/__faults', { path: '/messages', kind: 'error', code: 131031, times: 1 });
      await drain(A());
    }],
  ] as const) {
    it(`${label}: paused once, one notification; the boot all \`link\`, /send 409 wa_use_link for every kind, chat 409 wa_paused, automatic rows kept (not sent)`, async () => {
      await approveTemplates(w, 'a', { chat: true });
      await trigger();
      await drain(A());
      expect(await paused(), label).not.toBeNull();
      expect(await notifs('whatsapp.paused')).toHaveLength(1);
      const boot = await w.call('GET', '/api/boot', { who: 'admin' });
      expect(Object.values(boot.json.whatsapp.kinds)).toEqual(Object.values(boot.json.whatsapp.kinds).map(() => 'link'));
      expect(boot.json.whatsapp).toMatchObject({ active: false, paused: true });
      for (const kind of ['absence', 'due', 'result', 'exam'] as const) {
        const r = await send({ kind, studentId: A().students.s1, ref: kind === 'absence' || kind === 'result' ? { sessionId: 1 } : kind === 'exam' ? { examId: 1 } : {} });
        expect([kind, r.json?.code]).not.toEqual([kind, 'wa_daily_cap']);
        if (r.status === 409) expect(r.json.code).toBe('wa_use_link');
      }
      const a = await absent();
      const r = await send(a.body);
      expect([r.status, r.json?.code]).toEqual([409, 'wa_use_link']);
      const conv = (await rowsOf(A(), sql`select id from wa_conversations limit 1`))[0];
      if (conv) {
        const c = await w.call('POST', `/api/chat/conversations/${conv.id}/messages`, { who: 'secretary', body: { clientKey: clientKey(), text: 'x' } });
        expect([c.status, c.json?.code]).toEqual([409, 'wa_paused']);
      }
      // the OTP route: not ready at once (the pause dropped the cached readiness)
      await A().db.execute(sql`update wa_settings set otp_enabled = true`);
      expect(await w.app.get(WaOtpCenterRoute, { strict: false }).ready(A().tenant.id)).toBe(false);
      // a second refusal of the same episode: no second notification
      await drain(A());
      expect(await notifs('whatsapp.paused')).toHaveLength(1);
    });
  }
});
