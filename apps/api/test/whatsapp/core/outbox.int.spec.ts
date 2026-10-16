/**
 * M1's outbox worker against the fake Meta (wa-world.ts): a send accepted (wamid, `o:<id>`, the status webhooks, the
 * `wa_status` event with its reminder log id), a definite failure retried with backoff (≤ 3) and a permanent one failed
 * at once, a LOST ANSWER → in_doubt → resolved by the status webhook with NO second call, in doubt too long →
 * failed_unknown (a late status still wins), 401 / 190 → paused + ONE notification → the probe un-pauses, 131031 →
 * account_locked, the daily cap (one notification a day), the pair spacing, 131047 → the template variant once (sync
 * and by webhook), enqueue idempotency, ≤ 10 a second, an inactive center sends nothing, waReady's modes, waSendNow, and
 * the after-commit wake-up.
 */
import { connect, openWaWorld, resetWa, rowsOf, until, type WaWorld } from './wa-world.js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WA_TEMPLATE_SET, templateMessage, templateParams, type WaUtilityTemplateDef } from '@ecms/shared';
import type { TenantConn } from '../../../src/db/types.js';
import { notificationHub } from '../../../src/modules/notifications/hub.js';
import { drainWaCenter, registerWaPreSend } from '../../../src/whatsapp/core/wa-drain.js';
import { pairWaitSec, resetPairSpacingForTests, waOutbox, type WaQueueMessageInput } from '../../../src/whatsapp/core/wa-outbox.js';
import { waReady, waSendNow } from '../../../src/whatsapp/core/wa-send-direct.js';
import { resetWaWakeForTests, setWaWakeEnabled } from '../../../src/whatsapp/core/wa-wake.js';
import { FAKE_META_ACCOUNT as A } from '../../fakes/fake-meta-graph.js';

const w: WaWorld = await openWaWorld();

beforeEach(async () => {
  if (w.up) await resetWa(w);
  resetPairSpacingForTests();
});
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const absence = WA_TEMPLATE_SET.absence as WaUtilityTemplateDef;
const params = templateParams('absence', { student: 'يوسف', group: 'رياضيات', day: 'السبت', date: '03/10/2026', time: '4:00 م', center: 'مركز النور' });
const tplPayload = () => ({ type: 'template' as const, template: templateMessage(absence, params) });

const queue = (o: Partial<WaQueueMessageInput> & { key: string; phone?: string }) => w.a.db.transaction(async (tx) => waOutbox.queueMessage(tx as unknown as TenantConn, {
  phoneE164: o.phone ?? '+201012345678', purpose: o.purpose ?? 'reminder', idemKey: o.key, kind: o.kind ?? 'template', body: o.body ?? 'نص الرسالة',
  templateKind: 'absence', templateName: absence.name, templateLanguage: 'ar', payload: o.payload ?? tplPayload(), altPayload: o.altPayload, alt: o.alt,
  studentId: w.a.studentId,
}));
const drain = (o: Parameters<typeof drainWaCenter>[2] = {}) => drainWaCenter(w.a.conn, w.a.tenant, { minGapMs: 0, ...o });
const outbox = () => rowsOf(w.a, sql`select id, status, attempts, last_error, in_doubt_at, sent_at, due_at, payload, alt_payload from wa_outbox order by id`);
const messages = () => rowsOf(w.a, sql`select id, wamid, status, kind, body, error_code, error_title, template_kind from wa_messages where direction = 'out' order by id`);
const metaMessages = () => w.control<any[]>('/__messages');
const sendCalls = async () => (await w.control<any[]>('/__calls')).filter((c) => c.path.endsWith('/messages') && c.method === 'POST');
const eventsCount = async () => Number((await rowsOf(w.a, sql`select count(*)::int as n from wa_webhook_events`))[0].n);

/** Connect A and get the set approved (submit → the fake approves by signed webhooks → processed). */
async function readyWithTemplates(): Promise<void> {
  await connect(w);
  const r = await w.call('POST', '/api/whatsapp/templates/submit', { who: 'admin' });
  expect(r.status).toBe(200);
  await until(async () => (await eventsCount()) >= 10, 8000, 'the approvals');
  await drain();
  const st = await rowsOf(w.a, sql`select distinct status from wa_templates`);
  expect(st).toEqual([{ status: 'approved' }]);
}

describe.skipIf(!w.up)('the outbox: sending', () => {
  it('accepted: the wamid, the opaque ref o:<id>, `sent`; the status webhooks move it up; wa_status carries the log id', async () => {
    await readyWithTemplates();
    const q = await queue({ key: 'rem:1' });
    await w.a.db.execute(sql`insert into reminder_log (kind, student_id, phone, message, channel, wa_message_id) values ('absence', ${w.a.studentId}, '+201012345678', 'x', 'wa_api', ${q.messageId})`);
    const spy = vi.spyOn(notificationHub(), 'broadcast');
    const d = await drain();
    expect(d).toMatchObject({ sent: 1, failed: 0, inDoubt: 0 });
    const [ob] = await outbox();
    expect(ob).toMatchObject({ status: 'sent', attempts: 1, in_doubt_at: null });
    const [m] = await messages();
    expect(m).toMatchObject({ status: 'accepted', wamid: expect.stringMatching(/^wamid\./) });
    const [sent] = await metaMessages();
    expect(sent).toMatchObject({ wamid: m.wamid, opaque: `o:${q.outboxId}`, to: '201012345678', type: 'template' });
    expect(sent.body).toMatchObject({ messaging_product: 'whatsapp', recipient_type: 'individual' });
    const [log] = await rowsOf(w.a, sql`select id from reminder_log`);
    expect(spy).toHaveBeenCalledWith(w.a.tenant.id, 'wa_status', { messageId: q.messageId, logId: log.id, status: 'accepted' }, expect.any(Function));
    // who gets it (Q5-I1 / R5 Q6): the inbox's readers (never teacher-limited) and the sender — queued by no one here
    const to = spy.mock.calls.find((c) => c[1] === 'wa_status')![3]!;
    const see = (o: { chat?: boolean; waStatus?: boolean; teacherId?: number | null }) => ({ money: false, attendance: false, teacherId: null, ...o });
    expect([to(see({ chat: true }), 9), to(see({ chat: true, waStatus: true, teacherId: 4 }), 9), to(see({ waStatus: true }), 9)]).toEqual([true, false, false]);
    await until(async () => (await eventsCount()) >= 12, 5000, 'sent + delivered');
    await drain();
    expect((await messages())[0].status).toBe('delivered');
    expect(spy).toHaveBeenCalledWith(w.a.tenant.id, 'wa_status', { messageId: q.messageId, logId: log.id, status: 'delivered' }, expect.any(Function));
    spy.mockRestore();
    // the conversation exists for the number, the message is the reminder's
    expect(await rowsOf(w.a, sql`select phone_e164, last_preview from wa_conversations`)).toEqual([{ phone_e164: '+201012345678', last_preview: 'نص الرسالة' }]);
  });

  it('enqueue is idempotent by idemKey (the first call\'s rows, nothing touched)', async () => {
    await connect(w);
    const a = await queue({ key: 'chat:k1' });
    const b = await queue({ key: 'chat:k1', body: 'غيرها' });
    expect(b).toMatchObject({ created: false, outboxId: a.outboxId, messageId: a.messageId, conversationId: a.conversationId });
    expect(await outbox()).toHaveLength(1);
    expect((await messages()).map((m) => m.body)).toEqual(['نص الرسالة']);
    // enqueue for an existing message row
    const e = await w.a.db.transaction((tx) => waOutbox.enqueue(tx as unknown as TenantConn, { purpose: 'chat', idemKey: 'chat:k1', messageId: a.messageId, payload: tplPayload() }));
    expect(e.created).toBe(false);
  });

  it('a definite, temporary failure is retried with backoff (≤ 3 tries); a permanent one fails at once', async () => {
    await readyWithTemplates();
    await w.control('/__faults', { path: '/messages', kind: 'error', code: 131016, times: 3 });
    await queue({ key: 'rem:r' });
    expect((await drain()).retried).toBe(1);
    let [ob] = await outbox();
    expect(ob).toMatchObject({ status: 'queued', attempts: 1, last_error: 'graph_131016', in_doubt_at: null });
    expect(new Date(ob.due_at).getTime()).toBeGreaterThan(Date.now() + 20_000);
    expect((await messages())[0].status).toBe('pending');
    await w.a.db.execute(sql`update wa_outbox set due_at = now()`);
    expect((await drain()).retried).toBe(1);
    await w.a.db.execute(sql`update wa_outbox set due_at = now()`);
    expect((await drain()).failed).toBe(1);
    [ob] = await outbox();
    expect(ob).toMatchObject({ status: 'failed', attempts: 3 });
    expect((await messages())[0]).toMatchObject({ status: 'failed', error_code: 131016 });
    expect(await metaMessages()).toHaveLength(0);
    // permanent: an unknown template (132001) fails at the first try
    await w.control('/__faults', { path: '/messages', kind: 'error', code: 132001 });
    await queue({ key: 'rem:p', phone: '+201011111111' });
    expect((await drain()).failed).toBe(1);
    expect((await outbox())[1]).toMatchObject({ status: 'failed', attempts: 1, last_error: 'graph_132001' });
  });

  it('a LOST ANSWER after the message left → in_doubt, then the status webhook (o:<id>) resolves it — never a second call', async () => {
    await readyWithTemplates();
    await w.control('/__faults', { path: '/messages', kind: 'drop_response', applied: true });
    const q = await queue({ key: 'rem:doubt' });
    const before = await eventsCount();
    const d = await drain();
    expect(d).toMatchObject({ inDoubt: 1, sent: 0 });
    expect((await outbox())[0]).toMatchObject({ status: 'in_doubt', attempts: 1 });
    expect((await messages())[0]).toMatchObject({ status: 'pending', wamid: null });
    const [atMeta] = await metaMessages();
    expect(atMeta.opaque).toBe(`o:${q.outboxId}`);
    // Meta's sent / delivered statuses carry o:<id>
    await until(async () => (await eventsCount()) >= before + 2, 5000, 'the statuses');
    const d2 = await drain();
    expect(d2.sent + d2.inDoubt + d2.failed).toBe(0);
    expect((await outbox())[0]).toMatchObject({ status: 'sent', in_doubt_at: null });
    expect((await messages())[0]).toMatchObject({ status: 'delivered', wamid: atMeta.wamid });
    expect(await sendCalls()).toHaveLength(1);
    expect(await metaMessages()).toHaveLength(1);
  });

  it('in doubt for too long → failed_unknown (the message failed, no resend); a late status still resolves it', async () => {
    await readyWithTemplates();
    await w.control('/__env', { autoStatuses: false });
    await w.control('/__faults', { path: '/messages', kind: 'drop_response', applied: true });
    await queue({ key: 'rem:unknown' });
    expect((await drain()).inDoubt).toBe(1);
    await w.a.db.execute(sql`update wa_outbox set in_doubt_at = now() - interval '11 minutes'`);
    expect((await drain()).unknown).toBe(1);
    expect((await outbox())[0]).toMatchObject({ status: 'failed_unknown' });
    expect((await messages())[0]).toMatchObject({ status: 'failed', error_title: 'failed_unknown' });
    expect(await sendCalls()).toHaveLength(1);
    const [atMeta] = await metaMessages();
    const before = await eventsCount();
    await w.control('/__status', { wamid: atMeta.wamid, status: 'sent' });
    await until(async () => (await eventsCount()) === before + 1, 5000, 'the late status');
    await drain();
    expect((await outbox())[0]).toMatchObject({ status: 'sent' });
    expect((await messages())[0]).toMatchObject({ status: 'sent', wamid: atMeta.wamid, error_title: null });
    expect(await sendCalls()).toHaveLength(1);
  });
});

describe.skipIf(!w.up)('the outbox: pause, cap, spacing, the window', () => {
  it('401 / OAuth 190 → paused token_invalid + ONE notification (owner and whatsapp:manage, never a teacher); the probe un-pauses', async () => {
    await readyWithTemplates();
    await w.control('/__faults', { path: '/messages', kind: 'error', code: 190 });
    await queue({ key: 'rem:401' });
    const d = await drain();
    expect(d).toMatchObject({ paused: true, sent: 0 });
    expect((await outbox())[0]).toMatchObject({ status: 'queued', attempts: 0, last_error: 'graph_190' });
    const [s] = await rowsOf(w.a, sql`select paused_reason from wa_settings`);
    expect(s.paused_reason).toBe('token_invalid');
    const notes = await rowsOf(w.a, sql`select n.kind, n.params, n.link, array_agg(r.user_id order by r.user_id) as users from notifications n
      join notification_receipts r on r.notification_id = n.id group by n.id`);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: 'whatsapp.paused', params: { reason: 'token_invalid' }, link: '/settings/center/whatsapp-business' });
    expect(notes[0].users.map(Number).sort()).toEqual([w.a.users.owner, w.a.users.admin].sort());
    // the boot: paused, every kind a link; the settings say why
    expect(await w.call('GET', '/api/whatsapp/settings')).toMatchObject({ json: { pausedReason: 'token_invalid', active: false } });
    // a second pass: no call, no second notification
    const calls = (await sendCalls()).length;
    expect((await drain()).skipped).toBe('paused');
    expect(await sendCalls()).toHaveLength(calls);
    expect(await rowsOf(w.a, sql`select id from notifications`)).toHaveLength(1);
    // the probe (the saved credentials pass the test) un-pauses and the row goes
    const p = await drain({ probe: true });
    expect(p).toMatchObject({ paused: false, sent: 1 });
    expect((await rowsOf(w.a, sql`select paused_reason from wa_settings`))[0].paused_reason).toBeNull();
  });

  it('131031 → account_locked', async () => {
    await readyWithTemplates();
    await w.control('/__accounts', { phoneNumberId: A.phoneNumberId, locked: true });
    await queue({ key: 'rem:locked' });
    expect((await drain()).paused).toBe(true);
    expect((await rowsOf(w.a, sql`select paused_reason from wa_settings`))[0].paused_reason).toBe('account_locked');
  });

  it('the daily cap (Cairo day): past it the row fails wa_daily_cap and ONE notification is sent that day', async () => {
    await readyWithTemplates();
    await w.a.db.execute(sql`update wa_settings set daily_cap = 1`);
    await queue({ key: 'rem:c1', phone: '+201011111111' });
    await queue({ key: 'rem:c2', phone: '+201022222222' });
    const d = await drain();
    expect(d).toMatchObject({ sent: 1, capped: 1 });
    expect((await outbox()).map((r) => [r.status, r.last_error])).toEqual([['sent', null], ['failed', 'wa_daily_cap']]);
    expect((await messages())[1]).toMatchObject({ status: 'failed', error_title: 'wa_daily_cap' });
    await queue({ key: 'rem:c3', phone: '+201033333333' });
    expect((await drain()).capped).toBe(1);
    const notes = await rowsOf(w.a, sql`select kind, params from notifications`);
    expect(notes).toEqual([{ kind: 'whatsapp.cap_reached', params: { cap: 1 } }]);
    expect((await w.call('GET', '/api/whatsapp/settings')).json).toMatchObject({ dailyCap: 1, sentToday: 1 });
    const ready = await waReady(w.a.conn, w.a.tenant);
    expect(ready).toMatchObject({ active: true, capLeft: 0 });
    expect(ready.mode('absence')).toBe('link');
  });

  it('the pair spacing: a second message to the same number waits ≥ 6 s (Meta\'s 131056 never hit)', async () => {
    await readyWithTemplates();
    await queue({ key: 'rem:p1' });
    await queue({ key: 'rem:p2' });
    const d = await drain();
    expect(d).toMatchObject({ sent: 1, deferred: 1 });
    const rows = await outbox();
    expect(rows[1].status).toBe('queued');
    expect(new Date(rows[1].due_at).getTime()).toBeGreaterThan(Date.now() + 3_000);
    expect(await sendCalls()).toHaveLength(1);
  });

  it('≤ 10 messages a second per center: the sends are serial with a 100 ms gap', async () => {
    await readyWithTemplates();
    for (let i = 0; i < 4; i++) await queue({ key: `rem:rate${i}`, phone: `+20101111111${i}` });
    const t0 = Date.now();
    const d = await drainWaCenter(w.a.conn, w.a.tenant);
    expect(d.sent).toBe(4);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(300);
  });

  it('131047 (the window closed): the template variant is sent once instead — answered at once, or by the failed webhook', async () => {
    await readyWithTemplates();
    const text = (body: string) => ({ type: 'text' as const, text: { body } });
    const alt = { body: 'نص القالب', templateKind: 'absence' as const, templateName: absence.name, templateLanguage: 'ar' };
    // no sent / delivered webhooks for the accepted sends: the only webhooks are the 131047 failures, so each count below
    // waits for exactly the failure it names (an accepted send's late statuses raced those counts under load)
    await w.control('/__env', { windowErrors: 'sync', autoStatuses: false });
    await queue({ key: 'chat:w1', kind: 'text', body: 'نص حر', payload: text('نص حر'), altPayload: tplPayload(), alt });
    // the same pass sends the template right after the refusal
    expect(await drain()).toMatchObject({ switched: 1, sent: 1 });
    expect((await outbox())[0]).toMatchObject({ status: 'sent', attempts: 1, alt_payload: null });
    expect((await outbox())[0].payload.type).toBe('template');
    expect((await sendCalls()).map((c) => c.status)).toEqual([400, 200]);
    expect((await messages())[0]).toMatchObject({ kind: 'template', body: 'نص القالب', template_kind: 'absence', status: 'accepted' });
    // Meta's default: accepted, then a failed status 131047 → switched by the processor
    await w.control('/__env', { windowErrors: 'async' });
    await queue({ key: 'chat:w2', kind: 'text', body: 'نص حر', payload: text('نص حر'), altPayload: tplPayload(), alt, phone: '+201044444444' });
    const before = await eventsCount();
    expect((await drain()).sent).toBe(1);
    await until(async () => (await eventsCount()) >= before + 1, 10_000, 'the failed status');
    // the template goes once the pair spacing allows (6 s after the free text Meta accepted)
    expect(pairWaitSec(w.a.tenant.id, '+201044444444'), 'still inside the pair spacing').toBeGreaterThan(0);
    expect(await drain()).toMatchObject({ events: 1, deferred: 1, sent: 0 });
    resetPairSpacingForTests();
    await w.control('/__clock', { advanceMs: 7_000 });
    await w.a.db.execute(sql`update wa_outbox set due_at = now() where status = 'queued'`);
    const d = await drain();
    expect(d.sent).toBe(1);
    const m = (await messages())[1];
    expect(m).toMatchObject({ kind: 'template', body: 'نص القالب', status: 'accepted' });
    expect((await outbox())[1]).toMatchObject({ status: 'sent', alt_payload: null });
    // without a template variant the failure stays
    await queue({ key: 'chat:w3', kind: 'text', body: 'نص', payload: text('نص'), phone: '+201055555555' });
    const b2 = await eventsCount();
    await drain();
    await until(async () => (await eventsCount()) >= b2 + 1, 10_000, 'the failed status');
    expect(await drain()).toMatchObject({ events: 1, switched: 0 });
    expect((await messages())[2]).toMatchObject({ status: 'failed', error_code: 131047 });
    expect(await eventsCount()).toBe(b2 + 1);
  });

  it('the pre-send hook runs inside the drain before any row is claimed (only while the center may send); refresh re-renders / re-times a queued row; cancel fails its message with the reason', async () => {
    await readyWithTemplates();
    const q1 = await queue({ key: 'rem:hook' });
    const seen: string[] = [];
    const prev = registerWaPreSend(async (db) => {
      // nothing of this pass is claimed yet: the hook may still re-render the row
      seen.push(String((await rowsOf(w.a, sql`select status, lock_token from wa_outbox where id = ${q1.outboxId}`))[0]?.status));
      expect(await waOutbox.refresh(db, q1.outboxId, {
        payload: tplPayload(), altPayload: null, kind: 'template', body: 'نص محدث', templateKind: 'absence', templateName: absence.name, templateLanguage: 'ar',
      })).toBe(true);
    });
    try {
      expect(await drain()).toMatchObject({ sent: 1 });
      expect(seen).toEqual(['queued']);
      expect((await messages())[0]).toMatchObject({ body: 'نص محدث', status: 'accepted' });
      registerWaPreSend(null);
      // sent: no longer queued
      expect(await waOutbox.refresh(w.a.conn, q1.outboxId, { payload: tplPayload(), kind: 'template', body: 'x' })).toBe(false);
      // re-timed an hour later: not sent now
      const q2 = await queue({ key: 'rem:later', phone: '+201044444444' });
      expect(await waOutbox.refresh(w.a.conn, q2.outboxId, { payload: tplPayload(), kind: 'template', body: 'نص لاحق', dueAt: new Date(Date.now() + 3_600_000) })).toBe(true);
      expect(await drain()).toMatchObject({ sent: 0 });
      // cancelled with a reason: the row keeps it, the message fails with it; a second cancel / refresh does nothing
      expect(await waOutbox.cancel(w.a.conn, q2.outboxId, 'skipped:test')).toBe(true);
      expect(await waOutbox.cancel(w.a.conn, q2.outboxId, 'skipped:again')).toBe(false);
      expect(await waOutbox.refresh(w.a.conn, q2.outboxId, { payload: tplPayload(), kind: 'template', body: 'x' })).toBe(false);
      const q3 = await queue({ key: 'rem:plain', phone: '+201055555555' });
      expect(await waOutbox.cancel(w.a.conn, q3.outboxId)).toBe(true);
      const ob = await rowsOf(w.a, sql`select id, status, last_error from wa_outbox where id in (${q2.outboxId}, ${q3.outboxId}) order by id`);
      expect(ob).toEqual([{ id: q2.outboxId, status: 'cancelled', last_error: 'skipped:test' }, { id: q3.outboxId, status: 'cancelled', last_error: null }]);
      const ms = await messages();
      expect(ms[1]).toMatchObject({ body: 'نص لاحق', status: 'failed', error_title: 'skipped:test' });
      expect(ms[2]).toMatchObject({ status: 'failed', error_title: 'cancelled' });
      // a center that may not send (billing_only) never runs the hook
      registerWaPreSend(async () => void seen.push('locked'));
      await queue({ key: 'rem:locked', phone: '+201066666666' });
      expect(await drainWaCenter(w.a.conn, w.tenantA('billing_only'), { minGapMs: 0 })).toMatchObject({ skipped: 'locked', sent: 0 });
      expect(seen).toEqual(['queued']);
    } finally {
      registerWaPreSend(prev);
    }
  });

  it('an inactive center (not enabled) sends nothing; billing_only neither; waReady says link', async () => {
    await connect(w, 'a', { enable: false });
    await queue({ key: 'rem:off' });
    expect(await drain()).toMatchObject({ skipped: 'inactive', sent: 0 });
    expect(await sendCalls()).toHaveLength(0);
    const r = await waReady(w.a.conn, w.a.tenant);
    expect(r.active).toBe(false);
    expect(r.mode('absence')).toBe('link');
    await w.call('PUT', '/api/whatsapp/settings', { who: 'owner', body: { enabled: true } });
    expect((await waReady(w.a.conn, w.tenantA('billing_only'))).mode('absence')).toBe('link');
    expect(await drainWaCenter(w.a.conn, w.tenantA('billing_only'), { minGapMs: 0 })).toMatchObject({ skipped: 'locked', sent: 0 });
  });
});

describe.skipIf(!w.up)('direct sends and the wake-up', () => {
  it('waSendNow: accepted (wamid) / refused before acceptance (a pause code pauses) / ambiguous (a lost answer)', async () => {
    await readyWithTemplates();
    const payload = tplPayload();
    expect(await waSendNow(w.a.conn, w.a.tenant, { to: '+201012345678', payload, opaque: 'otp:x:1' })).toMatchObject({ kind: 'accepted', wamid: expect.stringMatching(/^wamid\./) });
    await w.control('/__clock', { advanceMs: 7_000 });
    await w.control('/__faults', { path: '/messages', kind: 'drop_response', applied: true });
    expect(await waSendNow(w.a.conn, w.a.tenant, { to: '+201012345678', payload })).toMatchObject({ kind: 'ambiguous' });
    await w.control('/__faults', { path: '/messages', kind: 'error', code: 132001 });
    expect(await waSendNow(w.a.conn, w.a.tenant, { to: '+201099999999', payload })).toMatchObject({ kind: 'refused', code: 132001 });
    await w.control('/__faults', { path: '/messages', kind: 'error', code: 190 });
    expect(await waSendNow(w.a.conn, w.a.tenant, { to: '+201099999998', payload })).toMatchObject({ kind: 'refused', code: 190 });
    // paused now: refused without a call
    const calls = (await sendCalls()).length;
    expect(await waSendNow(w.a.conn, w.a.tenant, { to: '+201099999997', payload })).toMatchObject({ kind: 'refused', reason: 'wa_paused' });
    expect(await sendCalls()).toHaveLength(calls);
  });

  it('waReady: `api` only while active + the kind\'s Arabic template approved + under the cap + not locked', async () => {
    await readyWithTemplates();
    const r = await waReady(w.a.conn, w.a.tenant);
    expect(r).toMatchObject({ available: true, active: true, paused: false, locked: false, dailyCap: 1000, sentToday: 0, capLeft: 1000 });
    expect(r.modes).toMatchObject({ absence: 'api', due: 'api', portal_link: 'api' });
  });

  it('the 30 s sweep drains a center with an active route and due work (hasWaWork), and leaves an idle one', async () => {
    const { WaSweepJob } = await import('../../../src/whatsapp/core/wa-sweep.job.js');
    const { hasWaWork } = await import('../../../src/whatsapp/core/wa-drain.js');
    const { latestSchemaVersion } = await import('../../../src/db/migrator.js');
    const { platformDb } = await import('../../../src/db/platform-db.js');
    await readyWithTemplates();
    await platformDb().execute(sql`update tenants set schema_version = ${latestSchemaVersion('tenant')} where id in (${w.a.tenant.id}, ${w.b.tenant.id})`);
    expect(await hasWaWork(w.a.conn)).toBe(false);
    await queue({ key: 'rem:sweep' });
    expect(await hasWaWork(w.a.conn)).toBe(true);
    const job = new WaSweepJob();
    expect(await job.tick()).toBe(1);
    expect((await outbox())[0].status).toBe('sent');
    // nothing left to do: the next full sweep drains nobody
    await until(async () => (await eventsCount()) >= 12, 5000, 'the statuses');
    await drain();
    expect(await hasWaWork(w.a.conn)).toBe(false);
  });

  it('the after-commit wake-up (250 ms for an interactive send) drains the center on its own', async () => {
    await readyWithTemplates();
    resetWaWakeForTests();
    setWaWakeEnabled(true);
    try {
      await w.a.db.transaction(async (tx) => {
        await waOutbox.queueMessage(tx as unknown as TenantConn, {
          phoneE164: '+201012345678', purpose: 'chat', idemKey: 'chat:wake', kind: 'template', body: 'x', payload: tplPayload(),
        }, w.a.tenant);
      });
      await until(async () => (await outbox())[0]?.status === 'sent', 8000, 'the woken drain');
    } finally {
      setWaWakeEnabled(null);
      resetWaWakeForTests();
    }
  });
});
