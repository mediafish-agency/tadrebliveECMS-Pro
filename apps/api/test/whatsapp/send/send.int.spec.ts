/**
 * M2 — the one-click send «إرسال» (POST /api/reminders/send) and the statuses (GET /api/reminders/delivery) against the
 * fake Meta Graph and fresh databases (m2-world.ts): the window closed → the approved template, open → the center's own
 * text with the template as altPayload, Meta's 131047 → the template once; the text is computed from the DB (the client
 * sends none); every refusal (wa_use_link, wa_no_number, wa_opted_out, wa_recently_sent + force, wa_daily_cap); the
 * clientKey replay; the teacher scope; read_only / billing_only; the reminder_log row + its status in the history and the
 * delivery answer (visible rows only); a failed API send is not «sent» in the lists.
 */
import { addExam, addSession, addStudent, approveTemplates, connect, drain, mark, metaMessages, openM2World, resetM2, rowsOf, settle, sql, until, userOf, type M2World } from './m2-world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { cairoToday } from '@ecms/shared';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { attendanceSheet } from '../../../src/modules/attendance/attendance.service.js';
import { examSheet } from '../../../src/modules/marks/exams.service.js';
import { absenceRows, dueRows, reminderHistory } from '../../../src/modules/reminders/reminders.service.js';

const w: M2World = await openM2World();

beforeEach(async () => {
  if (w.up) await resetM2(w);
});
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const key = () => randomBytes(12).toString('base64url');
type Who = 'owner' | 'admin' | 'secretary' | 'teacher' | 'accountant';
const send = (body: Record<string, unknown>, o: { who?: Who; host?: 'a' | 'b' | 'readonly' | 'locked' } = {}) =>
  w.call('POST', '/api/reminders/send', { who: o.who ?? 'admin', host: o.host, body: { clientKey: key(), ...body } });
const outbox = () => rowsOf(w.a, sql`select id, idem_key, source, kind, status, phone_e164, payload, alt_payload from wa_outbox order by id`);
const messages = () => rowsOf(w.a, sql`select id, kind, body, status, template_name, source, sent_by from wa_messages where direction = 'out' order by id`);
const logs = () => rowsOf(w.a, sql`select id, kind, student_id, phone, message, ref, channel, sent_by, wa_message_id from reminder_log order by id`);
const inboundFrom = async (phone: string) => {
  const before = Number((await rowsOf(w.a, sql`select count(*)::int as n from wa_webhook_events`))[0].n);
  await w.control('/__inbound', { from: phone, text: 'السلام عليكم' });
  await until(async () => Number((await rowsOf(w.a, sql`select count(*)::int as n from wa_webhook_events`))[0].n) > before, 5000, 'the inbound');
  await drain(w.a);
};

/** An absent student of a G1 session today: the session, the student, their guardian's number. */
async function absentStudent(o: { name?: string; guardian?: string | null; phone?: string | null; groupId?: number } = {}) {
  const sessionId = await addSession(w.a, o.groupId ?? w.seedA.g1);
  const studentId = await addStudent(w.a, { name: o.name, guardian: o.guardian, phone: o.phone, groupId: o.groupId ?? w.seedA.g1 });
  await mark(w.a, sessionId, studentId, 'absent');
  const [st] = await rowsOf(w.a, sql`select guardian_phone from students where id = ${studentId}`);
  return { sessionId, studentId, phone: st.guardian_phone as string };
}

describe.skipIf(!w.up)('one-click send: the body', () => {
  it('window CLOSED → the approved template, its parameters from the DB; the log row; sent by M1\'s worker', async () => {
    await approveTemplates(w);
    const a = await absentStudent({ name: 'يوسف أحمد محمود' });
    const k = key();
    const r = await send({ kind: 'absence', studentId: a.studentId, ref: { sessionId: a.sessionId }, clientKey: k });
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ logId: expect.any(Number), messageId: expect.any(Number), status: 'pending', replayed: false });
    const [ob] = await outbox();
    expect(ob).toMatchObject({ source: 'reminder', kind: 'template', status: 'queued', phone_e164: a.phone, alt_payload: null, idem_key: `ui:${w.a.users.admin}:${k}` });
    expect(ob.payload.template.name).toBe('ecms_absence_v1');
    const params = Object.fromEntries(ob.payload.template.components[0].parameters.map((p: any) => [p.parameter_name, p.text]));
    expect(params).toMatchObject({ student: 'يوسف أحمد محمود', group: 'رياضيات الثالث - السبت', center: `مركز النور ${w.a.tenant.id}` });
    const [m] = await messages();
    expect(m).toMatchObject({ id: r.json.messageId, kind: 'template', status: 'pending', template_name: 'ecms_absence_v1', source: 'reminder', sent_by: w.a.users.admin });
    expect(m.body).toContain('نحيط سيادتكم علمًا بغياب الطالب يوسف أحمد محمود');
    const [log] = await logs();
    expect(log).toMatchObject({
      id: r.json.logId, kind: 'absence', student_id: a.studentId, phone: a.phone, channel: 'wa_api', sent_by: w.a.users.admin, wa_message_id: m.id, message: m.body,
      ref: { sessionId: a.sessionId, date: cairoToday() },
    });
    expect((await drain(w.a)).sent).toBe(1);
    const [meta] = await metaMessages(w);
    expect(meta).toMatchObject({ type: 'template', to: a.phone.slice(1) });
    expect(meta.body.template.name).toBe('ecms_absence_v1');
  });

  it('window OPEN → the center\'s own text as free text (no link preview), the template as altPayload', async () => {
    await approveTemplates(w);
    await w.a.db.execute(sql`update center_settings set wa_absence_template = 'غاب {student} اليوم عن حصة {group}. {center}'`);
    const a = await absentStudent({ name: 'مريم سعيد' });
    await inboundFrom(a.phone);
    const r = await send({ kind: 'absence', studentId: a.studentId, ref: { sessionId: a.sessionId } });
    expect(r.status, r.text).toBe(200);
    const [ob] = await outbox();
    const text = `غاب مريم سعيد اليوم عن حصة رياضيات الثالث - السبت. مركز النور ${w.a.tenant.id}`;
    expect(ob).toMatchObject({ kind: 'text', payload: { type: 'text', text: { body: text, preview_url: false } } });
    expect(ob.alt_payload).toMatchObject({ type: 'template', template: { name: 'ecms_absence_v1' }, _ecms: { templateKind: 'absence', templateName: 'ecms_absence_v1' } });
    expect((await messages())[0]).toMatchObject({ kind: 'text', body: text });
    expect((await logs())[0].message).toBe(text);
    expect((await drain(w.a)).sent).toBe(1);
    const [meta] = await metaMessages(w);
    expect(meta).toMatchObject({ type: 'text' });
    expect(meta.body.text.body).toBe(text);
  });

  it('Meta answers 131047 (the window closed after all) → the template variant, once', async () => {
    await approveTemplates(w);
    const a = await absentStudent();
    // the DB believes the window is open; Meta does not (no inbound at the fake)
    await w.a.db.execute(sql`insert into wa_conversations (phone_e164, last_inbound_at) values (${a.phone}, now() - interval '1 hour')`);
    const r = await send({ kind: 'absence', studentId: a.studentId, ref: { sessionId: a.sessionId } });
    expect(r.status, r.text).toBe(200);
    expect((await drain(w.a)).sent).toBe(1);
    await settle(w, w.a, 1);
    // the failed status switched the row to the template; this drain sends it
    await until(async () => (await metaMessages(w)).length === 2, 5000, 'the template');
    const sent = await metaMessages(w);
    expect(sent.map((m: any) => m.type)).toEqual(['text', 'template']);
    const [m] = await messages();
    expect(m).toMatchObject({ kind: 'template', template_name: 'ecms_absence_v1' });
    expect(m.body).toContain('نحيط سيادتكم علمًا بغياب الطالب');
  });

  it('the text is the DB\'s: a client field is refused (422) and the vars follow the data (results: the marks and the results link)', async () => {
    await approveTemplates(w);
    const a = await absentStudent();
    for (const extra of [{ message: 'نص من العميل' }, { phone: '+201099999999' }, { text: 'x' }]) {
      const r = await send({ kind: 'absence', studentId: a.studentId, ref: { sessionId: a.sessionId }, ...extra });
      expect(r.status).toBe(422);
    }
    expect(await outbox()).toHaveLength(0);
    // a marks message: the stored marks and the student's private results link
    const sid = await addSession(w.a, w.seedA.g1);
    const st = await addStudent(w.a, { name: 'خالد عمر', groupId: w.seedA.g1 });
    await mark(w.a, sid, st, 'present', { recitation: 9, homework: 7 });
    const [{ results_token: token }] = await rowsOf(w.a, sql`select results_token from students where id = ${st}`);
    const r = await send({ kind: 'result', studentId: st, ref: { sessionId: sid } });
    expect(r.status, r.text).toBe(200);
    const [ob] = await outbox();
    const params = Object.fromEntries(ob.payload.template.components[0].parameters.map((p: any) => [p.parameter_name, p.text]));
    expect(params).toMatchObject({ student: 'خالد عمر', recitation: '9 من 10', homework: '7 من 10' });
    expect(params.link).toMatch(new RegExp(`/s/${token}$`));
    // an exam result
    const ex = await addExam(w.a, w.seedA.g1, { [st]: 18 });
    const e = await send({ kind: 'exam', studentId: st, ref: { examId: ex } });
    expect(e.status, e.text).toBe(200);
    const exOb = (await outbox())[1];
    const exParams = Object.fromEntries(exOb.payload.template.components[0].parameters.map((p: any) => [p.parameter_name, p.text]));
    expect(exParams).toMatchObject({ student: 'خالد عمر', score: '18', max: '20', exam: 'اختبار الوحدة الأولى' });
  });
});

describe.skipIf(!w.up)('one-click send: idempotency and refusals', () => {
  it('the same clientKey answers the first send (replayed) — one message, one log row', async () => {
    await approveTemplates(w);
    const a = await absentStudent();
    const body = { kind: 'absence', studentId: a.studentId, ref: { sessionId: a.sessionId }, clientKey: key() };
    const first = await send(body);
    const again = await send(body);
    expect(first.status).toBe(200);
    expect(again.status).toBe(200);
    expect(again.json).toEqual({ ...first.json, replayed: true });
    // concurrently too
    const k2 = key();
    const b = await absentStudent();
    const both = await Promise.all([1, 2].map(() => send({ kind: 'absence', studentId: b.studentId, ref: { sessionId: b.sessionId }, clientKey: k2 })));
    expect(both.map((x) => x.status)).toEqual([200, 200]);
    expect(both[0]!.json.messageId).toBe(both[1]!.json.messageId);
    expect(await outbox()).toHaveLength(2);
    expect(await logs()).toHaveLength(2);
    expect((await drain(w.a)).sent).toBe(2);
  });

  it('409 wa_use_link while the kind cannot go through the API (templates not approved, paused, not available)', async () => {
    const a = await absentStudent();
    const body = { kind: 'absence', studentId: a.studentId, ref: { sessionId: a.sessionId } };
    let r = await send(body);
    expect([r.status, r.json.code, r.json.details]).toEqual([409, 'wa_use_link', { kind: 'absence' }]);
    await connect(w);
    r = await send(body);
    expect([r.status, r.json.code]).toEqual([409, 'wa_use_link']);
    await approveTemplates(w);
    await w.a.db.execute(sql`update wa_settings set paused_reason = 'token_invalid', paused_at = now()`);
    r = await send(body);
    expect([r.status, r.json.code]).toEqual([409, 'wa_use_link']);
    await w.a.db.execute(sql`update wa_settings set paused_reason = null, paused_at = null`);
    await putSetting('whatsapp', { allCenters: false, tenantIds: [w.b.tenant.id] }, platformDb());
    try {
      r = await send(body);
      expect([r.status, r.json.code]).toEqual([409, 'wa_use_link']);
    } finally {
      await putSetting('whatsapp', { allCenters: false, tenantIds: [w.a.tenant.id, w.b.tenant.id] }, platformDb());
    }
    expect(await outbox()).toHaveLength(0);
    r = await send(body);
    expect(r.status, r.text).toBe(200);
  });

  it('422 wa_no_number, 409 wa_opted_out, 409 wa_recently_sent (unless force; a failed send does not count), 409 wa_daily_cap', async () => {
    await approveTemplates(w);
    const none = await absentStudent({ guardian: null, phone: '0223456789' });
    let r = await send({ kind: 'absence', studentId: none.studentId, ref: { sessionId: none.sessionId } });
    expect([r.status, r.json.code]).toEqual([422, 'wa_no_number']);

    const out = await absentStudent();
    await w.a.db.execute(sql`insert into wa_optouts (phone_e164, source) values (${out.phone}, 'keyword')`);
    r = await send({ kind: 'absence', studentId: out.studentId, ref: { sessionId: out.sessionId } });
    expect([r.status, r.json.code]).toEqual([409, 'wa_opted_out']);

    const a = await absentStudent();
    const body = { kind: 'absence', studentId: a.studentId, ref: { sessionId: a.sessionId } };
    expect((await send(body)).status).toBe(200);
    r = await send(body);
    expect([r.status, r.json.code]).toEqual([409, 'wa_recently_sent']);
    expect(r.json.details.sentAt).toEqual(expect.any(String));
    // a wa.me send recorded by /log counts too
    const b = await absentStudent();
    await w.a.db.execute(sql`insert into reminder_log (kind, student_id, phone, message, ref, channel) values ('absence', ${b.studentId}, ${b.phone}, 'x',
      ${JSON.stringify({ sessionId: b.sessionId })}::jsonb, 'wa_link')`);
    r = await send({ kind: 'absence', studentId: b.studentId, ref: { sessionId: b.sessionId } });
    expect([r.status, r.json.code]).toEqual([409, 'wa_recently_sent']);
    r = await send({ ...body, force: true });
    expect(r.status, r.text).toBe(200);
    // the earlier API sends failed: no longer «sent»
    await w.a.db.execute(sql`update wa_messages set status = 'failed', status_rank = 60`);
    expect((await send(body)).status).toBe(200);

    // three API messages are on their way today: a cap of 3 is reached
    expect(await outbox()).toHaveLength(3);
    await w.a.db.execute(sql`update wa_settings set daily_cap = 3`);
    const c = await absentStudent();
    r = await send({ kind: 'absence', studentId: c.studentId, ref: { sessionId: c.sessionId } });
    expect([r.status, r.json.code, r.json.details]).toEqual([409, 'wa_daily_cap', { cap: 3 }]);
  });

  it('what /log checks: the student, the reference (cancelled, not absent), the teacher scope, the kind\'s permission', async () => {
    await approveTemplates(w);
    let r = await send({ kind: 'absence', studentId: 999999, ref: { sessionId: 1 } });
    expect([r.status, r.json.code]).toEqual([404, 'student_not_found']);
    const a = await absentStudent();
    await mark(w.a, a.sessionId, a.studentId, 'present');
    r = await send({ kind: 'absence', studentId: a.studentId, ref: { sessionId: a.sessionId } });
    expect([r.status, r.json.code]).toEqual([422, 'student_not_absent']);
    await mark(w.a, a.sessionId, a.studentId, 'absent');
    await w.a.db.execute(sql`update class_sessions set state = 'cancelled' where id = ${a.sessionId}`);
    r = await send({ kind: 'absence', studentId: a.studentId, ref: { sessionId: a.sessionId } });
    expect([r.status, r.json.code]).toEqual([422, 'session_cancelled']);
    r = await send({ kind: 'absence', studentId: a.studentId, ref: {} });
    expect(r.status).toBe(422);

    // the teacher: their own group's session yes, another teacher's no (404, as /log), money never (403)
    const own = await absentStudent();
    r = await send({ kind: 'absence', studentId: own.studentId, ref: { sessionId: own.sessionId } }, { who: 'teacher' });
    expect(r.status, r.text).toBe(200);
    const other = await absentStudent({ groupId: w.seedA.g3 });
    r = await send({ kind: 'absence', studentId: other.studentId, ref: { sessionId: other.sessionId } }, { who: 'teacher' });
    expect([r.status, r.json.code]).toEqual([404, 'session_not_found']);
    r = await send({ kind: 'due', studentId: own.studentId, ref: {} }, { who: 'teacher' });
    expect([r.status, r.json.code]).toEqual([403, 'forbidden']);
    const ex = await addExam(w.a, w.seedA.g3, { [other.studentId]: 10 });
    r = await send({ kind: 'exam', studentId: other.studentId, ref: { examId: ex } }, { who: 'teacher' });
    expect([r.status, r.json.code]).toEqual([404, 'exam_not_found']);
    const unpublished = await addExam(w.a, w.seedA.g1, { [own.studentId]: 10 }, { published: false });
    r = await send({ kind: 'exam', studentId: own.studentId, ref: { examId: unpublished } });
    expect([r.status, r.json.code]).toEqual([422, 'exam_not_published']);
  });

  it('read_only keeps sending (@AllowReadOnly); billing_only is refused before the handler', async () => {
    await approveTemplates(w);
    const a = await absentStudent();
    let r = await send({ kind: 'absence', studentId: a.studentId, ref: { sessionId: a.sessionId } }, { host: 'locked' });
    expect(r.status).toBe(402);
    r = await send({ kind: 'absence', studentId: a.studentId, ref: { sessionId: a.sessionId } }, { host: 'readonly' });
    expect(r.status, r.text).toBe(200);
  });
});

describe.skipIf(!w.up)('statuses: the history, the delivery answer, «sent» in the lists', () => {
  it('delivery answers the caller\'s visible rows only; the history carries waStatus for API rows; a failed send is not «sent»', async () => {
    await approveTemplates(w);
    const g1 = await absentStudent();
    const g3 = await absentStudent({ groupId: w.seedA.g3 });
    const r1 = await send({ kind: 'absence', studentId: g1.studentId, ref: { sessionId: g1.sessionId } });
    const r3 = await send({ kind: 'absence', studentId: g3.studentId, ref: { sessionId: g3.sessionId } });
    expect([r1.status, r3.status]).toEqual([200, 200]);
    // a money reminder row (API) of the same student: never shown to a teacher
    await w.a.db.execute(sql`insert into reminder_log (kind, student_id, phone, message, channel, wa_message_id)
      values ('due', ${g1.studentId}, ${g1.phone}, 'x', 'wa_api', ${r1.json.messageId})`);
    const [{ id: dueLog }] = await rowsOf(w.a, sql`select id from reminder_log where kind = 'due'`);
    expect((await drain(w.a)).sent).toBe(2);
    await settle(w, w.a, 4);
    const ids = [r1.json.logId, r3.json.logId, dueLog, 999999].join(',');
    let d = await w.call('GET', `/api/reminders/delivery?logIds=${ids}`, { who: 'admin' });
    expect(d.status).toBe(200);
    expect(d.json.items.map((i: any) => [i.logId, i.status])).toEqual([[r1.json.logId, 'delivered'], [r3.json.logId, 'delivered'], [dueLog, 'delivered']]);
    expect(d.json.items[0]).toMatchObject({ messageId: r1.json.messageId, errorCode: null, at: expect.any(String) });
    d = await w.call('GET', `/api/reminders/delivery?logIds=${ids}`, { who: 'teacher' });
    expect(d.json.items.map((i: any) => i.logId)).toEqual([r1.json.logId]);
    expect((await w.call('GET', '/api/reminders/delivery?logIds=a', { who: 'admin' })).status).toBe(422);

    // the history: waStatus on API rows only
    await w.a.db.execute(sql`insert into reminder_log (kind, student_id, phone, message, ref, channel)
      values ('absence', ${g1.studentId}, ${g1.phone}, 'wa.me', ${JSON.stringify({ sessionId: g1.sessionId })}::jsonb, 'wa_link')`);
    // (RemindersController is not in this app: its service, as GET /api/reminders/history calls it)
    const h = await reminderHistory(w.a.conn, g1.studentId, 20, { teacherId: null, dues: true });
    const api = h.find((e) => e.id === r1.json.logId);
    const link = h.find((e) => e.channel === 'wa_link');
    expect(api).toMatchObject({ channel: 'wa_api', waStatus: 'delivered' });
    expect(link).not.toHaveProperty('waStatus');

    // «sent» in the lists: a failed API send is not
    let rows = await absenceRows(w.a.conn, cairoToday(), null);
    expect(rows.find((x) => x.studentId === g1.studentId)?.lastSentAt).toEqual(expect.any(String));
    await w.a.db.execute(sql`delete from reminder_log where channel = 'wa_link'`);
    await w.a.db.execute(sql`update wa_messages set status = 'failed', status_rank = 60 where id = ${r1.json.messageId}`);
    rows = await absenceRows(w.a.conn, cairoToday(), null);
    expect(rows.find((x) => x.studentId === g1.studentId)?.lastSentAt).toBeNull();
    d = await w.call('GET', `/api/reminders/delivery?logIds=${r1.json.logId}`, { who: 'admin' });
    expect(d.json.items[0].status).toBe('failed');
  });
});

describe.skipIf(!w.up)('the lists\' lastWa (a chip for a send from another tab, device or the automatic sends)', () => {
  const kinds = ['absence', 'result', 'result_student'] as const;
  const sheet = (sessionId: number) => attendanceSheet(w.a.conn, sessionId, null, 'ar', { contacts: true, balances: true, logKinds: kinds });

  it('absences, dues, the attendance and exam sheets: the latest API send (any status), none after a later wa.me send; absent without one', async () => {
    await approveTemplates(w);
    const a = await absentStudent();
    const quiet = await absentStudent();
    // nothing sent: the rows have no lastWa at all (the answer of a center without WhatsApp is unchanged)
    let rows = await absenceRows(w.a.conn, cairoToday(), null);
    for (const r of rows) expect(r).not.toHaveProperty('lastWa');
    expect((await sheet(a.sessionId)).rows.find((x) => x.studentId === a.studentId)).not.toHaveProperty('lastWa');

    const r1 = await send({ kind: 'absence', studentId: a.studentId, ref: { sessionId: a.sessionId } });
    expect(r1.status, r1.text).toBe(200);
    rows = await absenceRows(w.a.conn, cairoToday(), null);
    expect(rows.find((x) => x.studentId === a.studentId)?.lastWa).toEqual({ logId: r1.json.logId, messageId: r1.json.messageId, status: 'pending', sentAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/) });
    expect(rows.find((x) => x.studentId === quiet.studentId)).not.toHaveProperty('lastWa');
    const [log] = await rowsOf(w.a, sql`select sent_at from reminder_log where id = ${r1.json.logId}`);
    expect(new Date(rows.find((x) => x.studentId === a.studentId)!.lastWa!.sentAt).getTime()).toBe(new Date(log.sent_at).getTime());
    expect((await sheet(a.sessionId)).rows.find((x) => x.studentId === a.studentId)?.lastWa).toEqual({ absence: { logId: r1.json.logId, messageId: r1.json.messageId, status: 'pending', sentAt: expect.any(String) } });
    // the status follows Meta's (a failed one too: the chip offers «إعادة الإرسال»; lastSentAt ignores it)
    expect((await drain(w.a)).sent).toBe(1);
    await settle(w, w.a, 2);
    rows = await absenceRows(w.a.conn, cairoToday(), null);
    expect(rows.find((x) => x.studentId === a.studentId)?.lastWa?.status).toBe('delivered');
    await w.a.db.execute(sql`update wa_messages set status = 'failed', status_rank = 60 where id = ${r1.json.messageId}`);
    rows = await absenceRows(w.a.conn, cairoToday(), null);
    expect(rows.find((x) => x.studentId === a.studentId)).toMatchObject({ lastSentAt: null, lastWa: { logId: r1.json.logId, status: 'failed' } });
    // a later wa.me send of the same absence: no chip (the row's «تم الإرسال» is that send)
    await w.a.db.execute(sql`insert into reminder_log (kind, student_id, phone, message, ref, channel, sent_at)
      values ('absence', ${a.studentId}, ${a.phone}, 'wa.me', ${JSON.stringify({ sessionId: a.sessionId })}::jsonb, 'wa_link', now() + interval '1 second')`);
    rows = await absenceRows(w.a.conn, cairoToday(), null);
    expect(rows.find((x) => x.studentId === a.studentId)).toMatchObject({ lastSentAt: expect.any(String) });
    expect(rows.find((x) => x.studentId === a.studentId)).not.toHaveProperty('lastWa');
    expect((await sheet(a.sessionId)).rows.find((x) => x.studentId === a.studentId)).not.toHaveProperty('lastWa');
    // the conversation deleted (wa_message_id SET NULL): no chip either
    await w.a.db.execute(sql`delete from reminder_log where channel = 'wa_link'`);
    await w.a.db.execute(sql`delete from wa_conversations`);
    rows = await absenceRows(w.a.conn, cairoToday(), null);
    expect(rows.find((x) => x.studentId === a.studentId)).not.toHaveProperty('lastWa');

    // dues: within the reminder window only
    await w.a.db.execute(sql`insert into installments (student_id, kind, due_date, amount) values (${quiet.studentId}, 'monthly', current_date - 3, 300)`);
    const rd = await send({ kind: 'due', studentId: quiet.studentId, ref: {} });
    expect(rd.status, rd.text).toBe(200);
    let dues = await dueRows(w.a.conn, 'due');
    expect(dues.find((x) => x.studentId === quiet.studentId)?.lastWa).toMatchObject({ logId: rd.json.logId, messageId: rd.json.messageId, status: 'pending' });
    expect(dues.filter((x) => x.studentId !== quiet.studentId).every((x) => !('lastWa' in x))).toBe(true);
    await w.a.db.execute(sql`update reminder_log set sent_at = now() - interval '8 days' where id = ${rd.json.logId}`);
    dues = await dueRows(w.a.conn, 'due');
    expect(dues.find((x) => x.studentId === quiet.studentId)).not.toHaveProperty('lastWa');

    // the exam sheet: per kind, only the kinds the user may log
    const s2 = await addStudent(w.a, { guardian: '+201077700001', phone: '+201077700002' });
    const examId = await addExam(w.a, w.seedA.g1, { [s2]: 15 });
    const re = await send({ kind: 'exam', studentId: s2, ref: { examId } });
    expect(re.status, re.text).toBe(200);
    const see = (who: 'admin' | 'teacher') => ({ contacts: true, user: userOf(w.a, who, who === 'teacher' ? w.seedA.teacher1 : null), tenant: w.a.tenant });
    const ex = await examSheet(w.a.conn, examId, null, 'ar', see('admin'));
    expect(ex.rows.find((x) => x.studentId === s2)?.lastWa).toEqual({ exam: { logId: re.json.logId, messageId: re.json.messageId, status: 'pending', sentAt: expect.any(String) } });
    expect(ex.rows.find((x) => x.studentId === s2)?.lastSent).toEqual({ exam: expect.any(String) });
  });
});
