/**
 * «التعلّم» — the content editor in the lesson page (L-W1's editor, L-W2's page; docs/PHASE9-LMS-PLAN.md §7, §9.1), on
 * the real API (L-A3: courses, lessons, the content check):
 *   1. a text lesson: Arabic and Latin text, bold, a list; a formula through the popover's LaTeX tab (live preview, a
 *      parse error refused), one through MathLive (the visual tab), chemistry, a table; the draft autosaves («تم الحفظ»),
 *      a reload shows it all;
 *   2. the preview renders the formulas with KaTeX (an LTR island; the stylesheet and fonts from /media/katex);
 *   3. a paste of hostile HTML keeps the text only (the editor's own sanitization);
 *   4. axe: 0 serious / critical — the editor page and the formula popover, Arabic and English, 390 and 1440 px; no
 *      horizontal scroll at 390; no console errors.
 *   E2E_LRN_CENTER=http://<slug>.ecms.localhost:<port> E2E_LRN_LOGIN=… E2E_LRN_PASSWORD=…   (or E2E_PLATFORM_EMAIL / _PASSWORD)
 *   npx playwright test e2e/learning-staff-editor.spec.ts --project=chromium
 */
import { expect, test, type Page } from '@playwright/test';
import { LEARNING_PATHS, LRN_TID, type LrnCourseDto, type LrnLessonDto, type LrnUnitDto } from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs, switchLanguage } from './helpers/auth.js';
import { axeCheck, expectNoSideScroll, learningCenter, watchErrors } from './learning-staff-setup.js';

const editorSurface = (page: Page) => page.getByTestId(LRN_TID.lesson.body).locator('.lrn-editor-surface');

test('the lesson editor: text, formulas, chemistry, a table; autosave; the KaTeX preview; paste; axe AR / EN at 390 and 1440', async ({ page }) => {
  test.setTimeout(4 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);
  const center = await learningCenter(page);
  const auth = await loginAs(page, center.url, center.login, center.password);
  const api = ApiSession.fromLogin(page, center.url, auth);

  const lesson = await test.step('a course, a unit and a text lesson (API)', async () => {
    const course = await api.post<LrnCourseDto>(LEARNING_PATHS.courses, { title: { ar: 'فيزياء الثالث الثانوي', en: 'Physics 3' } });
    const unit = await api.post<LrnUnitDto>(LEARNING_PATHS.courseUnits(course.id), { title: { ar: 'الوحدة الأولى: الحركة', en: '' } });
    return api.post<LrnLessonDto>(LEARNING_PATHS.unitLessons(unit.id), { kind: 'text', title: { ar: 'قانون نيوتن الثاني', en: '' } });
  });

  await test.step('write: text, bold, a list, a formula (LaTeX tab), chemistry, a table', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${center.url}/learning/lessons/${lesson.id}`);
    await switchLanguage(page, 'ar');
    await expect(page.getByTestId(LRN_TID.lesson.page)).toBeVisible();
    const surface = editorSurface(page);
    await surface.click();
    await page.keyboard.type('القوة المحصلة تساوي الكتلة في العجلة ');
    await page.getByTestId(`${LRN_TID.editor.root}-tool-math`).first().click();
    const dialog = page.getByTestId(LRN_TID.editor.math);
    await expect(dialog).toBeVisible();
    await page.getByTestId(`${LRN_TID.editor.math}-tab-latex`).click();
    const latex = page.getByTestId(`${LRN_TID.editor.math}-latex`);
    await latex.fill('\\frac{1}{');
    await expect(page.getByTestId(`${LRN_TID.editor.math}-save`)).toBeDisabled();
    await latex.fill('F = ma');
    await expect(dialog.locator('.preview .katex')).toBeVisible();
    await page.getByTestId(`${LRN_TID.editor.math}-save`).click();
    await expect(dialog).toBeHidden();
    await expect(surface.locator('.lrn-nv-formula .katex')).toHaveCount(1);
    await expect(surface).toBeFocused();
    await page.keyboard.type(' و');
    // the visual tab: MathLive (its own chunk), typed like a calculator
    await page.getByTestId(`${LRN_TID.editor.root}-tool-math`).first().click();
    const field = page.getByTestId(`${LRN_TID.editor.math}-field`);
    await expect(field).toBeVisible();
    await page.waitForTimeout(400);
    await page.keyboard.type('x^2');
    await expect(dialog.locator('.preview .katex')).toContainText('x');
    await page.getByTestId(`${LRN_TID.editor.math}-save`).click();
    await expect(dialog).toBeHidden();
    await expect(surface.locator('.lrn-nv-formula .katex')).toHaveCount(2);
    await expect(surface).toBeFocused();
    await page.keyboard.type(' والماء ');
    await page.getByTestId(`${LRN_TID.editor.root}-tool-chem`).first().click();
    await page.getByTestId(`${LRN_TID.editor.math}-chem`).fill('H2O');
    await page.getByTestId(`${LRN_TID.editor.math}-save`).click();
    await expect(surface.locator('.lrn-nv-formula .katex')).toHaveCount(3);
    await expect(surface).toBeFocused();
    await page.keyboard.press('Enter');
    await page.getByTestId(`${LRN_TID.editor.root}-tool-bold`).first().click();
    await page.keyboard.type('Newton');
    await page.getByTestId(`${LRN_TID.editor.root}-tool-bold`).first().click();
    await page.keyboard.press('Enter');
    await page.getByTestId(`${LRN_TID.editor.root}-tool-bulletList`).first().click();
    await page.keyboard.type('البند الأول');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await page.getByTestId(`${LRN_TID.editor.root}-tool-table`).first().click();
    await page.keyboard.type('الكمية');
    await expect(page.getByTestId(`${LRN_TID.editor.root}-tool-rowAfter`)).toBeVisible();
    await expect(page.getByTestId(LRN_TID.lesson.saveState)).toContainText(/تم الحفظ/, { timeout: 15_000 });
  });

  await test.step('a reload shows the saved document (the API holds a strict LrnDoc)', async () => {
    const saved = await api.getJson<LrnLessonDto>(LEARNING_PATHS.lesson(lesson.id));
    const json = JSON.stringify(saved.body);
    expect(json).toContain('"type":"inlineMath","attrs":{"latex":"F = ma"}');
    expect(json).toContain('"type":"chem","attrs":{"ce":"H2O"}');
    expect(json).toMatch(/"latex":"x\^\{?2\}?"/);
    expect(saved.body!.content.length).toBeGreaterThanOrEqual(4);
    expect(json).toContain('"marks":[{"type":"bold"}]');
    expect(json).toContain('"type":"bulletList"');
    expect(json).toContain('"type":"table"');
    expect(json).not.toContain('"dir":"auto"');
    await page.reload();
    await expect(editorSurface(page).locator('.lrn-nv-formula .katex')).toHaveCount(3);
    await expect(editorSurface(page)).toContainText('القوة المحصلة');
  });

  await test.step('the preview: KaTeX from /media/katex, formulas as LTR islands', async () => {
    await page.getByTestId(LRN_TID.lesson.preview).click();
    const preview = page.locator('.preview ecms-lrn-content');
    await expect(preview.locator('.lrn-math .katex')).toHaveCount(3);
    await expect(preview.locator('.lrn-math').first()).toHaveAttribute('dir', 'ltr');
    expect(await page.evaluate(() => [...document.styleSheets].some((s) => s.href?.endsWith('/media/katex/katex.min.css')))).toBe(true);
    await expect.poll(() => page.evaluate(() => document.fonts.check('20px KaTeX_Main'))).toBe(true);
  });

  await test.step('a paste of hostile HTML keeps the text only', async () => {
    const surface = editorSurface(page);
    await surface.click();
    await page.keyboard.press('Control+End');
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.setData('text/html', '<p onclick="alert(1)">نص ملصوق <script>window.__pwned = 1</script><img src="https://evil.example/x.png" onerror="window.__pwned = 2"><a href="javascript:alert(1)">رابط</a></p><iframe src="https://evil.example"></iframe>');
      dt.setData('text/plain', 'نص ملصوق');
      document.querySelector('.lrn-editor-surface')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await expect(surface).toContainText('نص ملصوق');
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    await expect(surface.locator('img[src*="evil"], iframe, script, a[href^="javascript"]')).toHaveCount(0);
  });

  for (const lang of ['ar', 'en'] as const) {
    for (const width of [390, 1440]) {
      await test.step(`axe: the editor page and the formula popover (${lang}, ${width} px)`, async () => {
        await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
        await page.goto(`${center.url}/learning/lessons/${lesson.id}`);
        if (lang === 'en' && (await page.locator('html').getAttribute('lang')) !== 'en') await switchLanguage(page, 'en');
        if (lang === 'ar' && (await page.locator('html').getAttribute('lang')) === 'en') await switchLanguage(page, 'ar');
        await expect(editorSurface(page).locator('.lrn-nv-formula .katex').first()).toBeVisible();
        if (width === 390) await expectNoSideScroll(page, `lesson ${lang}`);
        expect(await axeCheck(page, `lesson ${lang} ${width}`)).toEqual([]);
        await editorSurface(page).locator('.lrn-nv-formula').first().click();
        await expect(page.getByTestId(LRN_TID.editor.math)).toBeVisible();
        expect(await axeCheck(page, `formula ${lang} ${width}`)).toEqual([]);
        await page.keyboard.press('Escape');
        await expect(page.getByTestId(LRN_TID.editor.math)).toBeHidden();
      });
    }
  }
  await switchLanguage(page, 'ar');
  expect(errors).toEqual([]);
});
