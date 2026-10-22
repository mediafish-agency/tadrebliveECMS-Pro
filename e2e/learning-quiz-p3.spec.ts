/**
 * Phase 9b quiz2 (L-T + Q2) on the real API and the SPA (the `chromium` project, `ng serve`):
 *   1. AUTHORING — the question editor writes each P3 type: a number with its tolerance and units, accepted short
 *      answers, a cloze whose blanks are inserted with the editor's «فراغ», matching's two columns and pairs, ordering in
 *      the right order, an essay with its grading guide;
 *   2. TAKING → GRADING → REVIEW — the quiz builder warns about «إجاباته صحيحة أم خطأ» with several attempts; the student
 *      (code + PIN) answers the six types BY PLACE in the portal at 390 px — every learner answer of the attempt goes
 *      through forbiddenPortalKeys + forbiddenLearnKeys(phase) and the P3 keys' own names; the essay waits for a grader
 *      («بانتظار التصحيح»); the grader finds it in «التصحيح», grades it item by item; the review shows the grade and the
 *      note;
 *   3. REGRADE, ANALYSIS, PRINT, EXPORT — a tolerance fixed in a new version, «إعادة التصحيح» previewed then applied;
 *      «تحليل الأسئلة»; the bubble sheet; the attempts' Excel file; publishing the closed quiz again asks first;
 *   4. WORD — «استيراد من Word»: a .docx made here, reviewed, saved;
 *   axe-core: 0 serious / critical on every new screen, Arabic and English, 390 and 1440 px; no side scroll at 390; no
 *   console error.
 *   E2E_PLATFORM_URL=http://ecms.localhost:<web port> E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… \
 *     npx playwright test e2e/learning-quiz-p3.spec.ts --project=chromium
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import {
  API, LEARN_TID, LEARNING_PATHS, LEARNING_PROCESSOR_NOTICE, LRN_TID, PORTAL_PROCESSOR_NOTICE, TID, forbiddenLearnKeys, forbiddenPortalKeys,
  type LearnPhase, type LrnCourseDto, type LrnCredentialIssued, type LrnDoc, type LrnLessonDto, type LrnQuestionDto, type LrnQuizDto, type LrnUnitDto,
} from '@ecms/shared';
import { LRN_Q2_TID as Q2 } from '../apps/web/src/app/features/learning/quiz2-tids.js';
import { LEARN_P3_TID as P3 } from '../apps/web/src/app/features/portal/learn/learn-p3-tids.js';
import { Api, uniqueMobile } from './helpers/door.js';
import { loginAs, switchLanguage } from './helpers/auth.js';
import { axeCheck, expectNoSideScroll, learningCenter, watchErrors, type AxeViolation, type LearningCenter } from './learning-staff-setup.js';

test.describe.configure({ mode: 'serial' });

interface Fx {
  center: LearningCenter;
  staff: Api;
  studentId: number;
  code: string;
  pin: string;
  bankId: number;
  courseId: number;
  unitId: number;
}
let fx: Fx;
const q: Record<'numeric' | 'short' | 'cloze' | 'matching' | 'ordering' | 'essay', number> = { numeric: 0, short: 0, cloze: 0, matching: 0, ordering: 0, essay: 0 };
let quizId = 0;
let attemptId = 0;
const errors: string[] = [];
const found: Record<string, AxeViolation[]> = {};

const doc = (...paras: string[]): LrnDoc => ({ type: 'doc', schemaVersion: 1, content: paras.map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })) } as LrnDoc);

test.beforeAll(async ({ browser }) => {
  test.setTimeout(4 * 60_000);
  const page = await browser.newPage();
  const center = await learningCenter(page);
  await page.close();
  const staff = await Api.login(center.url, center.login, center.password);
  expect((await staff.raw('POST', API.portalAdmin.acceptNotice, { version: PORTAL_PROCESSOR_NOTICE.version })).ok()).toBe(true);
  await staff.put(API.portalAdmin.settings, { enabled: true });
  await staff.post(LEARNING_PATHS.acceptNotice, { version: LEARNING_PROCESSOR_NOTICE.version });
  await staff.put(LEARNING_PATHS.settings, { enabled: true, studentSignIn: 'phone_code' });
  const grade = (await staff.search('grade', { fields: ['nameAr'], limit: 1 })).records[0]!;
  const studentId = (await staff.post<{ id: number }>(API.m('student'), { nameAr: 'يوسف عمر الشريف', gradeId: grade.id, guardianPhone: uniqueMobile().local })).id;
  const cred = await staff.post<LrnCredentialIssued>(LEARNING_PATHS.studentCredential(studentId), {});
  const bank = await staff.post<{ id: number }>(LEARNING_PATHS.banks, { title: { ar: 'بنك الأنواع الجديدة', en: 'New types' } });
  const course = await staff.post<LrnCourseDto>(LEARNING_PATHS.courses, { title: { ar: 'الفيزياء والكيمياء', en: 'Science' }, summary: { ar: 'مقرر تجريبي', en: '' }, visibility: 'portal' });
  const unit = await staff.post<LrnUnitDto>(LEARNING_PATHS.courseUnits(course.id), { title: { ar: 'الوحدة الأولى', en: 'Unit 1' } });
  fx = { center, staff, studentId, code: cred.code, pin: cred.pin, bankId: bank.id, courseId: course.id, unitId: unit.id };
});

test.afterAll(async () => {
  await fx?.staff.dispose();
});

/* ------------------------------------------------------------------ helpers */

const editable = (page: Page, testId: string) => page.getByTestId(testId).locator('[contenteditable="true"]').first();

async function typeInto(page: Page, testId: string, text: string): Promise<void> {
  const el = editable(page, testId);
  await el.click();
  await el.pressSequentially(text);
}

/** The question editor's new question of `type`; returns its id once saved. */
async function newQuestion(page: Page, type: string, fill: () => Promise<void>): Promise<number> {
  await page.goto(`${fx.center.url}/learning/bank/questions/new?bankId=${fx.bankId}`);
  await page.getByTestId(`${LRN_TID.bank.questionType}-${type}`).check();
  await fill();
  await page.getByTestId(LRN_TID.bank.questionSave).click();
  await page.waitForURL(/\/learning\/bank\/questions\/\d+$/);
  return Number(page.url().split('/').pop());
}

/** axe on the page now, both languages and both widths (`ready` waits for the page's content after each load). */
async function axeAll(page: Page, label: string, url: string, ready: (p: Page) => Promise<void>, lang: (p: Page, l: 'ar' | 'en') => Promise<void>): Promise<void> {
  for (const l of ['ar', 'en'] as const) {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(url);
      await lang(page, l);
      await ready(page);
      if (width === 390) await expectNoSideScroll(page, `${label} ${l}`);
      const v = await axeCheck(page, `${label} ${l} ${width}`);
      if (v.length) found[`${label} ${l} ${width}`] = v;
    }
  }
  await page.goto(url);
  await lang(page, 'ar');
  await page.setViewportSize({ width: 1440, height: 900 });
}
const staffLang = (page: Page, l: 'ar' | 'en') => switchLanguage(page, l);
const portalLang = async (page: Page, l: 'ar' | 'en'): Promise<void> => {
  if ((await page.locator('html').getAttribute('lang'))?.startsWith(l)) return;
  await page.getByTestId(TID.portal.lang).click();
  await expect(page.locator('html')).toHaveAttribute('lang', l === 'ar' ? /^ar/ : 'en');
};

/** The student signs in with the slip's code and PIN, accepting both notices. */
async function signInByCode(page: Page): Promise<void> {
  await page.goto(`${fx.center.url}/portal/login?code=${encodeURIComponent(fx.code)}`);
  await expect(page.getByTestId(LEARN_TID.codeLogin.code)).toHaveValue(fx.code);
  await page.getByTestId(LEARN_TID.codeLogin.pin).fill(fx.pin);
  await page.getByTestId(LEARN_TID.codeLogin.submit).click();
  const portalNotice = page.getByTestId(TID.portal.noticeAccept);
  const learnNotice = page.getByTestId(LEARN_TID.notice.accept);
  await expect(portalNotice.or(learnNotice).or(page.getByTestId(LEARN_TID.courses.page)).first()).toBeVisible();
  if (await portalNotice.isVisible()) await portalNotice.click();
  await expect(learnNotice.or(page.getByTestId(LEARN_TID.courses.page)).first()).toBeVisible();
  if (await learnNotice.isVisible()) await learnNotice.click();
}

/** Every JSON answer of /api/portal/** in a context, for the walkers. */
function recordPortal(ctx: BrowserContext): { url: string; method: string; body: unknown }[] {
  const out: { url: string; method: string; body: unknown }[] = [];
  ctx.on('response', async (r) => {
    if (!new URL(r.url()).pathname.startsWith('/api/portal/') || !(r.headers()['content-type'] ?? '').includes('json')) return;
    try {
      out.push({ url: new URL(r.url()).pathname, method: r.request().method(), body: await r.json() });
    } catch { /* a body gone with its page */ }
  });
  return out;
}
const P3_KEY_NAMES = ['numeric', 'tolerance', 'texts', 'match', 'manual', 'guide', 'accepted'];
function p3Keys(v: unknown, path = ''): string[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => p3Keys(x, `${path}[${i}]`));
  if (!v || typeof v !== 'object') return [];
  return Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => [
    ...(P3_KEY_NAMES.includes(k) ? [`${path}.${k}`] : []), ...(['stem', 'doc', 'explanation'].includes(k) ? [] : p3Keys(x, `${path}.${k}`)),
  ]);
}

/* ------------------------------------------------------------------ 1. authoring */

test('1 · the question editor writes each P3 type', async ({ page }) => {
  test.setTimeout(6 * 60_000);
  watchErrors(page.context(), errors, [/status of 4(22|09)/]);
  await loginAs(page, fx.center.url, fx.center.login, fx.center.password);
  await switchLanguage(page, 'ar');
  await page.setViewportSize({ width: 1440, height: 900 });

  q.numeric = await test.step('numeric: a value, a tolerance, the units', () => newQuestion(page, 'numeric', async () => {
    await typeInto(page, LRN_TID.bank.questionStem, 'عجلة الجاذبية الأرضية تقريبًا');
    await page.getByTestId(Q2.question.numericValue).fill('9.8');
    await page.getByTestId(Q2.question.numericTolerance).fill('0.1');
    await page.getByTestId(Q2.question.unitRequired).check();
    await page.getByTestId(Q2.question.units).fill('م/ث², m/s²');
  }));
  q.short = await test.step('short_text: the accepted answers', () => newQuestion(page, 'short_text', async () => {
    await typeInto(page, LRN_TID.bank.questionStem, 'ما عاصمة مصر؟');
    await page.getByTestId(Q2.question.texts).fill('القاهرة\nCairo');
  }));
  q.cloze = await test.step('cloze: «فراغ» twice in the stem, each blank\'s answers', () => newQuestion(page, 'cloze', async () => {
    const stem = page.getByTestId(LRN_TID.bank.questionStem);
    await typeInto(page, LRN_TID.bank.questionStem, 'يغلي الماء عند ');
    await stem.getByTestId(`${LRN_TID.editor.root}-tool-blank`).click();
    await editable(page, LRN_TID.bank.questionStem).pressSequentially(' درجة ويتجمد عند ');
    await stem.getByTestId(`${LRN_TID.editor.root}-tool-blank`).click();
    await expect(page.getByTestId(Q2.question.blank)).toHaveCount(2);
    await page.getByTestId(Q2.question.blankTexts).nth(0).fill('100\nمئة');
    await page.getByTestId(Q2.question.blankTexts).nth(1).fill('0\nصفر');
  }));
  q.matching = await test.step('matching: three prompts, four options, a pair each', () => newQuestion(page, 'matching', async () => {
    await typeInto(page, LRN_TID.bank.questionStem, 'صِل كل عالم باكتشافه');
    for (let i = 0; i < 3; i++) await page.getByTestId(Q2.question.prompt).nth(i).locator('[contenteditable="true"]').pressSequentially(`عالم ${i + 1}`);
    for (let i = 0; i < 4; i++) await page.getByTestId(Q2.question.option).nth(i).locator('[contenteditable="true"]').pressSequentially(`اكتشاف ${i + 1}`);
    const pairs = ['c2', 'c3', 'c1'];
    for (let i = 0; i < 3; i++) await page.getByTestId(Q2.question.pair).nth(i).selectOption(pairs[i]!);
  }));
  q.ordering = await test.step('ordering: the items in the right order', () => newQuestion(page, 'ordering', async () => {
    await typeInto(page, LRN_TID.bank.questionStem, 'رتّب مراحل انقسام الخلية');
    for (let i = 0; i < 4; i++) await page.getByTestId(Q2.question.orderItem).nth(i).locator('[contenteditable="true"]').pressSequentially(`مرحلة ${i + 1}`);
  }));
  q.essay = await test.step('essay: the grading guide', () => newQuestion(page, 'essay', async () => {
    await typeInto(page, LRN_TID.bank.questionStem, 'اشرح قانون أوم بمثال');
    await typeInto(page, Q2.question.guide, 'العلاقة بين الجهد والتيار والمقاومة، ومثال صحيح');
  }));

  // what was saved, through the API
  const get = (id: number) => fx.staff.get<LrnQuestionDto>(LEARNING_PATHS.question(id));
  expect((await get(q.numeric)).current.answer).toEqual({ numeric: [{ value: 9.8, tolerance: 0.1, mode: 'abs' }], unit: { accepted: ['م/ث²', 'm/s²'], required: true } });
  expect((await get(q.short)).current.answer).toEqual({ texts: ['القاهرة', 'Cairo'], match: 'normalized' });
  expect((await get(q.cloze)).current.answer).toEqual({ blanks: { b1: { texts: ['100', 'مئة'], match: 'normalized' }, b2: { texts: ['0', 'صفر'], match: 'normalized' } } });
  expect((await get(q.matching)).current).toMatchObject({ prompts: [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }], answer: { pairs: { p1: 'c2', p2: 'c3', p3: 'c1' } } });
  expect((await get(q.ordering)).current.answer).toEqual({ order: ['c1', 'c2', 'c3', 'c4'] });
  expect((await get(q.essay)).current.answer).toMatchObject({ manual: true, guide: { type: 'doc' } });

  await axeAll(page, 'the matching editor', `${fx.center.url}/learning/bank/questions/${q.matching}`, async (p) => {
    await expect(p.getByTestId(Q2.question.prompt).first()).toBeVisible();
  }, staffLang);
  await axeAll(page, 'the cloze editor', `${fx.center.url}/learning/bank/questions/${q.cloze}`, async (p) => {
    await expect(p.getByTestId(Q2.question.blank).first()).toBeVisible();
  }, staffLang);
});

/* ------------------------------------------------------------------ 2. take → grade → review */

test('2 · the builder warns; the student answers the six types; the essay is graded; the review', async ({ page, browser }) => {
  test.setTimeout(10 * 60_000);
  watchErrors(page.context(), errors, [/status of 4(22|09)/]);
  // the quiz (several attempts, «إجاباته صحيحة أم خطأ»: the builder's first warning), its lesson, the course published
  const quiz = await fx.staff.post<LrnQuizDto>(LEARNING_PATHS.quizzes, {
    title: { ar: 'اختبار الأنواع الجديدة', en: 'New types quiz' }, courseId: fx.courseId,
    items: [q.numeric, q.short, q.cloze, q.matching, q.ordering, q.essay].map((questionId) => ({ kind: 'question', questionId })),
    settings: { attempts: 2, review: 'answers_after_submit', shuffleItems: false, shuffleChoices: false },
  });
  quizId = quiz.id;
  await fx.staff.post(LEARNING_PATHS.quizPublish(quizId), {});
  const lesson = await fx.staff.post<LrnLessonDto>(LEARNING_PATHS.unitLessons(fx.unitId), { kind: 'quiz', title: { ar: 'اختبار الوحدة', en: 'Unit quiz' }, quizId });
  await fx.staff.post(LEARNING_PATHS.lessonPublish(lesson.id), {});
  await fx.staff.put(LEARNING_PATHS.courseAccess(fx.courseId), { rules: [{ kind: 'all_students' }] });
  await fx.staff.post(LEARNING_PATHS.coursePublish(fx.courseId), {});

  await loginAs(page, fx.center.url, fx.center.login, fx.center.password);
  await test.step('the builder: the warning beside the review choice, and its help notes', async () => {
    await page.goto(`${fx.center.url}/learning/quizzes/${quizId}`);
    await expect(page.getByTestId(Q2.quiz.warnReview)).toBeVisible();
    await expect(page.getByTestId(Q2.quiz.help)).toBeVisible();
  });
  await axeAll(page, 'the quiz builder', `${fx.center.url}/learning/quizzes/${quizId}`, async (p) => {
    await expect(p.getByTestId(Q2.quiz.warnReview)).toBeVisible();
  }, staffLang);

  // the student, at 390 px
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
  watchErrors(ctx, errors, [/status of 4(22|09)/]);
  const seen = recordPortal(ctx);
  const learner = await ctx.newPage();
  await signInByCode(learner);
  const base = `${fx.center.url}/portal/learn/s/${fx.studentId}`;
  await learner.goto(`${base}/q/${quizId}`);
  await learner.getByTestId(LEARN_TID.quiz.start).click();
  await expect(learner.getByTestId(LEARN_TID.quiz.item)).toHaveCount(6);
  attemptId = Number(learner.url().match(/\/a\/(\d+)/)?.[1]);
  expect(attemptId).toBeGreaterThan(0);

  await test.step('axe on the taker before answering: Arabic and English, 390 and 1440', async () => {
    for (const l of ['ar', 'en'] as const) {
      await portalLang(learner, l);
      for (const width of [390, 1440]) {
        await learner.setViewportSize({ width, height: width === 390 ? 844 : 900 });
        if (width === 390) await expectNoSideScroll(learner, `the taker ${l}`);
        const v = await axeCheck(learner, `the taker ${l} ${width}`);
        if (v.length) found[`the taker ${l} ${width}`] = v;
      }
    }
    await portalLang(learner, 'ar');
    await learner.setViewportSize({ width: 390, height: 844 });
  });

  await test.step('the answers, by place', async () => {
    const item = (n: number) => learner.locator(`[data-testid="${LEARN_TID.quiz.item}"][data-item="${n}"]`);
    await item(1).getByTestId(P3.number).fill('٩٫٨٥');
    await item(1).getByTestId(P3.unit).fill('م/ث²');
    await item(2).getByTestId(P3.text).fill('القاهره');
    await item(3).locator(`[data-testid="${P3.blank}"][data-blank="b1"]`).fill('١٠٠');
    await item(3).locator(`[data-testid="${P3.blank}"][data-blank="b2"]`).fill('ثلاثة');
    // matching: the prompts in order (shuffleChoices off), the options always shuffled: pick each by its text
    for (const [p, label] of [['p1', 'اكتشاف 2'], ['p2', 'اكتشاف 3'], ['p3', 'اكتشاف 1']] as const) {
      const sel = item(4).locator(`[data-testid="${P3.pair}"][data-prompt="${p}"]`);
      const value = await sel.locator('option', { hasText: label }).first().getAttribute('value');
      await sel.selectOption(value!);
    }
    // ordering: move each item up to its place (shown in a uniformly shuffled order — the key's own 1 time in 24:
    // security review #5)
    await expect(item(5).getByTestId(P3.orderItem)).toHaveCount(4);
    const rows = item(5).getByTestId(P3.orderItem);
    const indexOf = async (label: string) => (await rows.allTextContents()).findIndex((t) => t.includes(label));
    for (let target = 0; target < 4; target++) {
      const label = `مرحلة ${target + 1}`;
      for (let at = await indexOf(label); at > target; at--) {
        await rows.nth(at).getByTestId(P3.orderUp).click();
        // the list re-renders after each move: wait for it before the next one
        await expect.poll(() => indexOf(label)).toBe(at - 1);
      }
    }
    // shown in the key's order already: nothing moved, so the order is accepted as it is
    if (await item(5).getByTestId(P3.orderAccept).count()) await item(5).getByTestId(P3.orderAccept).click();
    await expect(item(5).getByTestId(P3.orderAccept)).toHaveCount(0);
    expect((await item(5).getByTestId(P3.orderItem).allTextContents()).map((t) => /مرحلة \d/.exec(t)?.[0])).toEqual(['مرحلة 1', 'مرحلة 2', 'مرحلة 3', 'مرحلة 4']);
    await item(6).getByTestId(P3.essay).fill('المقاومة تساوي الجهد مقسومًا على التيار $R = \\frac{V}{I}$، فمصباح جهده 12 فولت وتياره 2 أمبير مقاومته 6 أوم.');
    await expect(item(6).getByTestId(P3.essayPreview)).toContainText('المقاومة');
  });

  await test.step('submit: the essay waits for a grader', async () => {
    await learner.getByTestId(LEARN_TID.quiz.submit).click();
    await learner.getByTestId(LEARN_TID.quiz.confirmYes).click();
    await expect(learner.getByTestId(LEARN_TID.quiz.result)).toBeVisible();
    // numeric 1 + short 1 + cloze ½ (one blank of two, all or nothing → 0) + matching 1 + ordering 1 = 4 of 6; the essay waits
    await expect(learner.getByTestId(LEARN_TID.quiz.result)).toContainText('بانتظار التصحيح');
    await expect(learner.getByTestId(LEARN_TID.quiz.score)).toContainText('4');
  });

  await test.step('the grader: «التصحيح» → the attempt → the essay\'s grade', async () => {
    await page.goto(`${fx.center.url}/learning/grading`);
    await expect(page.getByTestId(Q2.grading.row)).toHaveCount(1);
    await axeAll(page, 'the grading queue', `${fx.center.url}/learning/grading`, async (p) => { await expect(p.getByTestId(Q2.grading.row)).toBeVisible(); }, staffLang);
    await page.getByTestId(Q2.grading.row).click();
    await expect(page.getByTestId(LRN_TID.quiz.attemptDetail)).toBeVisible();
    const essay = page.locator(`[data-testid="${Q2.attempts.item}"][data-type="essay"]`);
    await essay.getByTestId(Q2.attempts.gradeScore).fill('7');
    await expect(essay.getByTestId(Q2.attempts.gradeSave)).toBeDisabled();
    await essay.getByTestId(Q2.attempts.gradeScore).fill('0.75');
    await essay.getByTestId(Q2.attempts.gradeFeedback).fill('شرح صحيح ومثال مناسب');
    await essay.getByTestId(Q2.attempts.gradeSave).click();
    await expect(essay).toContainText('صحّحها');
    await page.goto(`${fx.center.url}/learning/grading`);
    await expect(page.getByTestId(Q2.grading.empty)).toBeVisible();
  });
  await axeAll(page, 'the attempts page', `${fx.center.url}/learning/quizzes/${quizId}/attempts?attempt=${attemptId}`, async (p) => {
    await expect(p.getByTestId(LRN_TID.quiz.attemptDetail)).toBeVisible();
  }, staffLang);

  await test.step('the review: the answers marked, the grade and the note', async () => {
    await learner.goto(`${base}/a/${attemptId}/review`);
    await expect(learner.getByTestId(LEARN_TID.review.item)).toHaveCount(6);
    await expect(learner.getByTestId(P3.review.feedback)).toContainText('شرح صحيح ومثال مناسب');
    await expect(learner.getByTestId(P3.review.grade).first()).toBeVisible();
  });
  await axeAll(learner, 'the review', `${base}/a/${attemptId}/review`, async (p) => { await expect(p.getByTestId(LEARN_TID.review.item).first()).toBeVisible(); }, portalLang);

  await test.step('the walkers over every learner answer of the attempt', async () => {
    const phase = (u: string, m: string): LearnPhase => (/\/(submit|review)$/.test(u) ? 'result' : /\/quizzes\/\d+$/.test(u) && m === 'GET' ? 'result' : 'learn');
    const attemptAnswers = seen.filter((r) => /\/learn\/(quizzes|attempts)\//.test(r.url));
    expect(attemptAnswers.length).toBeGreaterThan(4);
    for (const r of attemptAnswers) {
      expect(forbiddenPortalKeys(r.body), r.url).toEqual([]);
      expect(forbiddenLearnKeys(r.body, phase(r.url, r.method)), r.url).toEqual([]);
      expect(p3Keys(r.body), r.url).toEqual([]);
    }
  });
  await ctx.close();
});

/* ------------------------------------------------------------------ 3. regrade, analysis, print, export */

test('3 · regrade (preview, then apply); the analysis; the bubble sheet; the Excel file; republishing a closed quiz asks', async ({ page }) => {
  test.setTimeout(8 * 60_000);
  watchErrors(page.context(), errors, [/status of 4(22|09)/]);
  // the tolerance was too wide: ±0.01 now (version 2) — the student's 9.85 is no longer right
  const cur = await fx.staff.get<LrnQuestionDto>(LEARNING_PATHS.question(q.numeric));
  await fx.staff.patch(LEARNING_PATHS.question(q.numeric), {
    bankId: cur.bankId, type: 'numeric', stem: cur.current.stem, choices: [], points: cur.current.points,
    answer: { numeric: [{ value: 9.8, tolerance: 0.01, mode: 'abs' }], unit: { accepted: ['م/ث²', 'm/s²'], required: true } },
  });
  await loginAs(page, fx.center.url, fx.center.login, fx.center.password);
  await switchLanguage(page, 'ar');
  await page.goto(`${fx.center.url}/learning/quizzes/${quizId}/attempts`);
  await page.getByTestId(Q2.attempts.regrade).click();
  const dialog = page.getByTestId(Q2.attempts.regradeDialog);
  await expect(dialog.getByTestId(Q2.attempts.regradeQuestion)).toBeVisible();
  const option = await dialog.getByTestId(Q2.attempts.regradeQuestion).locator('option', { hasText: 'عجلة الجاذبية' }).first().textContent();
  await dialog.getByTestId(Q2.attempts.regradeQuestion).selectOption({ label: option!.trim() });
  await dialog.getByTestId(Q2.attempts.regradeRun).click();
  await expect(dialog.getByTestId(Q2.attempts.regradeRow)).toHaveCount(1);
  expect(await page.getByTestId(LRN_TID.quiz.attempt).first().textContent()).toContain('4.75');
  const v = await axeCheck(page, 'the regrade dialog');
  if (v.length) found['the regrade dialog'] = v;
  await dialog.getByTestId(Q2.attempts.regradeApply).click();
  await expect(page.getByTestId(Q2.attempts.regradeDialog)).toHaveCount(0);
  await expect(page.getByTestId(LRN_TID.quiz.attempt).first()).toContainText('3.75');

  await test.step('«تحليل الأسئلة»', async () => {
    await page.goto(`${fx.center.url}/learning/quizzes/${quizId}/analysis`);
    await expect(page.getByTestId(Q2.analysis.item)).toHaveCount(6);
    await expect(page.getByTestId(Q2.analysis.approximate)).toBeVisible();
  });
  await axeAll(page, 'the item analysis', `${fx.center.url}/learning/quizzes/${quizId}/analysis`, async (p) => { await expect(p.getByTestId(Q2.analysis.item).first()).toBeVisible(); }, staffLang);

  await test.step('the bubble sheet on the print page', async () => {
    await page.goto(`${fx.center.url}/print/learning/quiz/${quizId}?sheet=1&key=1`);
    await expect(page.getByTestId(Q2.print.sheet)).toBeVisible();
    await expect(page.getByTestId(Q2.print.sheetRow)).toHaveCount(6);
    // the print is the LIVE publication (the version frozen at publish: the regrade never changes what was published)
    await expect(page.getByTestId(LRN_TID.print.keyPage)).toContainText('9.8 ± 0.1 م/ث²');
  });

  await test.step('the attempts as an Excel file', async () => {
    await page.goto(`${fx.center.url}/learning/quizzes/${quizId}/attempts`);
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId(Q2.attempts.export).click()]);
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
  });

  await test.step('a closed quiz published again: a warning, then a confirmation', async () => {
    await fx.staff.post(LEARNING_PATHS.quizClose(quizId), {});
    await page.goto(`${fx.center.url}/learning/quizzes/${quizId}`);
    await expect(page.getByTestId(Q2.quiz.warnRepublish)).toBeVisible();
    await page.getByTestId(LRN_TID.quiz.publish).click();
    await expect(page.locator('tui-dialog')).toContainText('إعادة نشر اختبار مغلق');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId(LRN_TID.quiz.status)).toContainText(/مغلق/);
  });
});

/* ------------------------------------------------------------------ 4. Word */

/** A minimal .docx: two numbered questions with lettered choices, the key marked with `*`, one inline formula. */
function wordFile(): Buffer {
  const p = (t: string) => `<w:p><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
  const body = [
    p('1- ما وحدة قياس القوة؟'), p('أ) جول'), p('*ب) نيوتن'), p('ج) واط'),
    `<w:p><w:r><w:t xml:space="preserve">2- إذا كانت </w:t></w:r><m:oMath><m:r><m:t>x=2</m:t></m:r></m:oMath><w:r><w:t xml:space="preserve"> فإن الضعف يساوي</w:t></w:r></w:p>`,
    p('أ) 2'), p('ب) 3'), p('*ج) 4'),
  ].join('');
  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><w:body>${body}</w:body></w:document>`;
  const files = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/document.xml': strToU8(docXml),
    'word/_rels/document.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'),
  };
  return Buffer.from(zipSync(files));
}

test('4 · «استيراد من Word»: read in the browser, reviewed, saved', async ({ page }) => {
  test.setTimeout(4 * 60_000);
  watchErrors(page.context(), errors, [/status of 4(22|09)/]);
  const bank = await fx.staff.post<{ id: number }>(LEARNING_PATHS.banks, { title: { ar: 'بنك من Word', en: 'From Word' } });
  await loginAs(page, fx.center.url, fx.center.login, fx.center.password);
  await switchLanguage(page, 'ar');
  await page.goto(`${fx.center.url}/learning/bank`);
  await page.getByTestId(LRN_TID.bank.bank).filter({ hasText: 'بنك من Word' }).click();
  // the bank's file never leaves the browser: only the questions are posted (questions/bulk)
  const posted: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST') posted.push(new URL(r.url()).pathname); });
  await page.getByTestId(Q2.bank.wordImport).click();
  await page.getByTestId(Q2.bank.wordFile).setInputFiles({ name: 'أسئلة الفيزياء.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: wordFile() });
  await expect(page.getByTestId(Q2.bank.wordRow)).toHaveCount(2);
  await expect(page.locator(`[data-testid="${Q2.bank.wordRow}"][data-ok="true"]`)).toHaveCount(2);
  const v = await axeCheck(page, 'the Word import');
  if (v.length) found['the Word import'] = v;
  await page.getByTestId(Q2.bank.wordCommit).click();
  await expect(page.getByTestId(Q2.bank.wordDialog)).toHaveCount(0);
  expect(posted.filter((p) => p.endsWith('/questions/bulk'))).toHaveLength(2);
  expect(posted.some((p) => p.includes('/questions/import'))).toBe(false);
  const rows = await fx.staff.get<{ rows: { id: number; type: string }[] }>(`${LEARNING_PATHS.questions}?bankId=${bank.id}`);
  expect(rows.rows.map((r) => r.type).sort()).toEqual(['mcq_single', 'mcq_single']);
});

test.afterAll(() => {
  expect(found, JSON.stringify(found, null, 1)).toEqual({});
  expect(errors).toEqual([]);
});
