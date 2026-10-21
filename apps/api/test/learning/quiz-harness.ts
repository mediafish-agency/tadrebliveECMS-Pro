/**
 * The quiz specs' helpers (L-Q1), on top of authoring-harness.ts: a group of teacher A with the world's student
 * enrolled (for «الاختبارات»), questions and quizzes made through the API, a published course whose quiz lesson opens a
 * quiz to every student (an `all_students` rule), and the learner's portal session with its study scope.
 */
import { sql } from 'drizzle-orm';
import type { LearnApp, LearnWorld } from './authoring-harness.js';
import { doc } from './authoring-harness.js';

/** A group of teacher A (subject / grade of the world) with `studentIds` enrolled today. */
export async function groupWith(world: LearnWorld, code: string, studentIds: number[], teacherId = world.teacherA): Promise<number> {
  const plan = ((await world.db.execute(sql`select id from payment_plans order by id limit 1`)).rows[0] as { id: number } | undefined)?.id
    ?? ((await world.db.execute(sql`insert into payment_plans (name_ar, name_en, type, amount) values ('اشتراك شهري', 'Monthly', 'monthly', 300) returning id`)).rows[0] as { id: number }).id;
  const g = ((await world.db.execute(sql`
    insert into groups (code, name, subject_id, teacher_id, grade_id, start_date, default_plan_id)
    values (${code}, ${`مجموعة ${code}`}, ${world.subjectId}, ${teacherId}, ${world.gradeId}, current_date - 30, ${plan}) returning id`)).rows[0] as { id: number }).id;
  for (const s of studentIds) await world.db.execute(sql`insert into enrollments (student_id, group_id, state, start_date) values (${s}, ${g}, 'active', current_date - 30)`);
  return g;
}

/** A student of the center (active). */
export async function student(world: LearnWorld, code: string, name: string): Promise<number> {
  return ((await world.db.execute(sql`insert into students (code, name_ar) values (${code}, ${name}) returning id`)).rows[0] as { id: number }).id;
}

export interface QOpts {
  type?: 'mcq_single' | 'mcq_multi' | 'true_false';
  stem?: string;
  correct?: string[];
  value?: boolean;
  points?: number;
  choices?: number;
  tags?: string[];
  difficulty?: number;
  latex?: string;
  explanation?: string;
}

/** A question through POST questions → its id. */
export async function question(h: LearnApp, token: Promise<string>, bankId: number, o: QOpts = {}): Promise<number> {
  const type = o.type ?? 'mcq_single';
  const n = o.choices ?? 4;
  const r = await h.call('POST', '/api/learning/questions', {
    token, body: {
      bankId, type, stem: doc(o.stem ?? `سؤال ${Math.random().toString(36).slice(2, 8)}`, o.latex ? { latex: o.latex } : {}),
      choices: type === 'true_false' ? [] : Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, doc: doc(`اختيار ${i + 1}`), pinned: false })),
      answer: type === 'true_false' ? { value: o.value ?? true } : { correct: o.correct ?? ['c2'] },
      explanation: o.explanation ? doc(o.explanation) : null, points: o.points ?? 1, tags: o.tags ?? [], difficulty: o.difficulty ?? null,
    },
  });
  if (r.status !== 201) throw new Error(`question: ${r.status} ${r.text}`);
  return r.body.question.id as number;
}

/** A published course (visibility portal) with one unit and a quiz lesson for `quizId`, open to all students. */
export async function courseWithQuiz(h: LearnApp, token: Promise<string>, world: LearnWorld, quizId: number, o: { sequentialAfterText?: boolean } = {}): Promise<{ courseId: number; unitId: number; lessonId: number; textLessonId: number | null }> {
  const c = await h.call('POST', '/api/learning/courses', { token, body: { title: { ar: 'مقرر الاختبارات', en: '' }, visibility: 'portal' } });
  const u = await h.call('POST', `/api/learning/courses/${c.body.id}/units`, { token, body: { title: { ar: 'الوحدة', en: '' } } });
  let textLessonId: number | null = null;
  if (o.sequentialAfterText) {
    const t = await h.call('POST', `/api/learning/units/${u.body.id}/lessons`, { token, body: { kind: 'text', title: { ar: 'درس تمهيدي', en: '' } } });
    await h.call('POST', `/api/learning/lessons/${t.body.id}/publish`, { token });
    textLessonId = t.body.id;
  }
  const l = await h.call('POST', `/api/learning/units/${u.body.id}/lessons`, { token, body: { kind: 'quiz', title: { ar: 'الاختبار', en: '' }, quizId } });
  const lp = await h.call('POST', `/api/learning/lessons/${l.body.id}/publish`, { token });
  if (lp.status !== 200) throw new Error(`lesson publish: ${lp.text}`);
  if (o.sequentialAfterText) {
    const dto = (await h.call('GET', `/api/learning/courses/${c.body.id}`, { token })).body;
    await h.call('PATCH', `/api/learning/courses/${c.body.id}`, { token, body: { rowVersion: dto.rowVersion, settings: { sequential: true } } });
  }
  const cp = await h.call('POST', `/api/learning/courses/${c.body.id}/publish`, { token });
  if (cp.status !== 200) throw new Error(`course publish: ${cp.text}`);
  await world.db.execute(sql`insert into lrn_access_rules (course_id, kind) values (${c.body.id}, 'all_students')`);
  return { courseId: c.body.id, unitId: u.body.id, lessonId: l.body.id, textLessonId };
}

/** A quiz through POST quizzes (+ publish) → its id. */
export async function quiz(h: LearnApp, token: Promise<string>, body: Record<string, unknown>, o: { publish?: boolean } = { publish: true }): Promise<number> {
  const r = await h.call('POST', '/api/learning/quizzes', { token, body: { title: { ar: 'اختبار الوحدة الأولى', en: 'Unit 1 quiz' }, ...body } });
  if (r.status !== 201) throw new Error(`quiz: ${r.status} ${r.text}`);
  if (o.publish) {
    const p = await h.call('POST', `/api/learning/quizzes/${r.body.id}/publish`, { token });
    if (p.status !== 200) throw new Error(`quiz publish: ${p.status} ${p.text}`);
  }
  return r.body.id as number;
}
