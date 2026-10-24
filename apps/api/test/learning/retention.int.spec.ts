/**
 * L-A1 — «التعلّم»'s retention boundaries (learning/retention/retention.ts; docs/PHASE9-LMS-PLAN.md §10.3, R40–R45) on
 * a real center database: each rule deletes what is past its period and keeps what is just inside it; R42 goes by the
 * student's LAST activity (an old progress row stays while the student has a recent attempt); R45 deletes this center's
 * platform usage rows only; bounded batches leave the rest for the next run (`done: false`); a second run deletes
 * nothing; a registered step (R44's owners) runs after them, and a failing table does not stop the others.
 */
import { addCourse, addStudent, openLearningWorld, platformDb, sql, type Center } from './access-world.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LEARNING_RETENTION, purgeLearningData, registerLearningRetentionStep } from '../../src/learning/retention/retention.js';

const w = await openLearningWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const NOW = new Date('2026-10-21T09:00:00Z');
const DAY = 86_400_000;
const ago = (days: number, minutes = 0) => new Date(NOW.getTime() - days * DAY - minutes * 60_000).toISOString();
const monthsAgo = (m: number, days = 0) => {
  const d = new Date(NOW.getTime());
  d.setUTCMonth(d.getUTCMonth() - m);
  return new Date(d.getTime() - days * DAY).toISOString();
};
const count = async (c: Center, table: string, where = sql`true`) => Number(((await c.db.execute(sql`select count(*)::int as n from ${sql.raw(table)} where ${where}`)).rows[0] as { n: number }).n);

let c: Center;
let lesson = 0;
let course = 0;
let quiz = 0;
let publication = 0;
beforeAll(async () => {
  if (!w.up) return;
  c = w.c1;
  const k = await addCourse(c);
  course = k.id;
  lesson = k.lessons[0]![0]!;
  quiz = ((await c.db.execute(sql`insert into lrn_quizzes (course_id, title, status) values (${course}, '{"ar":"اختبار","en":"Quiz"}'::jsonb, 'published') returning id`)).rows[0] as { id: number }).id;
  publication = ((await c.db.execute(sql`insert into lrn_quiz_publications (quiz_id, version_no, items, total_points, settings) values (${quiz}, 1, '[]'::jsonb, 10, '{}'::jsonb) returning id`)).rows[0] as { id: number }).id;
});

const attempt = (student: number, started: string, submitted: string | null, no = 1) => c.db.execute(sql`
  insert into lrn_attempts (quiz_id, publication_id, student_id, attempt_no, seed, layout, started_at, submitted_at, status)
  values (${quiz}, ${publication}, ${student}, ${no}, 1, '[]'::jsonb, ${started}::timestamptz, ${submitted}::timestamptz, ${submitted ? 'submitted' : 'in_progress'})`);
const progress = (student: number, last: string) => c.db.execute(sql`
  insert into lrn_progress (student_id, lesson_id, course_id, first_at, last_at) values (${student}, ${lesson}, ${course}, ${last}::timestamptz, ${last}::timestamptz)`);

describe.skipIf(!w.up)('R40–R45 boundaries', () => {
  it('each rule deletes past its period and keeps what is just inside', async () => {
    const s = await addStudent(c);
    const session = (started: string) => c.db.execute(sql`insert into lrn_play_sessions (id, student_id, client, started_at) values (gen_random_uuid(), ${s}, 'mse', ${started}::timestamptz)`);
    await session(ago(LEARNING_RETENTION.playSessionDays, 1));
    await session(ago(LEARNING_RETENTION.playSessionDays - 1));
    const event = (at: string) => c.db.execute(sql`insert into lrn_security_events (student_id, kind, at) values (${s}, 'takeover', ${at}::timestamptz)`);
    await event(ago(LEARNING_RETENTION.securityEventDays, 1));
    await event(ago(LEARNING_RETENTION.securityEventDays - 1));
    const device = (ref: string, released: string | null, lastSeen: string) => c.db.execute(sql`
      insert into lrn_devices (student_id, kind, ref_hash, released_at, last_seen) values (${s}, 'web', ${ref}, ${released}::timestamptz, ${lastSeen}::timestamptz)`);
    await device('released-old', ago(LEARNING_RETENTION.releasedDeviceDays, 1), ago(40));
    await device('released-new', ago(LEARNING_RETENTION.releasedDeviceDays - 1), ago(40));
    await device('idle-old', null, monthsAgo(LEARNING_RETENTION.idleDeviceMonths, 1));
    await device('idle-new', null, monthsAgo(LEARNING_RETENTION.idleDeviceMonths - 1));
    // R42: stale (everything old), active (an old progress row but a recent attempt), recent
    const stale = await addStudent(c);
    await progress(stale, monthsAgo(36, 1));
    await attempt(stale, monthsAgo(37), monthsAgo(37));
    const active = await addStudent(c);
    await progress(active, monthsAgo(40));
    await attempt(active, monthsAgo(35), monthsAgo(35));
    const inProgressOld = await addStudent(c);
    await attempt(inProgressOld, monthsAgo(36, 2), null);
    // R45: this center's rows past 400 days go, the others stay
    const day = (d: number) => new Date(NOW.getTime() - d * DAY).toISOString().slice(0, 10);
    await platformDb().execute(sql`insert into learning_usage_daily (tenant_id, day) values
      (${c.tenant.id}, ${day(LEARNING_RETENTION.usageDays + 1)}::date), (${c.tenant.id}, ${day(LEARNING_RETENTION.usageDays - 1)}::date),
      (${w.c2.tenant.id}, ${day(LEARNING_RETENTION.usageDays + 5)}::date)`);

    const r = await purgeLearningData(c.db, c.tenant, NOW);
    // `lrnFiles`: L-A3's R44, registered at the app's start as a step of this pass (p9-int); `lrnVideo`: V1's (Phase 9b) — nothing to purge here;
    // `lrnVideoUpkeep`: the second Phase 10 review's daily upkeep (F2: never-probed sources alerted, older attempts purged — counts nothing)
    expect(r).toEqual({ playSessions: 1, securityEvents: 1, learnerData: 3, devices: 2, usage: 1, extra: { lrnFiles: 0, lrnVideo: 0, lrnVideoUpkeep: 0 }, done: true });
    expect(await count(c, 'lrn_play_sessions')).toBe(1);
    expect(await count(c, 'lrn_security_events')).toBe(1);
    expect(((await c.db.execute(sql`select ref_hash from lrn_devices where student_id = ${s} order by ref_hash`)).rows as { ref_hash: string }[]).map((x) => x.ref_hash)).toEqual(['idle-new', 'released-new']);
    expect([await count(c, 'lrn_progress', sql`student_id = ${stale}`), await count(c, 'lrn_attempts', sql`student_id = ${stale}`)]).toEqual([0, 0]);
    expect([await count(c, 'lrn_progress', sql`student_id = ${active}`), await count(c, 'lrn_attempts', sql`student_id = ${active}`)]).toEqual([1, 1]);
    expect(await count(c, 'lrn_attempts', sql`student_id = ${inProgressOld}`)).toBe(0);
    // the students themselves stay
    expect(await count(c, 'students', sql`id in (${stale}, ${active}, ${inProgressOld})`)).toBe(3);
    const usage = (await platformDb().execute(sql`select tenant_id as t from learning_usage_daily order by tenant_id`)).rows as { t: number }[];
    expect(usage.map((u) => u.t)).toEqual([c.tenant.id, w.c2.tenant.id]);
    // idempotent
    expect(await purgeLearningData(c.db, c.tenant, NOW)).toEqual({ playSessions: 0, securityEvents: 0, learnerData: 0, devices: 0, usage: 0, extra: { lrnFiles: 0, lrnVideo: 0, lrnVideoUpkeep: 0 }, done: true });
  });

  it('bounded: batches leave the rest for the next run', async () => {
    const s = await addStudent(c);
    for (let i = 0; i < 5; i++) await c.db.execute(sql`insert into lrn_security_events (student_id, kind, at) values (${s}, 'velocity', ${ago(200 + i)}::timestamptz)`);
    const first = await purgeLearningData(c.db, c.tenant, NOW, { batchSize: 2, maxBatches: 1 });
    expect(first).toMatchObject({ securityEvents: 2, done: false });
    const second = await purgeLearningData(c.db, c.tenant, NOW, { batchSize: 2, maxBatches: 5 });
    expect(second).toMatchObject({ securityEvents: 3, done: true });
    // the time budget
    expect((await purgeLearningData(c.db, c.tenant, NOW, { budgetMs: 0 })).done).toBe(false);
  });

  it('a registered step (R44\'s owners) runs after them; a failing one is named and the others still run', async () => {
    const seen: number[] = [];
    registerLearningRetentionStep({ name: 'lw-files', batch: async (_conn, t) => { seen.push(t.id); return 0; } });
    registerLearningRetentionStep({ name: 'lw-broken', batch: async () => { throw new Error('bucket down'); } });
    const s = await addStudent(c);
    await c.db.execute(sql`insert into lrn_play_sessions (id, student_id, client, started_at) values (gen_random_uuid(), ${s}, 'mse', ${ago(100)}::timestamptz)`);
    await expect(purgeLearningData(c.db, c.tenant, NOW)).rejects.toThrow(/learning retention: lw-broken: bucket down/);
    expect(seen).toEqual([c.tenant.id]);
    expect(await count(c, 'lrn_play_sessions', sql`student_id = ${s}`)).toBe(0);
  });
});
