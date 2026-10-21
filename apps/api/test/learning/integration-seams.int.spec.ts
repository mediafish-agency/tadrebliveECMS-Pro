/**
 * Phase 9 integration (p9-int, L-Q; docs/CONTRACTS.md «Phase 9 — integration» items 4 and 6): the seams that were
 * OPTIONAL on the work packages' own branches are the REAL providers once every module is in one graph (the learning
 * world's app: TenancyModule + AuthModule + PortalModule + LearningModule):
 *   - LIMITS_RESOLVER (L-A1's LimitsModule) is what L-A3's STORAGE_QUOTA and media service hold — a plan's
 *     learningStorageBytes refuses an upload the fallback (the center's own value, else the 5 GiB default) would allow;
 *   - COURSE_ACCESS (L-A1's LearningSettingsModule) is what L-Q1's attempts service holds — the quiz's access check
 *     goes through it (a spy sees the call; the service saying «no» closes the quiz, whatever the SQL says);
 *   - LEARNING_STORE (L-A3) is what L-A4's learner controller holds (learner.int.spec.ts follows a PDF link to its bytes).
 * The fallbacks stay in the code (the plan does not remove them), documented as unused in this graph.
 */
import { addCourse, addRule, addStudent, codeIdentity, openLearningWorld, platformDb, sql } from './access-world.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LEARN_PATHS } from '@ecms/shared';
import { CourseAccessService } from '../../src/learning/access/course-access.service.js';
import { COURSE_ACCESS, LEARNING_STORE, LIMITS_RESOLVER, STORAGE_QUOTA, type CourseAccess, type LimitsResolver } from '../../src/learning/contracts.js';
import { learningStoreProxy } from '../../src/core/storage/learn-store.js';
import { LimitsService } from '../../src/core/limits/limits.service.js';
import { LearningLearnerController } from '../../src/learning/learner/learner.controller.js';
import { LearningMediaService } from '../../src/learning/media/media.service.js';
import { LearningStorageQuota } from '../../src/learning/media/storage-quota.js';
import { LearningAttemptsService } from '../../src/learning/quiz/attempts.service.js';

const w = await openLearningWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

/** A provider's injected (private) field. */
const field = <T>(x: object, k: string): T => (x as Record<string, T>)[k] as T;

describe.skipIf(!w.up)('the seams are the real providers in one graph', () => {
  it('STORAGE_QUOTA, the media service and the attempts service hold L-A1\'s providers; the learner controller L-A3\'s store', () => {
    const limits = w.app.get<LimitsResolver>(LIMITS_RESOLVER, { strict: false });
    const access = w.app.get<CourseAccess>(COURSE_ACCESS, { strict: false });
    expect(limits).toBeInstanceOf(LimitsService);
    expect(access).toBeInstanceOf(CourseAccessService);
    expect(field(w.app.get(LearningStorageQuota, { strict: false }), 'limits')).toBe(limits);
    expect(w.app.get(STORAGE_QUOTA, { strict: false })).toBe(w.app.get(LearningStorageQuota, { strict: false }));
    expect(field(w.app.get(LearningMediaService, { strict: false }), 'limits')).toBe(limits);
    expect(field(w.app.get(LearningAttemptsService, { strict: false }), 'access')).toBe(access);
    expect(w.app.get(LEARNING_STORE, { strict: false })).toBe(learningStoreProxy);
    expect(field(w.app.get(LearningLearnerController, { strict: false }), 'store')).toBe(learningStoreProxy);
    expect(field(w.app.get(LearningLearnerController, { strict: false }), 'access')).toBe(access);
  });
});

describe.skipIf(!w.up)('LIMITS_RESOLVER decides the learning storage quota (a plan\'s value)', () => {
  let plan = 0;
  beforeAll(async () => {
    if (!w.up) return;
    plan = ((await platformDb().execute(sql`insert into plans (code, name, limits) values ('lqseams', '{"ar":"باقة","en":"Plan"}'::jsonb, '{"learningStorageBytes": 1000}'::jsonb) returning id`)).rows[0] as { id: number }).id;
  });
  afterAll(async () => {
    if (!w.up) return;
    await platformDb().execute(sql`delete from subscriptions where tenant_id = ${w.c1.tenant.id}`);
    await platformDb().execute(sql`delete from plans where id = ${plan}`);
    w.app.get<LimitsResolver>(LIMITS_RESOLVER, { strict: false }).bump(w.c1.tenant.id);
  });

  it('the active plan\'s 1000 bytes refuse a 2000-byte PDF (409 learn_quota_exceeded {limit: 1000}); without the plan it starts', async () => {
    const owner = await w.staff('owner');
    const body = { kind: 'pdf', name: 'مذكرة الفصل.pdf', bytes: 2000, mime: 'application/pdf' };
    await platformDb().execute(sql`delete from subscriptions where tenant_id = ${w.c1.tenant.id}`);
    await platformDb().execute(sql`insert into subscriptions (tenant_id, plan_id, billing_mode, state) values (${w.c1.tenant.id}, ${plan}, 'free', 'active')`);
    w.app.get<LimitsResolver>(LIMITS_RESOLVER, { strict: false }).bump(w.c1.tenant.id);
    const refused = await w.call<{ code: string; details: { limit: number } }>('POST', '/api/learning/uploads', { token: owner, body });
    expect(refused.status).toBe(409);
    expect(refused.body).toMatchObject({ code: 'learn_quota_exceeded', details: { limit: 1000 } });
    // the fallback would have read the center's own value, else the default (5 GiB): the upload starts once the plan goes
    await platformDb().execute(sql`delete from subscriptions where tenant_id = ${w.c1.tenant.id}`);
    w.app.get<LimitsResolver>(LIMITS_RESOLVER, { strict: false }).bump(w.c1.tenant.id);
    const started = await w.call<{ mediaId: number }>('POST', '/api/learning/uploads', { token: owner, body });
    expect(started.status).toBe(200);
    await w.c1.db.execute(sql`delete from lrn_media where id = ${started.body.mediaId}`);
  });
});

describe.skipIf(!w.up)('COURSE_ACCESS decides who reaches a quiz (L-Q1 through L-A1\'s service)', () => {
  it('the attempts service asks the injected CourseAccessService; its «no» closes the quiz (403 learn_no_access)', async () => {
    const c = w.c1;
    const teacher = await w.staff('teacherA');
    const bank = await w.call<{ id: number }>('POST', '/api/learning/banks', { token: teacher, body: { title: { ar: 'بنك الدمج', en: '' } } });
    const para = (text: string) => ({ type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
    const q = await w.call<{ question: { id: number } }>('POST', '/api/learning/questions', {
      token: teacher, body: {
        bankId: bank.body.id, type: 'mcq_single', stem: para('ما وحدة قياس الشغل؟'), points: 1, answer: { correct: ['c1'] },
        choices: [1, 2, 3].map((i) => ({ id: `c${i}`, doc: para(`اختيار ${i}`), pinned: false })), explanation: null, tags: [], difficulty: null,
      },
    });
    expect(q.status).toBe(201);
    const quiz = await w.call<{ id: number }>('POST', '/api/learning/quizzes', { token: teacher, body: { title: { ar: 'اختبار الدمج', en: '' }, items: [{ kind: 'question', questionId: q.body.question.id }] } });
    expect((await w.call('POST', `/api/learning/quizzes/${quiz.body.id}/publish`, { token: teacher })).status).toBe(200);
    const course = await addCourse(c, { units: 1, lessonsPerUnit: 0 });
    await c.db.execute(sql`insert into lrn_lessons (course_id, unit_id, kind, title, status, sort, quiz_id)
      values (${course.id}, ${course.units[0]}, 'quiz', '{"ar":"الاختبار","en":"Quiz"}'::jsonb, 'published', 0, ${quiz.body.id})`);
    await addRule(c, course.id, { kind: 'all_students' });
    const sid = await addStudent(c, { name: 'منة الله' });
    const token = await w.portal(await codeIdentity(c, sid));
    const access = w.app.get<CourseAccess>(COURSE_ACCESS, { strict: false });
    const spy = vi.spyOn(access, 'canStudyUnit');
    try {
      const intro = await w.call('GET', LEARN_PATHS.student(sid).quiz(quiz.body.id), { token });
      expect(intro.status).toBe(200);
      expect(spy).toHaveBeenCalledWith(expect.anything(), sid, course.id, course.units[0]);
      // the SQL says yes (an all_students rule); the injected service says no → closed
      spy.mockResolvedValue(false);
      expect((await w.call('GET', LEARN_PATHS.student(sid).quiz(quiz.body.id), { token })).body).toMatchObject({ code: 'learn_no_access' });
    } finally {
      spy.mockRestore();
    }
  });
});
