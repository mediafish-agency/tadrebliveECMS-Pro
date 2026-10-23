/**
 * L-W3 — «التعلّم» for the learner, in the browser (docs/PHASE9-LMS-PLAN.md §9.2), against a fresh center built through
 * the staff API (portal-learn-setup.ts). Run at 390 × 844 in Chromium and in WebKit (iPhone 13) with
 * e2e/portal-learn.config.ts; the main config's `chromium` project runs it too (the suite sets the phone size itself).
 *
 *  1. «الدخول بكود الطالب» from the slip's QR (`?code=`): a wrong PIN is refused kindly; the portal's notice, then «إشعار
 *     خصوصية التعلّم»; `?next=` continues inside /portal only (an open-redirect attempt is ignored);
 *  2. the course and its lessons: text (KaTeX), YouTube behind the press-to-load facade (nothing asked of YouTube
 *     before the press; the privacy-enhanced host), the PDF opened as a page of its own (never fetched by the SPA), «تم»;
 *  3. the quiz: autosave, the answers back after a reload, the unanswered list, submit, the review;
 *  4. the one-minute quiz one question at a time: «التالي», the polite warning, the deadline submits;
 *  5. the guardian's «التعلّم» tab (a staff login link): the addendum, then the progress and the result;
 *  6. axe (WCAG 2.2 AA + best practice): 0 serious / critical on every learner page, Arabic and English, 390 and 1440.
 * Every learner answer of the run passes forbiddenLearnKeys (by phase) and forbiddenPortalKeys; no console error.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { LEARN_TID, TID, forbiddenLearnKeys, forbiddenPortalKeys, type LearnPhase } from '@ecms/shared';
import { axeCheck, expectNoSideScroll, watchErrors, type AxeViolation } from './learning-staff-setup.js';
import { guardianLink, learnFixture, type LearnFixture } from './portal-learn-setup.js';

test.describe.configure({ mode: 'serial', timeout: 180_000 });
test.use({ viewport: { width: 390, height: 844 } });

let f: LearnFixture;
/** the quiz attempt of test 3 (its review is checked by axe in test 6) */
let reviewedAttempt = 0;
const leaks: string[] = [];
const errors: string[] = [];

test.beforeAll(async ({ browser }) => {
  // the console's sign-in at a desktop size (the staff shell's side bar is what it waits for)
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });
  f = await learnFixture(page, `${test.info().project.name.slice(-3)}${Date.now().toString(36).slice(-3)}`);
  await page.close();
});

test.afterAll(() => {
  expect(leaks, 'answer-key / portal leaks in learner answers').toEqual([]);
});

/** What a learner answer may carry, by its path (D19): before submit `learn`; the intro, a submit, a review and the guardian's summary `result`. */
function phaseOf(path: string): LearnPhase {
  if (/\/learn\/attempts\/\d+\/(submit|review)$/.test(path) || /\/learn\/quizzes\/\d+$/.test(path) || /\/learn\/summary$/.test(path)) return 'result';
  return 'learn';
}

/** Every JSON answer of /api/portal (the learner's and the guardian's) through both leak walkers; console errors kept. */
function watch(ctx: BrowserContext, allow: RegExp[] = []): void {
  watchErrors(ctx, errors, allow);
  ctx.on('response', async (r) => {
    const path = new URL(r.url()).pathname;
    if (!/^\/api\/portal\/(learn|student\/\d+\/learn)\//.test(path) || !(r.headers()['content-type'] ?? '').includes('json')) return;
    const body = await r.json().catch(() => null);
    if (!body) return;
    for (const hit of forbiddenLearnKeys(body, phaseOf(path))) leaks.push(`${r.request().method()} ${path}: ${hit}`);
    for (const hit of forbiddenPortalKeys(body)) leaks.push(`${r.request().method()} ${path} (portal): ${hit}`);
  });
}

/** YouTube's frame answers locally: no request leaves for the real host in a test (the facade is what is checked). */
async function stubYoutube(ctx: BrowserContext): Promise<string[]> {
  const asked: string[] = [];
  await ctx.route(/youtube(-nocookie)?\.com|ytimg\.com|googlevideo\.com/, (route) => {
    asked.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>player</title>' });
  });
  return asked;
}

/** The slip's QR → the code form (filled) → the PIN → the portal's notice → «إشعار خصوصية التعلّم». */
async function signInByCode(page: Page, next?: string): Promise<void> {
  const q = new URLSearchParams({ code: f.code, ...(next ? { next } : {}) });
  await page.goto(`${f.center.url}/portal/login?${q.toString()}`);
  await expect(page.getByTestId(LEARN_TID.codeLogin.code)).toHaveValue(f.code);
  await page.getByTestId(LEARN_TID.codeLogin.pin).fill(f.pin);
  await page.getByTestId(LEARN_TID.codeLogin.submit).click();
  const portalNotice = page.getByTestId(TID.portal.noticeAccept);
  const learnNotice = page.getByTestId(LEARN_TID.notice.accept);
  await expect(portalNotice.or(learnNotice).or(page.getByTestId(LEARN_TID.courses.page)).or(page.getByTestId(LEARN_TID.course.page)).first()).toBeVisible();
  if (await portalNotice.isVisible()) await portalNotice.click();
  await expect(learnNotice.or(page.getByTestId(LEARN_TID.courses.page)).or(page.getByTestId(LEARN_TID.course.page)).first()).toBeVisible();
  if (await learnNotice.isVisible()) await learnNotice.click();
}

/** LRN_SHOTS=<dir>: a full-page screenshot (the design review); nothing otherwise. */
async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['LRN_SHOTS'];
  if (dir) await page.screenshot({ path: `${dir}/${test.info().project.name}-${name}.png`, fullPage: true });
}

const learnBase = () => `${f.center.url}/portal/learn/s/${f.studentId}`;

test('1 · a student signs in with the slip\'s code; the notices; ?next= stays inside /portal', async ({ page, context }) => {
  watch(context);
  // a wrong PIN: one kind answer, nothing else said
  await page.goto(`${f.center.url}/portal/login?code=${encodeURIComponent(f.code)}`);
  await expect(page.getByTestId(LEARN_TID.codeLogin.code)).toHaveValue(f.code);
  await page.getByTestId(LEARN_TID.codeLogin.pin).fill(f.pin === '13579246' ? '24681357' : '13579246');
  await page.getByTestId(LEARN_TID.codeLogin.submit).click();
  await expect(page.getByTestId(LEARN_TID.codeLogin.error)).toHaveAttribute('data-code', 'learn_code_invalid');
  errors.splice(0); // the browser's own line for the 401

  // an open-redirect attempt in ?next= is ignored: the usual way in (a code → «التعلّم» → its one student)
  await signInByCode(page, 'https://evil.example/portal/learn');
  await expect(page.getByTestId(LEARN_TID.courses.page)).toBeVisible();
  expect(page.url()).toBe(learnBase());
  await expect(page.getByTestId(LEARN_TID.course.card)).toContainText(f.courseTitle);
  await expect(page.getByTestId(LEARN_TID.courses.upcoming)).toHaveCount(2);
  await expect(page.getByTestId(LEARN_TID.courses.pin)).toBeVisible();
  await expectNoSideScroll(page, '«مقرراتي»');

  // a path inside the portal is followed (the addendum is accepted now: straight to the course)
  await page.getByTestId(TID.portal.logout).click();
  await expect(page).toHaveURL(/\/portal\/login/);
  await signInByCode(page, `/portal/learn/s/${f.studentId}/c/${f.courseId}`);
  await expect(page.getByTestId(LEARN_TID.course.page)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`/portal/learn/s/${f.studentId}/c/${f.courseId}`);
  expect(errors).toEqual([]);
});

test('2 · the course and its lessons: text, YouTube behind the facade, the PDF as a page of its own', async ({ page, context }) => {
  watch(context);
  const youtube = await stubYoutube(context);
  const fetched: string[] = [];
  page.on('request', (r) => {
    if (['xhr', 'fetch'].includes(r.resourceType()) && r.url().includes('/learn-files/')) fetched.push(r.url());
  });
  await signInByCode(page);
  await page.getByTestId(LEARN_TID.course.card).click();
  await expect(page.getByTestId(LEARN_TID.course.page)).toBeVisible();
  await expect(page.locator(`[data-lesson="${f.lessons.text}"]`)).toHaveAttribute('data-state', 'open');
  await page.getByTestId(LEARN_TID.course.next).click();

  // text: the formula through KaTeX, «تم»
  await expect(page.getByTestId(LEARN_TID.lesson.page)).toHaveAttribute('data-kind', 'text');
  await expect(page.locator('.katex').first()).toBeVisible();
  await page.getByTestId(LEARN_TID.lesson.done).click();
  await expect(page.getByTestId(LEARN_TID.lesson.completed)).toBeVisible();
  await expectNoSideScroll(page, 'the text lesson');
  await page.getByTestId(LEARN_TID.lesson.next).click();

  // YouTube: nothing asked of YouTube before the press; then the privacy-enhanced player with this video
  await expect(page.getByTestId(LEARN_TID.lesson.page)).toHaveAttribute('data-kind', 'youtube');
  await expect(page.getByTestId(LEARN_TID.lesson.youtubePlay)).toBeVisible();
  await expect(page.locator('iframe')).toHaveCount(0);
  await shot(page, 'ar-youtube-facade');
  expect(youtube).toEqual([]);
  await page.getByTestId(LEARN_TID.lesson.youtubePlay).click();
  const frame = page.getByTestId(LEARN_TID.lesson.youtube).locator('iframe');
  await expect(frame).toHaveAttribute('src', new RegExp(`^https://www\\.youtube-nocookie\\.com/embed/${f.youtubeId}\\?`));
  await expect(frame).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  await shot(page, 'ar-youtube-played');
  await expect.poll(() => youtube.length).toBeGreaterThan(0);
  expect(youtube.every((u) => u.startsWith('https://www.youtube-nocookie.com/'))).toBe(true);
  await page.getByTestId(LEARN_TID.lesson.next).click();

  // PDF: a link to a page of its own (a new tab), never fetched by the page itself; «تم»
  await expect(page.getByTestId(LEARN_TID.lesson.page)).toHaveAttribute('data-kind', 'pdf');
  const open = page.getByTestId(LEARN_TID.lesson.pdf);
  await expect(open).toHaveAttribute('href', /\/api\/public\/learn-files\//);
  await expect(open).toHaveAttribute('target', '_blank');
  await expect(open).toHaveAttribute('rel', /noopener/);
  const opened = context.waitForEvent('request', (r) => r.resourceType() === 'document' && r.url().includes('/api/public/learn-files/'));
  const [popup] = await Promise.all([context.waitForEvent('page'), open.click()]);
  // a navigation of a page of its own (headless browsers may save the PDF rather than show it)
  expect((await opened).frame().page()).toBe(popup);
  await popup.close().catch(() => undefined);
  expect(fetched).toEqual([]);
  await page.getByTestId(LEARN_TID.lesson.done).click();
  await expect(page.getByTestId(LEARN_TID.lesson.completed)).toBeVisible();

  // back on the course: two lessons done
  await page.goto(`${learnBase()}/c/${f.courseId}`);
  await expect(page.locator('[data-state="done"]')).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('3 · the quiz: autosave, the answers back after a reload, the unanswered list, submit, the review', async ({ page, context }) => {
  watch(context);
  await signInByCode(page);
  await page.goto(`${learnBase()}/q/${f.quiz.id}`);
  await expect(page.getByTestId(LEARN_TID.quiz.intro)).toContainText(f.quiz.title);
  await page.getByTestId(LEARN_TID.quiz.start).click();
  await expect(page).toHaveURL(/\/a\/\d+$/);
  const attemptUrl = page.url();
  reviewedAttempt = Number(attemptUrl.split('/a/')[1]);
  await expect(page.getByTestId(LEARN_TID.quiz.timer)).toBeVisible();
  await expect(page.getByTestId(LEARN_TID.quiz.item)).toHaveCount(2);

  // the first answer, saved by the autosave (every 10 s)
  const first = page.locator('[data-item="1"]');
  await first.getByText('نيوتن', { exact: true }).click();
  await expect(page.getByTestId(LEARN_TID.quiz.save)).toHaveAttribute('data-save', 'saved', { timeout: 15_000 });
  await expectNoSideScroll(page, 'the quiz taker');
  await shot(page, 'ar-taker');

  // a reload resumes the same attempt with the answer
  await page.reload();
  await expect(page.locator('[data-item="1"]').locator('input[type="radio"]').first()).toBeChecked();
  expect(page.url()).toBe(attemptUrl);

  // «تسليم» lists the question without an answer; back to it
  await page.getByTestId(LEARN_TID.quiz.submit).click();
  await expect(page.getByTestId(LEARN_TID.quiz.confirm)).toContainText('2');
  await shot(page, 'ar-confirm');
  await page.getByRole('button', { name: 'متابعة الحل' }).click();
  await page.locator('[data-item="2"]').getByText('صواب', { exact: true }).click();
  await page.getByTestId(LEARN_TID.quiz.submit).click();
  await expect(page.getByTestId(LEARN_TID.quiz.confirm)).not.toContainText('لم تجب');
  await page.getByTestId(LEARN_TID.quiz.confirmYes).click();

  // the result as the quiz shows it (answers after submit): 3 of 3, then the review
  await expect(page.getByTestId(LEARN_TID.quiz.result)).toBeVisible();
  await expect(page.getByTestId(LEARN_TID.quiz.score)).toContainText('3');
  await shot(page, 'ar-result');
  await page.getByTestId(LEARN_TID.quiz.openReview).click();
  await expect(page.getByTestId(LEARN_TID.review.item)).toHaveCount(2);
  await expect(page.locator(`[data-testid="${LEARN_TID.review.item}"][data-correct="true"]`)).toHaveCount(2);
  expect(errors).toEqual([]);
});

test('4 · the one-minute quiz, one question at a time: «التالي», the warning, the deadline', async ({ page, context }) => {
  test.setTimeout(240_000);
  watch(context);
  await signInByCode(page);
  await page.getByTestId(LEARN_TID.courses.upcoming).filter({ hasText: f.timed.title }).click();
  await expect(page.getByTestId(LEARN_TID.quiz.intro)).toContainText(f.timed.title);
  await page.getByTestId(LEARN_TID.quiz.start).click();
  await expect(page.getByTestId(LEARN_TID.quiz.taker)).toHaveAttribute('data-mode', 'cursor');
  await expect(page.getByTestId(LEARN_TID.quiz.item)).toHaveCount(1);
  // the polite warning (a minute is all there is)
  await expect(page.getByTestId(LEARN_TID.quiz.warning)).toContainText('دقيقة واحدة');
  await page.locator('[data-item="1"]').getByText('نيوتن', { exact: true }).click();
  await page.getByTestId(LEARN_TID.quiz.next).click();
  await expect(page.locator('[data-item="2"]')).toBeVisible();
  await expect(page.locator('[data-item="1"]')).toHaveCount(0);
  await shot(page, 'ar-cursor');
  // the time runs out: the saved answers are submitted, the score shown
  await expect(page.getByTestId(LEARN_TID.quiz.result)).toBeVisible({ timeout: 90_000 });
  await expect(page.getByTestId(LEARN_TID.quiz.result)).toContainText('انتهى الوقت');
  await expect(page.getByTestId(LEARN_TID.quiz.score)).toContainText('2');
  // its intro now: no attempt left
  await page.goto(`${learnBase()}/q/${f.timed.id}`);
  await expect(page.getByTestId(LEARN_TID.quiz.blocked)).toHaveAttribute('data-blocked', 'attempts_used');
  expect(errors).toEqual([]);
});

test('5 · the guardian\'s «التعلّم» tab: the addendum, the progress, the result', async ({ page, context }) => {
  watch(context);
  await page.goto(await guardianLink(f));
  await page.getByTestId(TID.portal.noticeAccept).click();
  await expect(page.getByTestId(TID.portal.child(f.studentId))).toBeVisible();
  // a guardian who may not study: no «التعلّم» entry on the home page
  await expect(page.getByTestId(LEARN_TID.entry)).toHaveCount(0);
  await page.getByTestId(TID.portal.child(f.studentId)).click();
  await page.getByTestId(TID.portal.tab('learning')).click();
  await expect(page).toHaveURL(/[?&]tab=learning/);
  const tab = page.getByTestId(LEARN_TID.guardianTab);
  await tab.getByTestId(LEARN_TID.notice.accept).click();
  await expect(tab.getByTestId(LEARN_TID.guardian.course)).toContainText(f.courseTitle);
  await expect(tab.getByTestId(LEARN_TID.guardian.quiz)).toHaveCount(2);
  await expect(tab.getByTestId(LEARN_TID.guardian.quiz).filter({ hasText: f.quiz.title })).toContainText('3');
  // Phase 9b item 1: opened by its address (a reload, a shared link), the «التعلّم» tab is brought into the strip's
  // view on a phone — only the strip scrolls
  await page.reload();
  await expect(page.getByTestId(LEARN_TID.guardian.course)).toContainText(f.courseTitle);
  await expect.poll(async () => {
    const [s, t] = await Promise.all([page.locator('.tabbar').boundingBox(), page.getByTestId(TID.portal.tab('learning')).boundingBox()]);
    return !!s && !!t && t.x >= s.x - 1 && t.x + t.width <= s.x + s.width + 1;
  }, { message: 'the open tab inside the strip' }).toBe(true);
  // …and clear of the 20-px edge fades: an edge fades only while it hides tabs, so at the strip's end the tab is crisp
  const clear = await page.locator('.tabbar').evaluate((s) => {
    const r = s.getBoundingClientRect();
    const t = s.querySelector('[aria-selected="true"]')!.getBoundingClientRect();
    const rtl = getComputedStyle(s).direction === 'rtl';
    const left = s.classList.contains(rtl ? 'fade-end' : 'fade-start') ? 20 : 0;
    const right = s.classList.contains(rtl ? 'fade-start' : 'fade-end') ? 20 : 0;
    return t.left >= r.left + left - 1 && t.right <= r.right - right + 1;
  });
  expect(clear, 'the open tab clear of the edge fades').toBe(true);
  await expectNoSideScroll(page, 'the guardian tab');
  await shot(page, 'ar-guardian');
  const v = await axeCheck(page, 'guardian tab', []);
  expect(v, JSON.stringify(v, null, 1)).toEqual([]);
  expect(errors).toEqual([]);
});

test('6 · axe: every learner page, Arabic and English, 390 and 1440', async ({ page, context }) => {
  test.setTimeout(300_000);
  watch(context);
  await stubYoutube(context);
  await signInByCode(page);
  const pages: [string, string, string][] = [
    ['«مقرراتي»', learnBase(), LEARN_TID.courses.page],
    ['the course', `${learnBase()}/c/${f.courseId}`, LEARN_TID.course.page],
    ['a text lesson', `${learnBase()}/l/${f.lessons.text}`, LEARN_TID.lesson.page],
    ['a YouTube lesson', `${learnBase()}/l/${f.lessons.youtube}`, LEARN_TID.lesson.page],
    ['a PDF lesson', `${learnBase()}/l/${f.lessons.pdf}`, LEARN_TID.lesson.page],
    ['the quiz intro', `${learnBase()}/q/${f.quiz.id}`, LEARN_TID.quiz.intro],
    ['the review', `${learnBase()}/a/${reviewedAttempt}/review`, LEARN_TID.review.page],
  ];
  const found: Record<string, AxeViolation[]> = {};
  for (const lang of ['ar', 'en'] as const) {
    if (lang === 'en') {
      await page.goto(learnBase());
      await page.getByTestId(TID.portal.lang).click();
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    }
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      for (const [label, url, testId] of pages) {
        if (label === 'the review' && !reviewedAttempt) continue;
        await page.goto(url);
        await expect(page.getByTestId(testId)).toBeVisible();
        await page.locator('tui-loader, [aria-busy="true"]').first().waitFor({ state: 'detached', timeout: 10_000 }).catch(() => undefined);
        await expectNoSideScroll(page, `${label} ${lang} ${width}`);
        const v = await axeCheck(page, `${label} ${lang} ${width}`, []);
        if (v.length) found[`${label} ${lang} ${width}`] = v;
        if (process.env['LRN_SHOTS']) await page.screenshot({ path: `${process.env['LRN_SHOTS']}/${test.info().project.name}-${lang}-${width}-${label.replace(/[^a-z]+/gi, '-')}.png`, fullPage: true });
      }
    }
  }
  // the taker and the notice too (a fresh attempt of the quiz's second try; the notice in the guardian test)
  await page.goto(`${learnBase()}/q/${f.quiz.id}`);
  await page.getByTestId(LEARN_TID.quiz.start).click();
  await expect(page.getByTestId(LEARN_TID.quiz.item).first()).toBeVisible();
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const v = await axeCheck(page, `the taker en ${width}`, []);
    if (v.length) found[`the taker en ${width}`] = v;
    if (process.env['LRN_SHOTS']) await page.screenshot({ path: `${process.env['LRN_SHOTS']}/${test.info().project.name}-en-${width}-taker.png`, fullPage: true });
  }
  expect(found, JSON.stringify(found, null, 1)).toEqual({});
  expect(errors).toEqual([]);
});

test('7 · «تغيير الرقم السري» (p9-int): the student changes the PIN; the new one signs in, the old one no more', async ({ page, context }) => {
  watch(context);
  const fresh = f.pin === '58219347' ? '69318420' : '58219347';
  const change = async (from: string, to: string) => {
    await page.getByTestId(LEARN_TID.courses.pin).click();
    const form = page.getByTestId(LEARN_TID.pin.form);
    await form.locator('#learn-pin-current').fill(from);
    await form.locator('#learn-pin-next').fill(to);
    await form.locator('#learn-pin-again').fill(to);
    await form.locator('button[type="submit"]').click();
    await expect(form.locator('.note.ok')).toBeVisible();
    expect(await axeCheck(page, 'the PIN form, done', [])).toEqual([]);
  };
  await signInByCode(page);
  await expect(page.getByTestId(LEARN_TID.courses.page)).toBeVisible();
  await change(f.pin, fresh);
  await page.goto(`${f.center.url}/portal`);
  await page.getByTestId(TID.portal.logout).click();
  await expect(page).toHaveURL(/\/portal\/login/);
  // the old PIN is refused, the new one signs in
  await page.goto(`${f.center.url}/portal/login?code=${encodeURIComponent(f.code)}`);
  await page.getByTestId(LEARN_TID.codeLogin.pin).fill(f.pin);
  await page.getByTestId(LEARN_TID.codeLogin.submit).click();
  await expect(page.getByTestId(LEARN_TID.codeLogin.error)).toHaveAttribute('data-code', 'learn_code_invalid');
  errors.splice(0); // the browser's own line for the 401
  await page.getByTestId(LEARN_TID.codeLogin.pin).fill(fresh);
  await page.getByTestId(LEARN_TID.codeLogin.submit).click();
  await expect(page.getByTestId(LEARN_TID.courses.page)).toBeVisible();
  // back to the slip's PIN (the fixture's)
  await change(fresh, f.pin);
  expect(leaks).toEqual([]);
  expect(errors).toEqual([]);
});
