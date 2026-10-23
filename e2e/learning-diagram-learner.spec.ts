/**
 * Phase 9b (depth) — the LEARNER sees the depth nodes (the portal's lesson page, the SPA renderer shared/learning-content):
 * a published text lesson whose body holds a callout («تنبيه»), a diagram over a background picture (the server's SVG +
 * the picture, one box) and a molecule (the server's SVG), all written through the staff API (POST diagrams / molecules,
 * the content check). The student signs in with the slip's code and opens the lesson:
 *  - the callout is a `role="note"` box with its label; the diagram's SVG and its background load (naturalWidth > 0)
 *    from this center's /files; the molecule's SVG loads; nothing of the diagram's spec or the SMILES reaches the
 *    learner's DTO beyond the node itself (forbiddenLearnKeys / forbiddenPortalKeys on every learner answer);
 *  - axe: 0 serious / critical, Arabic and English, 390 and 1440 px; no horizontal scroll at 390; no console errors.
 * Run like portal-learn: npx playwright test e2e/learning-diagram-learner.spec.ts --project=chromium (E2E_PLATFORM_*).
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { LEARNING_PATHS, LEARN_TID, TID, forbiddenLearnKeys, forbiddenPortalKeys, type LrnDiagramDto, type LrnLessonDto, type LrnMediaDto, type LrnMoleculeDto } from '@ecms/shared';
import { axeCheck, expectNoSideScroll, watchErrors } from './learning-staff-setup.js';
import { learnFixture, type LearnFixture } from './portal-learn-setup.js';

test.describe.configure({ mode: 'serial', timeout: 240_000 });

let f: LearnFixture;
const leaks: string[] = [];
const errors: string[] = [];

/** A 640 × 400 WebP drawn by the browser (a real picture: the background goes through the image pipeline's checks). */
async function backgroundId(page: Page): Promise<number> {
  // the browser encodes the WebP (the API accepts WebP variants only, checkMediaImage)
  const webp = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 400;
    const g = c.getContext('2d')!;
    g.fillStyle = '#e8f0f8';
    g.fillRect(0, 0, 640, 400);
    g.fillStyle = '#9a5b00';
    g.fillRect(40, 40, 200, 120);
    const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/webp', 0.9));
    return [...new Uint8Array(await blob!.arrayBuffer())];
  });
  const m = await f.staff.upload<LrnMediaDto>(LEARNING_PATHS.images, {
    meta: JSON.stringify({ sha256: 'a'.repeat(64), width: 640, height: 400, name: 'خلفية' }), v640: { name: 'v640.webp', mimeType: 'image/webp', buffer: Buffer.from(webp) },
  });
  return m.id;
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  f = await learnFixture(page, `dg${Date.now().toString(36).slice(-4)}`);
  const bg = await backgroundId(page);
  await page.close();
  const d = await f.staff.post<LrnDiagramDto>(LEARNING_PATHS.diagrams, {
    title: 'دائرة بسيطة',
    spec: {
      v: 1, width: 640, height: 400, background: { mediaId: bg },
      shapes: [
        { kind: 'arrow', from: [60, 300], to: [300, 200], color: 'red', stroke: 3 },
        { kind: 'label', at: [320, 190], text: 'القوة', color: 'ink', size: 'md', anchor: 'start' },
        { kind: 'circuit', symbol: 'battery', at: [480, 320], rotate: 0, color: 'blue', label: 'ق.د.ك' },
      ],
    },
  });
  const m = await f.staff.post<LrnMoleculeDto>(LEARNING_PATHS.molecules, { smiles: 'O=C=O' });
  const l = await f.staff.get<LrnLessonDto>(LEARNING_PATHS.lesson(f.lessons.text));
  const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
  await f.staff.patch(LEARNING_PATHS.lesson(f.lessons.text), {
    rowVersion: l.rowVersion,
    body: {
      type: 'doc', schemaVersion: 1, content: [
        para('ادرس الشكل التالي جيدًا.'),
        { type: 'callout', attrs: { tone: 'warning' }, content: [para('لا تلمس الأسلاك والدائرة مغلقة.')] },
        { type: 'diagram', attrs: { diagramId: d.id, version: 1, alt: 'دائرة بها بطارية وسهم يوضح اتجاه القوة', width: 75 } },
        { type: 'molecule', attrs: { smiles: m.smiles, mediaId: m.mediaId, alt: 'ثاني أكسيد الكربون', width: 'auto' } },
      ],
    },
  });
  if (l.status !== 'published') await f.staff.post(LEARNING_PATHS.lessonPublish(f.lessons.text), {});
});

test.afterAll(() => {
  expect(leaks, 'answer-key / portal leaks in learner answers').toEqual([]);
});

function watch(ctx: BrowserContext): void {
  watchErrors(ctx, errors);
  ctx.on('response', async (r) => {
    const path = new URL(r.url()).pathname;
    if (!/^\/api\/portal\/(learn|student\/\d+\/learn)\//.test(path) || !(r.headers()['content-type'] ?? '').includes('json')) return;
    const body = await r.json().catch(() => null);
    if (!body) return;
    for (const hit of forbiddenLearnKeys(body, 'learn')) leaks.push(`${r.request().method()} ${path}: ${hit}`);
    for (const hit of forbiddenPortalKeys(body)) leaks.push(`${r.request().method()} ${path} (portal): ${hit}`);
    // a learner's lesson carries the node and its files' paths — never a diagram's spec
    if (/\/l(?:essons)?\/\d+$/.test(path) && JSON.stringify(body).includes('"shapes"')) leaks.push(`${path}: a diagram spec`);
  });
}

async function signInByCode(page: Page, next: string): Promise<void> {
  await page.goto(`${f.center.url}/portal/login?${new URLSearchParams({ code: f.code, next }).toString()}`);
  await expect(page.getByTestId(LEARN_TID.codeLogin.code)).toHaveValue(f.code);
  await page.getByTestId(LEARN_TID.codeLogin.pin).fill(f.pin);
  await page.getByTestId(LEARN_TID.codeLogin.submit).click();
  const portalNotice = page.getByTestId(TID.portal.noticeAccept);
  const learnNotice = page.getByTestId(LEARN_TID.notice.accept);
  const lesson = page.getByTestId(LEARN_TID.lesson.page);
  await expect(portalNotice.or(learnNotice).or(lesson).first()).toBeVisible();
  if (await portalNotice.isVisible()) await portalNotice.click();
  await expect(learnNotice.or(lesson).first()).toBeVisible();
  if (await learnNotice.isVisible()) await learnNotice.click();
}

const loaded = (page: Page, sel: string) => expect.poll(() => page.locator(sel).first().evaluate((img: HTMLImageElement) => (img.complete ? img.naturalWidth : 0))).toBeGreaterThan(0);

test('the learner\'s lesson draws the callout, the diagram over its picture and the molecule; axe AR / EN at 390 and 1440', async ({ page, context }) => {
  watch(context);
  await page.setViewportSize({ width: 390, height: 844 });
  await signInByCode(page, `/portal/learn/s/${f.studentId}/l/${f.lessons.text}`);
  await expect(page.getByTestId(LEARN_TID.lesson.page)).toHaveAttribute('data-kind', 'text');
  const body = page.locator('ecms-lrn-content').first();
  await expect(body.locator('[role="note"].lrn-callout-warning .lrn-callout-title')).toContainText('تنبيه');
  await expect(body.locator('[role="note"].lrn-callout-warning')).toContainText('لا تلمس الأسلاك');
  await expect(body.locator('figure.lrn-diagram img.lrn-diagram-svg')).toHaveAttribute('alt', 'دائرة بها بطارية وسهم يوضح اتجاه القوة');
  await expect(body.locator('figure.lrn-diagram img.lrn-diagram-bg')).toHaveAttribute('alt', '');
  await loaded(page, 'figure.lrn-diagram img.lrn-diagram-svg');
  await loaded(page, 'figure.lrn-diagram img.lrn-diagram-bg');
  await loaded(page, 'figure.lrn-molecule img');
  // the SVG over the picture: one box, the same size
  const [svgBox, bgBox] = await Promise.all([body.locator('img.lrn-diagram-svg').boundingBox(), body.locator('img.lrn-diagram-bg').boundingBox()]);
  expect(Math.abs(svgBox!.width - bgBox!.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(svgBox!.height - bgBox!.height)).toBeLessThanOrEqual(1);
  for (const l of ['ar', 'en'] as const) {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
      if (l === 'en' && (await page.locator('html').getAttribute('lang')) !== 'en') {
        await page.getByTestId(TID.portal.lang).click();
        await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      }
      if (l === 'en') await expect(body.locator('.lrn-callout-title')).toContainText('Warning');
      await loaded(page, 'figure.lrn-diagram img.lrn-diagram-svg');
      if (width === 390) await expectNoSideScroll(page, `lesson ${l}`);
      expect(await axeCheck(page, `learner lesson ${l} ${width}`)).toEqual([]);
    }
  }
  expect(errors).toEqual([]);
});
