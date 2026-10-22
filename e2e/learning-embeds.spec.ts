/**
 * OWNER: player-embeds (Phase 9b) — lessons from any video platform, staff to learner, in the browser (CONTRACTS «Phase 9b
 * — step 0»: embed.ts, «The CSP decision», «The notice v2»), on a fresh center (portal-learn-setup.ts: the owner accepted
 * the processing notice in force — v2, which names the outside platforms).
 *  1. staff (1440): «فيديو من منصة أخرى» from the outline's menu; a `javascript:` paste refused, a YouTube video sent to a
 *     YouTube lesson, a Vimeo EMBED CODE accepted — the platform and the host named, the frame's shape, a preview behind
 *     the facade (nothing asked of Vimeo before the press; then the sandboxed frame); saved as the API's parse only;
 *     published; axe;
 *  2. learner (390): the lesson's facade names the platform and the host, NOTHING goes to Vimeo before the press; the
 *     press opens the frame with the step-0 sandbox / allow / referrer; «تم»; axe in Arabic and English;
 *  3. the learning notice in force is v2 (the learner accepted it in the run: the addendum's version 2).
 * Vimeo's player answers locally (a stub): no request leaves the machine.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import {
  LEARNING_PATHS, LEARNING_PRIVACY_NOTICE, LEARN_PATHS, LEARN_TID, LRN_EMBED_ALLOW, LRN_EMBED_REFERRER_POLICY, LRN_TID, TID, lrnEmbedSandbox,
  type LearnMe, type LrnLessonDto,
} from '@ecms/shared';
import { loginAs } from './helpers/auth.js';
import { axeCheck, watchErrors } from './learning-staff-setup.js';
import { learnFixture, type LearnFixture } from './portal-learn-setup.js';

test.describe.configure({ mode: 'serial', timeout: 240_000 });

const VIMEO_CODE = '<iframe src="https://player.vimeo.com/video/76979871?h=8272103f6e&amp;badge=0" width="640" height="480" frameborder="0" allow="autoplay; fullscreen" title="الدرس الأول"></iframe><script src="https://player.vimeo.com/api/player.js"></script>';
const E = { section: 'lrn-lesson-embed', input: 'lrn-lesson-embed-input', platform: 'lrn-lesson-embed-platform', aspect: 'lrn-lesson-embed-aspect', preview: 'lrn-lesson-embed-preview' } as const;
const L = { frame: 'learn-embed', play: 'learn-embed-play' } as const;

/** The frame's sandbox: lrnEmbedSandbox(provider) — every engine knows each of its tokens (p9b-int: allow-presentation, which
 * WebKit lacks, left the base), so the frame carries all of them. */
async function expectSandbox(page: Page, frame: ReturnType<Page['locator']>, provider: 'vimeo'): Promise<void> {
  const want = lrnEmbedSandbox(provider).split(' ');
  const known = await page.evaluate((tokens) => tokens.filter((t) => document.createElement('iframe').sandbox.supports(t)), want);
  await expect(frame).toHaveAttribute('sandbox', known.join(' '));
  expect(known).toEqual(want);
}

let f: LearnFixture;
let lessonId = 0;
const errors: string[] = [];

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, isMobile: false, hasTouch: false });
  f = await learnFixture(page, `e${test.info().project.name.slice(-3)}${Date.now().toString(36).slice(-3)}`);
  await page.close();
});

test.afterAll(() => expect(errors, 'console errors').toEqual([]));

/** Vimeo's player, answered locally; every request to it recorded. */
async function stubVimeo(ctx: BrowserContext): Promise<string[]> {
  const asked: string[] = [];
  await ctx.route(/vimeo\.com|vimeocdn\.com/, (route) => {
    asked.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>player</title><p>vimeo</p>' });
  });
  return asked;
}

test('1 · staff: «فيديو من منصة أخرى» — a paste checked, the platform and host named, the preview behind the facade, published', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
  watchErrors(ctx, errors);
  const vimeo = await stubVimeo(ctx);
  const page = await ctx.newPage();
  await loginAs(page, f.center.url, f.center.login, f.center.password);
  await page.goto(`${f.center.url}/learning/courses/${f.courseId}`);
  await page.getByTestId(LRN_TID.course.addLesson).first().click();
  await page.getByTestId(`${LRN_TID.course.lessonKind}-embed`).click();
  await page.getByTestId(`${LRN_TID.course.lessonTitle}-ar`).fill('محاضرة من Vimeo');
  await page.getByTestId(LRN_TID.course.lessonCreate).click();
  await expect(page.getByTestId(LRN_TID.lesson.page)).toBeVisible();
  lessonId = Number(/lessons\/(\d+)/.exec(page.url())![1]);
  const input = page.getByTestId(E.input);

  // refused: a script link; a YouTube video belongs to a YouTube lesson
  // a click first, as a teacher does before pasting (Taiga's textarea takes a programmatic fill only once focused)
  await input.click();
  await input.fill('javascript:alert(1)');
  await expect(page.getByTestId(E.section)).toContainText('نوع الرابط غير مسموح به');
  await input.fill('https://youtu.be/dQw4w9WgXcQ');
  await expect(page.getByTestId(E.section)).toContainText('هذا فيديو YouTube');
  await expect(page.getByTestId(E.preview)).toHaveCount(0);

  // a Vimeo embed code: only its frame's address survives; the platform and the host named; the code's 640 × 480 → 4:3
  await input.fill(VIMEO_CODE);
  await expect(page.getByTestId(E.platform)).toContainText('المنصة: Vimeo');
  await expect(page.getByTestId(E.platform)).toContainText('player.vimeo.com');
  await expect(page.getByTestId(LRN_TID.lesson.saveState)).toContainText('تم الحفظ', { timeout: 20_000 });
  const dto = await f.staff.get<LrnLessonDto>(LEARNING_PATHS.lesson(lessonId));
  expect(dto.kind).toBe('embed');
  expect(dto.embed).toEqual({ v: 1, provider: 'vimeo', src: 'https://player.vimeo.com/video/76979871?h=8272103f6e&dnt=1', title: 'الدرس الأول', aspect: '4:3' });
  expect(JSON.stringify(dto)).not.toContain('<script');

  // the preview: a facade (nothing from Vimeo), then the sandboxed frame on the press
  expect(vimeo).toEqual([]);
  await expect(page.getByTestId(E.preview).locator('iframe')).toHaveCount(0);
  expect((await axeCheck(page, 'staff embed editor ar 1440'))).toEqual([]);
  await page.getByTestId(E.preview).getByRole('button').click();
  const frame = page.getByTestId(E.preview).locator('iframe');
  await expect(frame).toHaveAttribute('src', /^https:\/\/player\.vimeo\.com\/video\/76979871\?h=8272103f6e&dnt=1&autoplay=1$/);
  await expectSandbox(page, frame, 'vimeo');
  await expect(frame).toHaveAttribute('allow', LRN_EMBED_ALLOW);
  await expect(frame).toHaveAttribute('referrerpolicy', LRN_EMBED_REFERRER_POLICY);
  await expect.poll(() => vimeo.length).toBeGreaterThan(0);

  await page.getByTestId(LRN_TID.lesson.publish).click();
  await expect(page.getByTestId(LRN_TID.lesson.status)).toContainText('منشور');
  await ctx.close();
});

/** The learner's way in (portal-learn.spec.ts's). */
async function signIn(page: Page): Promise<void> {
  await page.goto(`${f.center.url}/portal/login?code=${encodeURIComponent(f.code)}`);
  await expect(page.getByTestId(LEARN_TID.codeLogin.code)).toHaveValue(f.code);
  await page.getByTestId(LEARN_TID.codeLogin.pin).fill(f.pin);
  await page.getByTestId(LEARN_TID.codeLogin.submit).click();
  const portalNotice = page.getByTestId(TID.portal.noticeAccept);
  const learnNotice = page.getByTestId(LEARN_TID.notice.accept);
  const home = page.getByTestId(LEARN_TID.courses.page);
  await expect(portalNotice.or(learnNotice).or(home).first()).toBeVisible();
  if (await portalNotice.isVisible()) await portalNotice.click();
  await expect(learnNotice.or(home).first()).toBeVisible();
  if (await learnNotice.isVisible()) await learnNotice.click();
  await expect(home).toBeVisible();
}

test('2 · learner: the facade names Vimeo and its host, nothing goes to Vimeo before the press; then the sandboxed frame; «تم»', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', timezoneId: 'Africa/Cairo', hasTouch: true });
  watchErrors(ctx, errors);
  const vimeo = await stubVimeo(ctx);
  const page = await ctx.newPage();
  const me = page.waitForResponse((r) => new URL(r.url()).pathname === LEARN_PATHS.me);
  await signIn(page);
  // the learning notice in force is v2 (CONTRACTS «The notice v2»)
  expect(LEARNING_PRIVACY_NOTICE.version).toBe(2);
  expect(((await (await me).json()) as LearnMe).notice.required).toBe(2);
  await page.goto(`${f.center.url}/portal/learn/s/${f.studentId}/l/${lessonId}`);
  await expect(page.getByTestId(LEARN_TID.lesson.page)).toHaveAttribute('data-kind', 'embed');
  const facade = page.getByTestId(L.play);
  await expect(facade).toContainText('تشغيل الفيديو');
  await expect(facade).toContainText('يُعرض من:');
  await expect(facade).toContainText('player.vimeo.com');
  await expect(page.getByTestId(L.frame).locator('iframe')).toHaveCount(0);
  expect(vimeo, 'no request to the platform before the press').toEqual([]);
  expect((await axeCheck(page, 'learner embed ar 390'))).toEqual([]);
  await facade.click();
  const frame = page.getByTestId(L.frame).locator('iframe');
  await expectSandbox(page, frame, 'vimeo');
  await expect(frame).toHaveAttribute('allow', LRN_EMBED_ALLOW);
  await expect(frame).toHaveAttribute('referrerpolicy', LRN_EMBED_REFERRER_POLICY);
  await expect(frame).toHaveAttribute('src', /^https:\/\/player\.vimeo\.com\/video\/76979871\?/);
  await expect.poll(() => vimeo.length).toBeGreaterThan(0);
  // «تم»
  await page.getByTestId(LEARN_TID.lesson.done).click();
  await expect(page.getByTestId(LEARN_TID.lesson.completed)).toBeVisible();
  // English at 1440
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => localStorage.setItem('ecms.prefs', JSON.stringify({ ...JSON.parse(localStorage.getItem('ecms.prefs') ?? '{}'), lang: 'en' })));
  await page.reload();
  await expect(page.getByTestId(L.play)).toContainText('Shown from:');
  expect((await axeCheck(page, 'learner embed en 1440'))).toEqual([]);
  await ctx.close();
});
