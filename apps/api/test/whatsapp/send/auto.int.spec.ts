/**
 * M2 — the automatic sends (wa-auto.ts) through the REAL save paths (attendance.service.ts saveAttendance /
 * saveStudentMarks, exams.service.ts setExamPublished: the step-0 seams) against the fake Meta and fresh databases:
 * queued with the center's delays (`auto:<kind>:<ref>:<student>`, ON CONFLICT DO NOTHING; a marks edit pushes the due
 * time and re-renders), nothing at all while off / inactive / capped, guardians by default (+ the student kinds with
 * auto_to_students), never an old sheet; and the RE-CHECK when due (the drain's waAutoPreSend before M1's worker):
 * sent + logged when still valid, `skipped:<reason>` when present again, covered, cancelled, sent by hand, opted out,
 * switched off, the number changed, the marks cleared, the exam unpublished; nothing while billing_only.
 */
import { addSession, addStudent, approveTemplates, drain, inCenter, metaMessages, openM2World, resetM2, rowsOf, sql, type M2World } from './m2-world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { cairoToday, type AttendanceMark } from '@ecms/shared';
import { runInTx } from '../../../src/core/tenancy/tenant-context.js';
import { saveAttendance, saveStudentMarks } from '../../../src/modules/attendance/attendance.service.js';
import { setExamPublished } from '../../../src/modules/marks/exams.service.js';

const w: M2World = await openM2World();

beforeEach(async () => {
  if (w.up) await resetM2(w);
});
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

/** The sheet's save (PUT /api/sessions/:id/attendance): every student confirmed as a guest where not a member. */
const save = (sessionId: number, marks: AttendanceMark[]) =>
  inCenter(w.a, () => runInTx((tx) => saveAttendance(tx, sessionId, marks, null, w.a.users.admin, marks.map((m) => m.studentId))));
const publish = (examId: number, on = true) =>
  inCenter(w.a, () => runInTx((tx) => setExamPublished(tx, examId, on, null, { userId: w.a.users.admin, ip: null })));
const outbox = () => rowsOf(w.a, sql`select o.id, o.idem_key, o.source, o.status, o.last_error, o.phone_e164, o.payload, o.due_at,
    extract(epoch from (o.due_at - now()))::int as due_in, m.status as m_status, m.error_title, m.body
  from wa_outbox o left join wa_messages m on m.id = o.message_id order by o.id`);
const logs = () => rowsOf(w.a, sql`select kind, student_id, phone, channel, sent_by, wa_message_id, message from reminder_log order by id`);
const makeDue = () => w.a.db.execute(sql`update wa_outbox set due_at = now() - interval '1 second' where status = 'queued'`);
const autoOn = (set: string) => w.a.db.execute(sql.raw(`update wa_settings set ${set}`));
const params = (payload: any) => Object.fromEntries(payload.template.components[0].parameters.map((p: any) => [p.parameter_name, p.text]));

async function absentQueued() {
  await approveTemplates(w);
  await autoOn('auto_absence = true');
  const sid = await addSession(w.a, w.seedA.g1, { lessonNo: 3 });
  const st = await addStudent(w.a, { name: 'سلمى كريم', groupId: w.seedA.g1 });
  await save(sid, [{ studentId: st, status: 'absent' }]);
  const [row] = await outbox();
  expect(row).toMatchObject({ idem_key: `auto:absence:${sid}:${st}`, source: 'auto', status: 'queued', m_status: 'pending' });
  return { sid, st, row };
}

describe.skipIf(!w.up)('automatic absences', () => {
  it('the sheet save queues each absent student after the center\'s delay; when due: re-checked, sent and logged', async () => {
    await approveTemplates(w);
    await autoOn('auto_absence = true, auto_absence_delay_min = 20');
    const sid = await addSession(w.a, w.seedA.g1);
    const absent = await addStudent(w.a, { name: 'سلمى كريم', groupId: w.seedA.g1 });
    const present = await addStudent(w.a, { groupId: w.seedA.g1 });
    await save(sid, [{ studentId: absent, status: 'absent' }, { studentId: present, status: 'present' }]);
    let [row, ...more] = await outbox();
    expect(more).toHaveLength(0);
    expect(row).toMatchObject({ idem_key: `auto:absence:${sid}:${absent}`, source: 'auto', status: 'queued', m_status: 'pending' });
    expect(row.due_in).toBeGreaterThan(19 * 60);
    expect(row.due_in).toBeLessThanOrEqual(20 * 60);
    expect(params(row.payload)).toMatchObject({ student: 'سلمى كريم' });
    // saving the sheet again queues nothing more (ON CONFLICT DO NOTHING)
    await save(sid, [{ studentId: absent, status: 'absent' }]);
    expect(await outbox()).toHaveLength(1);
    // not due: the drain checks and sends nothing
    expect((await drain(w.a)).sent).toBe(0);
    expect(await logs()).toHaveLength(0);
    await makeDue();
    expect((await drain(w.a)).sent).toBe(1);
    [row] = await outbox();
    expect(row).toMatchObject({ status: 'sent', m_status: 'accepted' });
    const [log] = await logs();
    expect(log).toMatchObject({ kind: 'absence', student_id: absent, channel: 'wa_api', sent_by: null, phone: row.phone_e164, message: row.body });
    const [meta] = await metaMessages(w);
    expect(meta.body.template.name).toBe('ecms_absence_v1');
  });

  it('re-check: present again → skipped:student_not_absent (nothing sent, nothing logged)', async () => {
    const { sid, st } = await absentQueued();
    await save(sid, [{ studentId: st, status: 'present' }]);
    await makeDue();
    const d = await drain(w.a);
    expect(d.sent).toBe(0);
    const [row] = await outbox();
    expect(row).toMatchObject({ status: 'cancelled', last_error: 'skipped:student_not_absent', m_status: 'failed', error_title: 'skipped:student_not_absent' });
    expect(await logs()).toHaveLength(0);
    expect(await metaMessages(w)).toHaveLength(0);
  });

  it('re-check: covered by the same lesson in the sibling group → skipped', async () => {
    const { st } = await absentQueued();
    const other = await addSession(w.a, w.seedA.g2, { lessonNo: 3 });
    await save(other, [{ studentId: st, status: 'present' }]);
    await makeDue();
    await drain(w.a);
    expect((await outbox()).find((r) => r.idem_key.startsWith('auto:absence'))).toMatchObject({ status: 'cancelled', last_error: 'skipped:student_not_absent' });
    expect(await metaMessages(w)).toHaveLength(0);
  });

  it('re-check: the session cancelled / sent by hand / opted out / switched off / the number changed → skipped', async () => {
    const cases: [string, (x: { sid: number; st: number; row: any }) => Promise<unknown>, string][] = [
      ['cancelled', ({ sid }) => w.a.db.execute(sql`update class_sessions set state = 'cancelled' where id = ${sid}`), 'skipped:session_cancelled'],
      ['by hand', ({ sid, st, row }) => w.a.db.execute(sql`insert into reminder_log (kind, student_id, phone, message, ref, channel)
        values ('absence', ${st}, ${row.phone_e164}, 'wa.me', ${JSON.stringify({ sessionId: sid })}::jsonb, 'wa_link')`), 'skipped:already_sent'],
      ['opted out', ({ row }) => w.a.db.execute(sql`insert into wa_optouts (phone_e164, source) values (${row.phone_e164}, 'keyword')`), 'skipped:opted_out'],
      ['off', () => autoOn('auto_absence = false'), 'skipped:auto_off'],
      ['number', ({ st }) => w.a.db.execute(sql`update students set guardian_phone = '+201155555555' where id = ${st}`), 'skipped:number_changed'],
    ];
    for (const [label, change, reason] of cases) {
      await resetM2(w);
      const q = await absentQueued();
      await change(q);
      await makeDue();
      await drain(w.a);
      expect((await outbox())[0], label).toMatchObject({ status: 'cancelled', last_error: reason, error_title: reason });
      expect(await metaMessages(w), label).toHaveLength(0);
    }
  });

  it('nothing is queued while off, inactive or capped, for an old sheet, or when the message was already sent by hand', async () => {
    const sid = await addSession(w.a, w.seedA.g1);
    const st = await addStudent(w.a, { groupId: w.seedA.g1 });
    // the toggle on but WhatsApp not connected
    await autoOn('auto_absence = true');
    await save(sid, [{ studentId: st, status: 'absent' }]);
    expect(await outbox()).toHaveLength(0);
    await approveTemplates(w);
    await autoOn('auto_absence = false');
    await save(sid, [{ studentId: st, status: 'absent' }]);
    expect(await outbox()).toHaveLength(0);
    await autoOn('auto_absence = true, daily_cap = 0');
    await save(sid, [{ studentId: st, status: 'absent' }]);
    expect(await outbox()).toHaveLength(0);
    await autoOn('daily_cap = 1000');
    const old = await addSession(w.a, w.seedA.g1, { date: new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10) });
    await save(old, [{ studentId: st, status: 'absent' }]);
    expect(await outbox()).toHaveLength(0);
    await w.a.db.execute(sql`insert into reminder_log (kind, student_id, phone, message, ref, channel)
      select 'absence', id, guardian_phone, 'wa.me', ${JSON.stringify({ sessionId: sid })}::jsonb, 'wa_link' from students where id = ${st}`);
    await save(sid, [{ studentId: st, status: 'absent' }]);
    expect(await outbox()).toHaveLength(0);
  });

  it('guardians by default: no guardian mobile → nothing; auto_to_students → the student\'s own number', async () => {
    await approveTemplates(w);
    await autoOn('auto_absence = true');
    const sid = await addSession(w.a, w.seedA.g1);
    const st = await addStudent(w.a, { guardian: null, phone: '+201144444444', groupId: w.seedA.g1 });
    await save(sid, [{ studentId: st, status: 'absent' }]);
    expect(await outbox()).toHaveLength(0);
    await autoOn('auto_to_students = true');
    await save(sid, [{ studentId: st, status: 'absent' }]);
    expect(await outbox()).toEqual([expect.objectContaining({ phone_e164: '+201144444444', idem_key: `auto:absence:${sid}:${st}` })]);
  });

  it('billing_only: the queued sends are neither checked nor sent (M1 expires them after 24 h)', async () => {
    await absentQueued();
    await makeDue();
    const d = await drain(w.a, w.tenantA('billing_only'));
    expect(d).toMatchObject({ sent: 0, skipped: 'locked' });
    expect((await outbox())[0]).toMatchObject({ status: 'queued', last_error: null });
    expect(await logs()).toHaveLength(0);
    expect((await drain(w.a)).sent).toBe(1);
  });
});

describe.skipIf(!w.up)('automatic results and exams', () => {
  it('marks saved → the guardian\'s message after the delay; an edit pushes it and re-renders; the student\'s with auto_to_students; cleared marks → skipped', async () => {
    await approveTemplates(w);
    await autoOn('auto_results = true, auto_results_delay_min = 30');
    const sid = await addSession(w.a, w.seedA.g1);
    const st = await addStudent(w.a, { name: 'هالة فؤاد', phone: '+201133333333', groupId: w.seedA.g1 });
    await save(sid, [{ studentId: st, status: 'present', recitation: 8, homework: 6 }]);
    let rows = await outbox();
    expect(rows.map((r) => r.idem_key)).toEqual([`auto:result:${sid}:${st}`]);
    expect(rows[0].due_in).toBeGreaterThan(29 * 60);
    expect(params(rows[0].payload)).toMatchObject({ student: 'هالة فؤاد', recitation: '8 من 10', homework: '6 من 10' });
    // an edit while queued: the due time moves (debounce), the message carries the new marks
    await w.a.db.execute(sql`update wa_outbox set due_at = now() + interval '5 minutes'`);
    await inCenter(w.a, () => runInTx((tx) => saveStudentMarks(tx, sid, st, { recitation: 10 }, null)));
    rows = await outbox();
    expect(rows).toHaveLength(1);
    expect(rows[0].due_in).toBeGreaterThan(29 * 60);
    expect(params(rows[0].payload)).toMatchObject({ recitation: '10 من 10', homework: '6 من 10' });
    expect(rows[0].body).toContain('التسميع: 10 من 10');
    // the student's own message with auto_to_students
    await autoOn('auto_to_students = true');
    await inCenter(w.a, () => runInTx((tx) => saveStudentMarks(tx, sid, st, { homework: 7 }, null)));
    rows = await outbox();
    expect(rows.map((r) => r.idem_key)).toEqual([`auto:result:${sid}:${st}`, `auto:result_student:${sid}:${st}`]);
    expect(rows[1].phone_e164).toBe('+201133333333');
    await makeDue();
    expect((await drain(w.a)).sent).toBe(2);
    expect((await logs()).map((l) => l.kind)).toEqual(['result', 'result_student']);
    // marks cleared before a later send: skipped
    const sid2 = await addSession(w.a, w.seedA.g1);
    await save(sid2, [{ studentId: st, status: 'present', recitation: 5 }]);
    await inCenter(w.a, () => runInTx((tx) => saveStudentMarks(tx, sid2, st, { recitation: null }, null)));
    await makeDue();
    await drain(w.a);
    const later = (await outbox()).filter((r) => r.idem_key.includes(`:${sid2}:`));
    expect(later.map((r) => r.last_error)).toEqual(['skipped:no_marks', 'skipped:no_marks']);
  });

  it('publishing an exam queues each scored student (5 minutes); unpublished before → skipped:exam_not_published', async () => {
    await approveTemplates(w);
    await autoOn('auto_exams = true');
    const a = await addStudent(w.a, { name: 'نور حسام', groupId: w.seedA.g1 });
    const b = await addStudent(w.a, { groupId: w.seedA.g1 });
    const absentOne = await addStudent(w.a, { groupId: w.seedA.g1 });
    const [{ id: ex }] = await rowsOf(w.a, sql`insert into exams (group_id, title, exam_date, max_score) values (${w.seedA.g1}, 'اختبار الشهر', ${cairoToday()}::date, 20) returning id`);
    await w.a.db.execute(sql`insert into exam_results (exam_id, student_id, score, absent) values (${ex}, ${a}, 17, false), (${ex}, ${b}, 12, false), (${ex}, ${absentOne}, null, true)`);
    await publish(ex);
    let rows = await outbox();
    expect(rows.map((r) => r.idem_key)).toEqual([`auto:exam:${ex}:${a}`, `auto:exam:${ex}:${b}`]);
    expect(rows[0].due_in).toBeGreaterThan(4 * 60);
    expect(rows[0].due_in).toBeLessThanOrEqual(5 * 60);
    expect(params(rows[0].payload)).toMatchObject({ student: 'نور حسام', score: '17', max: '20', exam: 'اختبار الشهر' });
    // published again: nothing new
    await publish(ex, false);
    await publish(ex);
    expect(await outbox()).toHaveLength(2);
    await publish(ex, false);
    await makeDue();
    await drain(w.a);
    rows = await outbox();
    expect(rows.map((r) => r.last_error)).toEqual(['skipped:exam_not_published', 'skipped:exam_not_published']);
    expect(await metaMessages(w)).toHaveLength(0);
  });
});
