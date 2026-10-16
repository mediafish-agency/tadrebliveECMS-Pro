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
  it('Q5-S1: a crashed drain\'s claim (a queued row still holding a dead lock token, its lease run out) is sent WITHOUT the re-check — to a student re-marked present and to an opted-out number', async () => {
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

  it('Q5-S2: the re-check failing AS A WHOLE (a database error on its batch read) lets the drain send the due automatic rows unchecked', async () => {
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

  it('Q5-S2: …and the re-check\'s readiness read failing closed (waReady → «not available») returns «nothing goes out now» while the drain, which read it fine, sends the rows unchecked', async () => {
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

  it('Q5-S3: an automatic row queued (delay 0) DURING a long send pass is claimed by that pass without any re-check — a student re-marked present gets the absence alert', async () => {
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

  it('Q5-S4: the re-check\'s postponement moves an UNCHECKED row\'s due time EARLIER (due in 85 s → in 60 s)', async () => {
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
