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
