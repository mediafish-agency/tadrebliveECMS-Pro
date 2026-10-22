/**
 * «التعلّم» — the staff screens on the real API (L-W2 on L-A1 / A2 / A3 / Q1; docs/PHASE9-LMS-PLAN.md §9.1), on a fresh
 * center the platform lists in its `learning` setting:
 *   1. course → lessons → access → publish: «مقرر جديد»; «نشر» blocked by its checks («يجب أن يحتوي المقرر على درس منشور»);
 *      a unit; a text lesson (a formula) published, a YouTube lesson, a PDF lesson uploaded with «السماح بالتنزيل»;
 *      the outline reordered; an access rule for a group → «عدد الطلاب المتاح لهم: 2»; a public course's checks (address,
 *      summary) met in «الإعدادات»; the course published;
 *   2. bank → quiz → print: a bank, an mcq question with a formula and a true / false one; a quiz with both, 20 minutes,
 *      published; its print pages: forms A and B, the answer key;
 *   3. the student page's «التعلّم» tab: the PIN shown once with its QR slip, «طباعة» → the slips page;
 *   4. the settings: the owner's processor addendum accepted (the switch waits for the portal);
 *   5. teacher scoping: a teacher-limited user sees and edits only their own course; the money rules and the settings
 *      are not theirs;
 *   6. axe-core: 0 serious / critical on every screen, Arabic and English, 390 and 1440 px; no side scroll at 390; no
 *      console error.
 *   E2E_PLATFORM_URL=http://ecms.localhost:<port> E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… \
 *     npx playwright test e2e/learning-staff.spec.ts --project=chromium
 */
import { expect, test, type Page } from '@playwright/test';
import {
  API, LEARNING_PATHS, LRN_TID, TID, type LrnCourseDto, type LrnLessonDto, type LrnQuizDto, type RecordData,
} from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs, switchLanguage } from './helpers/auth.js';
import { axeCheck, expectNoSideScroll, learningCenter, watchErrors, type LearningCenter } from './learning-staff-setup.js';

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n'
  + 'xref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000052 00000 n \n0000000101 00000 n \ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n164\n%%EOF\n',
);

const fillAr = (page: Page, testId: string, text: string) => page.getByTestId(`${testId}-ar`).fill(text);
/** A closing dialog keeps its focus trap until it has left: typing before that lands in the dialog. */
const dialogGone = (page: Page) => expect(page.locator('tui-dialog')).toHaveCount(0);

interface Setup {
  center: LearningCenter;
  groupId: number;
  groupName: string;
  studentIds: number[];
  teacherId: number;
  otherTeacherId: number;
  teacherUser: { login: string; password: string };
}

/** Subjects, a grade, two teachers, a group with two students, and a teacher-limited user for the first teacher. */
async function seed(api: ApiSession, center: LearningCenter): Promise<Setup> {
  const create = (model: string, values: Record<string, unknown>) => api.post<RecordData & { id: number }>(API.m(model), values);
  const grade = (await api.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
  const plan = (await api.search('payment-plan', { domain: ['type', '=', 'monthly'], order: 'id asc', limit: 1, fields: ['id'] })).records[0]!;
  const math = await create('subject', { nameAr: 'الرياضيات' });
  const teacher = await create('teacher', { nameAr: 'سامح فؤاد', title: 'mr' });
  const other = await create('teacher', { nameAr: 'منى عادل' });
  const today = new Date().toISOString().slice(0, 10);
  const groupName = 'رياضيات الثالث الثانوي (أ)';
  const group = await create('group', {
    name: groupName, subjectId: math.id, teacherId: teacher.id, gradeId: grade.id, defaultPlanId: plan.id, capacity: 20, startDate: today,
    schedule: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, start: '16:00', end: '18:00' })),
  });
  const studentIds: number[] = [];
  for (const nameAr of ['يوسف أحمد عبد الحميد', 'مريم خالد فؤاد']) {
    const s = await create('student', { nameAr, gradeId: grade.id });
    await api.post(API.groups.enroll(group.id), { studentIds: [s.id] });
    studentIds.push(s.id);
  }
  const roles = await api.search<{ key: string }>('role', { fields: ['key'], limit: 50 });
  const teacherRole = roles.records.find((r) => r.key === 'teacher')!;
  const login = `teacher${Date.now() % 100000}`;
  const password = 'Teacher-Lrn-2026';
  await api.post('/api/users', { name: 'سامح فؤاد', login, password, roleIds: [teacherRole.id], teacherId: teacher.id });
  return { center, groupId: group.id, groupName, studentIds, teacherId: teacher.id, otherTeacherId: other.id, teacherUser: { login, password } };
}

/** axe on the page as it is now, in both languages and at both widths (the page reloads per combination). */
async function axeAll(page: Page, url: string, label: string, ready: (p: Page) => Promise<void>, opts: { shell?: boolean } = {}): Promise<void> {
  const shell = opts.shell !== false;
  for (const lang of ['ar', 'en'] as const) {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
      // a page without the shell (print) takes the language from the app's preference: set it on a shell page first
      if (!shell) {
        await page.goto(new URL('/learning', url).toString());
        await switchLanguage(page, lang);
      }
      await page.goto(url);
      if (shell) await switchLanguage(page, lang);
      await ready(page);
      if (width === 390) await expectNoSideScroll(page, `${label} ${lang}`);
      expect(await axeCheck(page, `${label} ${lang} ${width}`), `${label} ${lang} ${width}`).toEqual([]);
    }
  }
  if (!shell) await page.goto(new URL('/learning', url).toString());
  await switchLanguage(page, 'ar');
  await page.setViewportSize({ width: 1440, height: 900 });
}

test.describe.configure({ mode: 'serial' });

let setup: Setup;
const errors: string[] = [];

test.beforeAll(async ({ browser }) => {
  test.setTimeout(4 * 60_000);
  const page = await browser.newPage();
  const center = await learningCenter(page);
  const auth = await loginAs(page, center.url, center.login, center.password);
  setup = await seed(ApiSession.fromLogin(page, center.url, auth), center);
  await page.close();
});

test('course → lessons → access → publish', async ({ page }) => {
  test.setTimeout(6 * 60_000);
  watchErrors(page.context(), errors, [/status of 4(22|09)/]);
  const { center } = setup;
  const auth = await loginAs(page, center.url, center.login, center.password);
  const api = ApiSession.fromLogin(page, center.url, auth);
  await switchLanguage(page, 'ar');

  const courseId = await test.step('«التعلّم» from the menu → «المقررات» → «مقرر جديد»', async () => {
    await page.getByTestId('nav-learning').first().click();
    await expect(page.getByTestId(LRN_TID.overview)).toBeVisible();
    await page.getByTestId(`${LRN_TID.nav}-courses`).click();
    await expect(page.getByTestId(LRN_TID.courses.page)).toBeVisible();
    await page.getByTestId(LRN_TID.courses.create).first().click();
    await fillAr(page, LRN_TID.courses.createTitle, 'رياضيات الثالث الثانوي');
    await page.getByTestId(LRN_TID.courses.createSave).click();
    await dialogGone(page);
    await expect(page.getByTestId(LRN_TID.course.page)).toBeVisible();
    return Number(/\/learning\/courses\/(\d+)/.exec(page.url())![1]);
  });

  await test.step('«نشر» with nothing published lists the check', async () => {
    await page.getByTestId(LRN_TID.course.publish).click();
    await expect(page.getByTestId(LRN_TID.course.checks)).toContainText('درس منشور');
  });

  await test.step('a unit and a text lesson with a formula, published', async () => {
    await page.getByTestId(LRN_TID.course.addUnit).click();
    await fillAr(page, LRN_TID.course.unitTitle, 'الوحدة الأولى: التفاضل');
    await page.getByTestId(LRN_TID.course.unitSave).click();
    await dialogGone(page);
    await expect(page.getByTestId(LRN_TID.course.unit)).toHaveCount(1);
    await page.getByTestId(LRN_TID.course.addLesson).click();
    await page.getByTestId(`${LRN_TID.course.lessonKind}-text`).click();
    await fillAr(page, LRN_TID.course.lessonTitle, 'تعريف المشتقة');
    await page.getByTestId(LRN_TID.course.lessonCreate).click();
    await dialogGone(page);
    await expect(page.getByTestId(LRN_TID.lesson.page)).toBeVisible();
    const surface = page.getByTestId(LRN_TID.lesson.body).locator('.lrn-editor-surface');
    await surface.click();
    await page.keyboard.type('المشتقة هي معدل التغير: ');
    await page.getByTestId(`${LRN_TID.editor.root}-tool-math`).first().click();
    await page.getByTestId(`${LRN_TID.editor.math}-tab-latex`).click();
    await page.getByTestId(`${LRN_TID.editor.math}-latex`).fill("f'(x) = \\lim_{h\\to 0} \\frac{f(x+h)-f(x)}{h}");
    await page.getByTestId(`${LRN_TID.editor.math}-save`).click();
    await dialogGone(page);
    await expect(surface.locator('.lrn-nv-formula .katex')).toHaveCount(1);
    await expect(page.getByTestId(LRN_TID.lesson.saveState)).toContainText('تم الحفظ', { timeout: 15_000 });
    await page.getByTestId(LRN_TID.lesson.publish).click();
    await expect(page.getByTestId(LRN_TID.lesson.status)).toContainText('منشور');
    await page.getByRole('link', { name: 'رجوع إلى المقرر' }).click();
    await expect(page.getByTestId(LRN_TID.course.lesson)).toHaveCount(1);
  });

  await test.step('a YouTube lesson (a link → its id), published', async () => {
    await page.getByTestId(LRN_TID.course.addLesson).click();
    await page.getByTestId(`${LRN_TID.course.lessonKind}-youtube`).click();
    await fillAr(page, LRN_TID.course.lessonTitle, 'شرح بالفيديو');
    await page.getByTestId(LRN_TID.course.lessonCreate).click();
    await dialogGone(page);
    await page.getByTestId(LRN_TID.lesson.youtube).click();
    await page.getByTestId(LRN_TID.lesson.youtube).fill('https://youtu.be/dQw4w9WgXcQ?si=abc');
    // Phase 9b (player-embeds): the platform named and a preview behind the press-to-load facade (nothing framed yet)
    await expect(page.getByTestId('lrn-lesson-embed-platform')).toContainText('YouTube');
    await expect(page.getByTestId('lrn-lesson-embed-preview').locator('iframe')).toHaveCount(0);
    await page.getByTestId(LRN_TID.lesson.freePreview).check();
    await expect(page.getByTestId(LRN_TID.lesson.saveState)).toContainText('تم الحفظ', { timeout: 15_000 });
    await page.getByTestId(LRN_TID.lesson.publish).click();
    await expect(page.getByTestId(LRN_TID.lesson.status)).toContainText('منشور');
    const saved = await api.getJson<LrnLessonDto>(LEARNING_PATHS.lesson(Number(/lessons\/(\d+)/.exec(page.url())![1])));
    expect(saved).toMatchObject({ youtubeId: 'dQw4w9WgXcQ', freePreview: true, status: 'published' });
    await page.getByRole('link', { name: 'رجوع إلى المقرر' }).click();
  });

  await test.step('a PDF lesson: upload with progress, «السماح بالتنزيل», published', async () => {
    await page.getByTestId(LRN_TID.course.addLesson).click();
    await page.getByTestId(`${LRN_TID.course.lessonKind}-pdf`).click();
    await fillAr(page, LRN_TID.course.lessonTitle, 'ملخص الوحدة');
    await page.getByTestId(LRN_TID.course.lessonCreate).click();
    await dialogGone(page);
    await page.getByTestId(LRN_TID.lesson.upload).setInputFiles({ name: 'ملخص.pdf', mimeType: 'application/pdf', buffer: PDF });
    await expect(page.getByRole('button', { name: 'فتح الملف' })).toBeVisible({ timeout: 20_000 });
    await page.getByTestId(LRN_TID.lesson.allowDownload).check();
    await expect(page.getByTestId(LRN_TID.lesson.saveState)).toContainText('تم الحفظ', { timeout: 15_000 });
    await page.getByTestId(LRN_TID.lesson.publish).click();
    await expect(page.getByTestId(LRN_TID.lesson.status)).toContainText('منشور');
    await page.getByRole('link', { name: 'رجوع إلى المقرر' }).click();
    await expect(page.getByTestId(LRN_TID.course.lesson)).toHaveCount(3);
  });

  await test.step('the outline: the PDF lesson moved up (the keyboard\'s way), kept after a reload', async () => {
    const titles = () => page.getByTestId(LRN_TID.course.lesson).locator('a').allTextContents();
    expect(await titles()).toEqual(['تعريف المشتقة', 'شرح بالفيديو', 'ملخص الوحدة']);
    await page.getByTestId(LRN_TID.course.lesson).nth(2).getByRole('button', { name: 'نقل لأعلى' }).click();
    await expect.poll(titles).toEqual(['تعريف المشتقة', 'ملخص الوحدة', 'شرح بالفيديو']);
    await page.reload();
    await expect.poll(titles).toEqual(['تعريف المشتقة', 'ملخص الوحدة', 'شرح بالفيديو']);
  });

  await test.step('«الإتاحة»: a group rule → «عدد الطلاب المتاح لهم: 2»', async () => {
    await page.getByTestId(`${LRN_TID.course.tab}-access`).click();
    await expect(page.getByTestId(LRN_TID.course.matching)).toHaveText('0');
    await page.getByTestId(LRN_TID.course.accessAdd).click();
    const group = page.getByTestId(LRN_TID.course.accessGroup);
    await group.fill('رياضيات');
    await page.getByTestId(TID.m2o.option(0)).click();
    await page.getByTestId(LRN_TID.course.accessSave).click();
    await expect(page.getByTestId(LRN_TID.course.matching)).toHaveText('2');
  });

  await test.step('a new course is «في البوابة»; made public, «نشر» asks for its address and summary; «الإعدادات» gives them; published', async () => {
    await page.getByTestId(`${LRN_TID.course.tab}-settings`).click();
    await expect(page.getByTestId(`${LRN_TID.course.visibility}-portal`)).toBeChecked();
    await page.getByTestId(`${LRN_TID.course.visibility}-public`).check();
    // a public course needs its own address before it saves
    await expect(page.getByTestId(LRN_TID.course.save)).toBeDisabled();
    await page.getByTestId(LRN_TID.course.slug).fill('math-3-calculus');
    await page.getByTestId(LRN_TID.course.save).click();
    await expect(page.getByTestId(LRN_TID.course.save)).toBeDisabled();
    await page.getByTestId(LRN_TID.course.publish).click();
    await expect(page.getByTestId(LRN_TID.course.checks)).toContainText('نبذة مختصرة');
    await fillAr(page, LRN_TID.course.summary, 'التفاضل والتكامل للثالث الثانوي خطوة بخطوة');
    await page.getByTestId(LRN_TID.course.save).click();
    await expect(page.getByTestId(LRN_TID.course.save)).toBeDisabled();
    await page.getByTestId(LRN_TID.course.publish).click();
    await expect(page.getByTestId(LRN_TID.course.status)).toContainText('منشور');
    const c = await api.getJson<LrnCourseDto>(LEARNING_PATHS.course(courseId));
    expect(c.status).toBe('published');
    expect(c.publishedLessons).toBe(3);
  });

  await test.step('axe: the courses list, the builder\'s tabs', async () => {
    await axeAll(page, `${center.url}/learning/courses`, 'courses', async (p) => { await expect(p.getByTestId(LRN_TID.courses.row)).toHaveCount(1); });
    for (const tab of ['content', 'settings', 'access', 'learners', 'analytics'] as const) {
      await axeAll(page, `${center.url}/learning/courses/${courseId}?tab=${tab}`, `course ${tab}`, async (p) => {
        await expect(p.getByTestId(LRN_TID.course.page)).toBeVisible();
        await expect(p.locator('tui-loader:not(button tui-loader)')).toHaveCount(0);
      });
    }
  });
});

test('bank → quiz → print', async ({ page }) => {
  test.setTimeout(6 * 60_000);
  watchErrors(page.context(), errors, [/status of 4(22|09)/]);
  const { center } = setup;
  const auth = await loginAs(page, center.url, center.login, center.password);
  const api = ApiSession.fromLogin(page, center.url, auth);
  await switchLanguage(page, 'ar');

  await test.step('a bank, an mcq question with a formula, a true / false one', async () => {
    await page.goto(`${center.url}/learning/bank`);
    await page.getByTestId(LRN_TID.bank.newBank).click();
    await fillAr(page, LRN_TID.bank.bankTitle, 'بنك التفاضل');
    await page.getByTestId(LRN_TID.bank.bankSave).click();
    await dialogGone(page);
    await expect(page.getByTestId(LRN_TID.bank.bank)).toContainText('بنك التفاضل');
    await page.getByTestId(LRN_TID.bank.newQuestion).click();
    await expect(page.getByTestId(LRN_TID.bank.question)).toBeVisible();
    const stem = page.getByTestId(LRN_TID.bank.questionStem).locator('.lrn-editor-surface');
    await stem.click();
    await page.keyboard.type('مشتقة الدالة ');
    await page.getByTestId(LRN_TID.bank.questionStem).getByTestId(`${LRN_TID.editor.root}-tool-math`).click();
    await page.getByTestId(`${LRN_TID.editor.math}-tab-latex`).click();
    await page.getByTestId(`${LRN_TID.editor.math}-latex`).fill('x^2');
    await page.getByTestId(`${LRN_TID.editor.math}-save`).click();
    await dialogGone(page);
    await page.keyboard.type(' تساوي:');
    const choices = page.getByTestId(LRN_TID.bank.questionChoice);
    const texts = ['2x', 'x', '2', 'x^3'];
    for (let i = 0; i < 4; i++) {
      await choices.nth(i).locator('.lrn-editor-surface').click();
      await page.keyboard.type(texts[i]!);
    }
    await choices.nth(0).getByTestId(LRN_TID.bank.questionCorrect).check();
    await page.getByTestId(LRN_TID.bank.questionSave).click();
    await expect(page).toHaveURL(/\/learning\/bank\/questions\/\d+$/);
    await expect(page.getByText('النسخة 1').first()).toBeVisible();

    await page.goto(`${center.url}/learning/bank`);
    await page.getByTestId(LRN_TID.bank.newQuestion).click();
    await page.getByTestId(`${LRN_TID.bank.questionType}-true_false`).click();
    await page.getByTestId(LRN_TID.bank.questionStem).locator('.lrn-editor-surface').click();
    await page.keyboard.type('مشتقة الثابت تساوي صفرًا.');
    await page.getByTestId(`${LRN_TID.bank.questionTf}-true`).check();
    await page.getByTestId(LRN_TID.bank.questionSave).click();
    await expect(page).toHaveURL(/\/learning\/bank\/questions\/\d+$/);
    await page.goto(`${center.url}/learning/bank`);
    await expect(page.getByTestId(LRN_TID.bank.row)).toHaveCount(2);
  });

  const quizId = await test.step('a quiz with both questions, 20 minutes, published', async () => {
    await page.goto(`${center.url}/learning/quizzes`);
    await page.getByTestId(LRN_TID.quiz.create).click();
    await expect(page.getByTestId(LRN_TID.quiz.page)).toBeVisible();
    const id = Number(/quizzes\/(\d+)/.exec(page.url())![1]);
    await fillAr(page, LRN_TID.quiz.title, 'اختبار التفاضل الأول');
    await page.getByTestId(LRN_TID.quiz.addQuestions).click();
    await page.getByTestId(LRN_TID.quiz.pickRow).nth(0).check();
    await page.getByTestId(LRN_TID.quiz.pickRow).nth(1).check();
    await page.getByTestId(LRN_TID.quiz.pickAdd).click();
    await dialogGone(page);
    await expect(page.getByTestId(LRN_TID.quiz.item)).toHaveCount(2);
    await page.getByTestId(LRN_TID.quiz.time).fill('20');
    // the window: no time (nor a default «12:00 ص») before its date; a setting that depends on another says why it is off
    const settings = page.getByTestId(LRN_TID.quiz.settings);
    await expect(settings.locator('ecms-time-input')).toHaveCount(0);
    const from = settings.locator('#lrn-quiz-from');
    await from.pressSequentially('01112026');
    await expect(settings.locator('ecms-time-input')).toHaveCount(1);
    await from.fill('');
    await expect(settings.locator('ecms-time-input')).toHaveCount(0);
    await expect(settings.getByRole('switch', { name: /السماح بالرجوع/ })).toBeDisabled();
    await expect(settings.getByText('يعمل مع «سؤال واحد في كل صفحة»')).toBeVisible();
    await page.getByTestId(`${LRN_TID.quiz.review}-answers_after_submit`).check();
    await page.getByTestId(LRN_TID.quiz.save).click();
    await page.getByTestId(LRN_TID.quiz.publish).click();
    await expect(page.getByTestId(LRN_TID.quiz.status)).toContainText('منشور');
    const q = await api.getJson<LrnQuizDto>(LEARNING_PATHS.quiz(id));
    expect(q.settings).toMatchObject({ timeLimitSec: 1200, review: 'answers_after_submit' });
    expect(q.publication?.totalPoints).toBe(2);
    return id;
  });

  await test.step('print: forms A and B, the answer key', async () => {
    await page.goto(`${center.url}/print/learning/quiz/${quizId}`);
    await expect(page.getByTestId(LRN_TID.print.item)).toHaveCount(2);
    await expect(page.getByTestId(LRN_TID.print.formBadge)).toContainText('A');
    await expect(page.locator('.katex').first()).toBeVisible();
    // the true / false question prints its two answers to circle
    await expect(page.getByTestId(LRN_TID.print.item).filter({ hasText: 'صواب' })).toHaveCount(1);
    await expect(page.getByTestId(LRN_TID.print.item).filter({ hasText: 'صواب' })).toContainText('خطأ');
    await page.getByTestId(`${LRN_TID.print.form}-B`).click();
    await expect(page.getByTestId(LRN_TID.print.formBadge)).toContainText('B');
    await page.getByTestId(LRN_TID.print.key).check();
    await expect(page.getByTestId(LRN_TID.print.keyPage)).toBeVisible();
    await expect(page.getByTestId(LRN_TID.print.keyPage).locator('tbody tr')).toHaveCount(2);
    await expect(page).toHaveURL(/form=B&key=1/);
  });

  await test.step('axe: the bank, a question, the quizzes, the quiz builder, the attempts, the print page', async () => {
    await axeAll(page, `${center.url}/learning/bank`, 'bank', async (p) => { await expect(p.getByTestId(LRN_TID.bank.row)).toHaveCount(2); });
    const qid = (await api.getJson<{ rows: { id: number }[] }>(`${LEARNING_PATHS.questions}?q=`)).rows[0]!.id;
    await axeAll(page, `${center.url}/learning/bank/questions/${qid}`, 'question', async (p) => { await expect(p.getByTestId(LRN_TID.bank.questionStem)).toBeVisible(); });
    await axeAll(page, `${center.url}/learning/quizzes`, 'quizzes', async (p) => { await expect(p.getByTestId(LRN_TID.quiz.row)).toHaveCount(1); });
    await axeAll(page, `${center.url}/learning/quizzes/${quizId}`, 'quiz', async (p) => { await expect(p.getByTestId(LRN_TID.quiz.item)).toHaveCount(2); });
    await axeAll(page, `${center.url}/learning/quizzes/${quizId}/attempts`, 'attempts', async (p) => { await expect(p.getByTestId(LRN_TID.quiz.attempts)).toBeVisible(); await expect(p.locator('tui-loader:not(button tui-loader)')).toHaveCount(0); });
    await axeAll(page, `${center.url}/print/learning/quiz/${quizId}?key=1`, 'print', async (p) => { await expect(p.getByTestId(LRN_TID.print.keyPage)).toBeVisible(); }, { shell: false });
  });
});

test('the student tab: the PIN once with its slip; the settings; files; the overview', async ({ page }) => {
  test.setTimeout(5 * 60_000);
  watchErrors(page.context(), errors, [/status of 4(22|09)/]);
  const { center } = setup;
  await loginAs(page, center.url, center.login, center.password);
  await switchLanguage(page, 'ar');
  const sid = setup.studentIds[0]!;

  await test.step('«التعلّم» tab: the course, «إصدار رقم سري» → the slip (code, PIN, QR) → «طباعة»', async () => {
    await page.goto(`${center.url}/m/student/${sid}`);
    await page.getByTestId(TID.form.tab('learning')).click();
    const panel = page.getByTestId(LRN_TID.studentTab.panel);
    await expect(panel).toContainText('رياضيات الثالث الثانوي');
    await page.getByTestId(LRN_TID.studentTab.issuePin).click();
    await expect(page.getByTestId(LRN_TID.studentTab.slip)).toBeVisible();
    const pin = (await page.getByTestId(LRN_TID.studentTab.slipPin).textContent())!.trim();
    expect(pin).toMatch(/^\d{6,8}$/);
    await expect(page.getByTestId(LRN_TID.studentTab.credState)).toContainText('مفعّلة');
    expect(await axeCheck(page, 'student tab with slip')).toEqual([]);
    await page.getByTestId(LRN_TID.studentTab.print).click();
    await expect(page.getByTestId(LRN_TID.print.slip)).toHaveCount(1);
    await expect(page.getByTestId(LRN_TID.print.slip)).toContainText(pin);
    await expect(page.getByTestId(LRN_TID.print.slip)).toContainText('يوسف أحمد');
    expect(page.url()).not.toContain(pin);
    expect(await axeCheck(page, 'slips')).toEqual([]);
  });

  await test.step('a reload loses the PIN (it exists only in the answer that issued it); new ones need a confirmation', async () => {
    await page.reload();
    await expect(page.getByTestId(LRN_TID.print.slip)).toHaveCount(0);
    await expect(page.getByTestId(LRN_TID.print.slipsMissing)).toBeVisible();
  });

  await test.step('«إعدادات التعلّم»: the owner accepts the processor addendum; the switch waits for the portal', async () => {
    await page.goto(`${center.url}/learning/settings`);
    await expect(page.getByTestId(LRN_TID.settings.notice)).toBeVisible();
    await expect(page.getByTestId(LRN_TID.settings.enable)).toBeDisabled();
    await page.getByTestId(LRN_TID.settings.acceptNotice).click();
    await expect(page.getByTestId(LRN_TID.settings.notice)).toHaveCount(0);
    await expect(page.getByText('بوابة الطلاب وأولياء الأمور غير مفعّلة')).toBeVisible();
  });

  await test.step('axe: the overview, the files, the settings, the student tab', async () => {
    await axeAll(page, `${center.url}/learning`, 'overview', async (p) => { await expect(p.getByTestId(`${LRN_TID.overview}-storage`)).toBeVisible(); });
    await axeAll(page, `${center.url}/learning/media`, 'media', async (p) => { await expect(p.getByTestId(LRN_TID.media.row).first()).toBeVisible(); });
    await axeAll(page, `${center.url}/learning/settings`, 'settings', async (p) => { await expect(p.getByTestId(LRN_TID.settings.page)).toBeVisible(); });
    await axeAll(page, `${center.url}/m/student/${sid}`, 'student tab', async (p) => {
      await p.getByTestId(TID.form.tab('learning')).click();
      await expect(p.getByTestId(LRN_TID.studentTab.panel)).toBeVisible();
      await expect(p.getByTestId(LRN_TID.studentTab.panel).locator('tui-loader:not(button tui-loader)')).toHaveCount(0);
    });
  });
});

test('teacher scoping: a teacher-limited user sees and edits only their own courses; no money rules, no settings', async ({ page, browser }) => {
  test.setTimeout(4 * 60_000);
  watchErrors(page.context(), errors, [/status of 4(03|04|22|09)/]);
  const { center } = setup;
  // the owner makes a course for the OTHER teacher
  const owner = await browser.newPage();
  const ownerAuth = await loginAs(owner, center.url, center.login, center.password);
  const ownerApi = ApiSession.fromLogin(owner, center.url, ownerAuth);
  const foreign = await ownerApi.post<LrnCourseDto>(LEARNING_PATHS.courses, { title: { ar: 'فيزياء الأستاذة منى', en: '' }, teacherId: setup.otherTeacherId });
  await owner.close();

  await loginAs(page, center.url, setup.teacherUser.login, setup.teacherUser.password);
  await switchLanguage(page, 'ar');
  await test.step('the frame has no «إعدادات التعلّم»; the list holds only the teacher\'s courses (none yet)', async () => {
    await page.goto(`${center.url}/learning/courses`);
    await expect(page.getByTestId(LRN_TID.courses.page)).toBeVisible();
    await expect(page.getByTestId(`${LRN_TID.nav}-settings`)).toHaveCount(0);
    await expect(page.getByTestId(LRN_TID.courses.row)).toHaveCount(0);
    await page.goto(`${center.url}/learning/settings`);
    await expect(page).toHaveURL(/\/learning$/);
  });
  await test.step('another teacher\'s course does not open', async () => {
    await page.goto(`${center.url}/learning/courses/${foreign.id}`);
    await expect(page.getByText('تعذّر تحميل البيانات')).toBeVisible();
  });
  await test.step('«مقرر جديد» is theirs (no teacher to pick); the access kinds offer no money rule', async () => {
    await page.goto(`${center.url}/learning/courses`);
    await page.getByTestId(LRN_TID.courses.create).first().click();
    await expect(page.getByTestId(LRN_TID.courses.createTeacher)).toHaveCount(0);
    await fillAr(page, LRN_TID.courses.createTitle, 'مراجعة نهائية');
    await page.getByTestId(LRN_TID.courses.createSave).click();
    await dialogGone(page);
    await expect(page.getByTestId(LRN_TID.course.page)).toBeVisible();
    await page.getByTestId(`${LRN_TID.course.tab}-access`).click();
    await page.getByTestId(LRN_TID.course.accessAdd).click();
    await page.getByTestId(LRN_TID.course.accessKind).click();
    await expect(page.getByTestId(`${LRN_TID.course.accessKind}-group`)).toBeVisible();
    await expect(page.getByTestId(`${LRN_TID.course.accessKind}-paid_month`)).toHaveCount(0);
    await expect(page.getByTestId(`${LRN_TID.course.accessKind}-paid_full`)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.goto(`${center.url}/learning/courses`);
    await expect(page.getByTestId(LRN_TID.courses.row)).toHaveCount(1);
    await expect(page.getByTestId(LRN_TID.courses.row)).toContainText('مراجعة نهائية');
  });
});

test.afterAll(() => {
  expect(errors).toEqual([]);
});
