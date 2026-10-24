/**
 * Phase 11 (W2, docs/PHASE11-PLAN.md «W2: help»): the little the help pictures of «التعلّم» need beyond Phase 10's world
 * (scripts/showcase/learning.ts), through the same HTTP API the staff and the learners use:
 *  - the question types of Phase 9b in the physics bank: «اختيار من متعدد (أكثر من إجابة)», «ترتيب», «إجابة قصيرة»,
 *    «سؤال مقالي» (help 24's bank, its essay grading);
 *  - a unit 2 quiz with them, published, that the five learners submit — so «التصحيح» lists essays waiting for the
 *    teacher, and «المحاولات» and «تحليل الأسئلة» have answers that differ;
 *  - a physics student of their own (not a learner of another shot) with a PIN, who starts the lecture on two devices
 *    and is refused on a third: «الأجهزة» on the student's tab and a protection alert in «تنبيهات الحماية» (help 23).
 * Facts in .tmp/showcase/help-extras.json (e2e/showcase/shots/help-c.ts). Every name and answer is fictitious.
 *
 *   npx tsx scripts/showcase/help-extras.ts      on a seeded stack (seed.ts calls it too, inside its «التعلّم» step)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { request as pwRequest } from '@playwright/test';
import {
  API, LEARNING_PATHS, LEARNING_PRIVACY_NOTICE, LEARN_PATHS, LEARN_SIGN_IN_PATHS, PORTAL_PRIVACY_NOTICE,
  type AttemptView, type LrnCredentialIssued, type LrnDoc, type LrnLessonDto, type LrnQuestionSaveResponse, type LrnQuizDto, type PortalAuthResponse,
} from '@ecms/shared';
import { Api } from '../../e2e/helpers/door.js';
import { CENTER_URL, OUT, STAFF_PASSWORD, type SeedFacts } from '../../e2e/showcase/lib/world.js';

export interface HelpExtrasFacts {
  /** «اختبار الوحدة الثانية: توصيل المقاومات» (an essay among its questions) */
  essayQuiz: number;
  /** the physics student who played the lecture on two devices and was refused on a third */
  deviceStudent: number;
}
export const HELP_EXTRAS_FILE = resolve(OUT, 'help-extras.json');

const l = (ar: string, en: string) => ({ ar, en });
const doc = (...paras: string[]): LrnDoc => ({ type: 'doc', schemaVersion: 1, content: paras.map((p) => ({ type: 'paragraph', content: [{ type: 'text', text: p }] })) } as unknown as LrnDoc);

/** The learner's own portal API: signed in with the student code and PIN (a new browser: a new device for the API). */
async function learner(code: string, pin: string, userAgent: string) {
  const ctx = await pwRequest.newContext({ baseURL: CENTER_URL, userAgent, extraHTTPHeaders: { 'X-ECMS': '1', Origin: CENTER_URL, 'Accept-Language': 'ar' } });
  const res = await ctx.post(LEARN_SIGN_IN_PATHS.code, { data: { code, pin, lang: 'ar' } });
  if (!res.ok()) throw new Error(`learner sign-in ${code}: ${res.status()} ${await res.text()}`);
  const auth = (await res.json()) as PortalAuthResponse;
  const headers = { Authorization: `Bearer ${auth.accessToken}` };
  const call = async <T>(method: 'GET' | 'POST' | 'PUT', path: string, data?: unknown, ok = true): Promise<{ status: number; body: T }> => {
    const r = await ctx.fetch(path, { method, data, headers });
    if (ok && !r.ok()) throw new Error(`${method} ${path} → ${r.status()} ${await r.text()}`);
    return { status: r.status(), body: (r.status() === 204 ? null : await r.json().catch(() => null)) as T };
  };
  return { ctx, call };
}

const UA = {
  android: 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
} as const;

export async function seedHelpExtras(owner: Api, facts: SeedFacts): Promise<HelpExtrasFacts> {
  const f = facts.learning;
  if (!f) throw new Error('help extras: no «التعلّم» facts (scripts/showcase/learning.ts runs first)');
  const course = { gradeId: facts.grades['sec3'], subjectId: facts.subjects['physics'], unitLabel: 'الوحدة الثانية', difficulty: 2 };

  /* the Phase 9b question types, in the physics bank */
  const question = async (body: Record<string, unknown>) =>
    (await owner.post<LrnQuestionSaveResponse>(LEARNING_PATHS.questions, { bankId: f.bankId, explanation: null, ...course, ...body })).question.id;
  const multi = await question({
    type: 'mcq_multi', points: 2, stem: doc('أي العبارات الآتية صحيحة في التوصيل على التوالي؟ (اختر كل الإجابات الصحيحة)'),
    choices: [['c1', 'يمر في المقاومات التيار نفسه.'], ['c2', 'المقاومة المكافئة مجموع المقاومات.'], ['c3', 'يتساوى فرق الجهد على كل المقاومات.'], ['c4', 'المقاومة المكافئة أصغر من أصغر مقاومة.']]
      .map(([id, text]) => ({ id, doc: doc(text!) })),
    answer: { correct: ['c1', 'c2'] },
  });
  const order = await question({
    type: 'ordering', points: 2, stem: doc('رتّب خطوات قياس مقاومة موصل عمليًا:'),
    choices: [['c1', 'صل الأميتر على التوالي مع المقاومة.'], ['c2', 'صل الفولتميتر على التوازي معها.'], ['c3', 'سجّل قراءتي الأميتر والفولتميتر.'], ['c4', 'اقسم قراءة الفولتميتر على قراءة الأميتر.']]
      .map(([id, text]) => ({ id, doc: doc(text!) })),
    answer: { order: ['c1', 'c2', 'c3', 'c4'] },
  });
  const short = await question({
    type: 'short_text', points: 1, stem: doc('ما اسم وحدة قياس المقاومة الكهربية؟'), choices: [],
    answer: { texts: ['الأوم', 'أوم'], match: 'normalized' },
  });
  const essay = await question({
    type: 'essay', points: 4, stem: doc('اشرح لماذا تكون المقاومة المكافئة لمقاومات متصلة على التوازي أصغر من أصغر مقاومة فيها.'), choices: [],
    answer: { manual: true, guide: doc('درجتان: تعدد مسارات التيار. درجتان: مقلوب المقاومة المكافئة مجموع المقلوبات.') },
  });

  /* the unit 2 quiz, a lesson of its own */
  const quiz = await owner.post<LrnQuizDto>(LEARNING_PATHS.quizzes, {
    title: l('اختبار الوحدة الثانية: توصيل المقاومات', 'Unit 2 quiz: connecting resistors'), courseId: f.courses.physics,
    instructions: doc('أجب عن الأسئلة الأربعة. يصحح المدرس السؤال المقالي بعد التسليم.'),
    items: [multi, order, short, essay].map((questionId) => ({ kind: 'question', questionId })),
    settings: { attempts: 1, review: 'score', shuffleItems: false, shuffleChoices: false, timeLimitSec: 900 },
  });
  await owner.post(LEARNING_PATHS.quizPublish(quiz.id), {});
  const lesson = await owner.post<LrnLessonDto>(LEARNING_PATHS.unitLessons(f.units['u2']!), { kind: 'quiz', title: l('اختبار الوحدة الثانية', 'Unit 2 quiz'), quizId: quiz.id });
  await owner.post(LEARNING_PATHS.lessonPublish(lesson.id), {});

  /* the five learners take it: answers that differ (the analysis), an essay each (the grading queue) */
  const essays = [
    'لأن التيار يجد أكثر من مسار، فكلما زادت المسارات قلت المقاومة الكلية.',
    'لأن مقلوب المقاومة المكافئة يساوي مجموع مقلوبات المقاومات، فيكون أكبر من مقلوب أي مقاومة.',
    'كل مقاومة جديدة على التوازي تضيف مسارًا للتيار، فتزداد شدة التيار الكلية عند فرق الجهد نفسه.',
    'لأن المقاومات على التوازي يتساوى فرق الجهد عليها.',
    'لأن التيار ينقسم بين المقاومات، ومقلوب المقاومة المكافئة مجموع المقلوبات.',
  ];
  const answers = [
    [{ choices: ['c1', 'c2'] }, { order: ['c1', 'c2', 'c3', 'c4'] }, { text: 'الأوم' }],
    [{ choices: ['c1', 'c2'] }, { order: ['c2', 'c1', 'c3', 'c4'] }, { text: 'أوم' }],
    [{ choices: ['c1'] }, { order: ['c1', 'c2', 'c3', 'c4'] }, { text: 'الفولت' }],
    [{ choices: ['c1', 'c3'] }, { order: ['c1', 'c3', 'c2', 'c4'] }, { text: 'الأوم' }],
    [{ choices: ['c1', 'c2'] }, { order: ['c1', 'c2', 'c4', 'c3'] }, { text: 'الأمبير' }],
  ];
  const roles = ['learn.ar-phone', 'learn.en-phone', 'learn.ar-desk', 'learn.en-desk', 'learn.clip'];
  for (const [n, role] of roles.entries()) {
    const who = f.learners[role];
    if (!who) continue;
    const me = await learner(who.code, who.pin, UA.android);
    try {
      const s = LEARN_PATHS.student(who.studentId);
      const a = (await me.call<AttemptView>('POST', s.attempts(quiz.id))).body;
      const responses = [...answers[n]!, { doc: doc(essays[n]!) }];
      await me.call('PUT', s.answers(a.attemptId), { answers: a.items.map((it, i) => ({ item: it.itemNo, response: responses[i] ?? null })) });
      await me.call('POST', s.submit(a.attemptId));
    } finally {
      await me.ctx.dispose();
    }
  }

  /* a physics student of their own: a PIN, the lecture on two devices, refused on a third — one already checked in today
     (never a self check-in actor of the kiosk shots, who are the group's students not marked yet: seed.ts `runners`) */
  const reserved = new Set<number>([...Object.values(facts.students), ...Object.values(f.learners).map((x) => x.studentId), 30, 31, 32, 33]);
  const sheet = await owner.get<{ rows: { studentId: number; guest: boolean; status: string | null }[] }>(API.attendance.sheet(facts.today['phys12']!));
  const deviceStudent = sheet.rows.filter((r) => !r.guest && (r.status === 'present' || r.status === 'late')).map((r) => r.studentId).reverse().find((id) => !reserved.has(id));
  if (!deviceStudent) throw new Error('help extras: no physics student left for the devices');
  const cred = await owner.post<LrnCredentialIssued>(LEARNING_PATHS.studentCredential(deviceStudent), {});
  for (const [n, ua] of [UA.android, UA.windows, UA.iphone].entries()) {
    const me = await learner(cred.code, cred.pin, ua);
    try {
      if (n === 0) {
        await me.call('POST', API.portal.notice, { version: PORTAL_PRIVACY_NOTICE.version });
        await me.call('POST', LEARN_PATHS.notice, { version: LEARNING_PRIVACY_NOTICE.version });
      }
      const r = await me.call('POST', LEARN_PATHS.student(deviceStudent).play(f.lessons.lecture), { client: 'mse' }, false);
      // the third device is refused (learn_device_limit, 409): the protection alert of a device over the limit
      if (n < 2 ? r.status >= 300 : r.status !== 409) throw new Error(`help extras: play on device ${n + 1} → ${r.status} ${JSON.stringify(r.body).slice(0, 200)}`);
    } finally {
      await me.ctx.dispose();
    }
  }

  const out: HelpExtrasFacts = { essayQuiz: quiz.id, deviceStudent };
  writeFileSync(HELP_EXTRAS_FILE, JSON.stringify(out, null, 2));
  return out;
}

/** on a seeded stack: the extras alone */
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const facts = JSON.parse(readFileSync(resolve(OUT, 'seed.json'), 'utf8')) as SeedFacts;
  const owner = await Api.login(CENTER_URL, facts.users.owner.login, STAFF_PASSWORD);
  console.log(JSON.stringify(await seedHelpExtras(owner, facts)));
}
