/**
 * Phase 9b (depth) — «التعلّم» L-D + the callout, on the real API (learning/diagrams/**) and the lesson editor:
 *   1. the toolbar wraps at 390 px (item 2): every tool button is on screen, none clipped, no horizontal scroll;
 *   2. a callout: «إطار ملاحظة» wraps the paragraph; its tone tools switch it (aria-pressed); «إزالة الإطار» lifts it;
 *   3. a molecule: SMILES typed → «عرض الصيغة» (OpenChemLib on the server) → the preview → inserted, shown as the
 *      server's SVG; OpenChemLib's CanvasEditor loads in its own chunk;
 *   4. a diagram: an arrow dragged on the canvas, an Arabic label, a circuit symbol, the alt text → saved as version 1
 *      (POST), shown as the server's SVG; edited again → version 2 (PUT), the node follows;
 *   5. autosave, reload: the API holds `callout`, `diagram {diagramId, version}`, `molecule {smiles, mediaId}`; the
 *      preview (the SPA renderer) draws all three; the SVGs are served from /files with the sandbox CSP and nosniff;
 *   6. axe: 0 serious / critical — the editor with the callout tools, the diagram dialog and the molecule dialog, Arabic
 *      and English, 390 and 1440 px; no horizontal scroll at 390; no console errors.
 *   E2E_LRN_CENTER=http://<slug>.ecms.localhost:<port> E2E_LRN_LOGIN=… E2E_LRN_PASSWORD=…   (or E2E_PLATFORM_EMAIL / _PASSWORD)
 *   npx playwright test e2e/learning-diagram.spec.ts --project=chromium
 */
import { expect, test, type Page } from '@playwright/test';
import { LEARNING_PATHS, LRN_TID, type LrnCourseDto, type LrnDiagramDto, type LrnLessonDto, type LrnUnitDto } from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs, switchLanguage } from './helpers/auth.js';
import { axeCheck, expectNoSideScroll, learningCenter, watchErrors } from './learning-staff-setup.js';

const T = LRN_TID.editor.root;
const surface = (page: Page) => page.getByTestId(LRN_TID.lesson.body).locator('.lrn-editor-surface');
const tool = (page: Page, key: string) => page.getByTestId(LRN_TID.lesson.body).getByTestId(`${T}-tool-${key}`);

async function lang(page: Page, l: 'ar' | 'en'): Promise<void> {
  const now = await page.locator('html').getAttribute('lang');
  if ((l === 'en') !== (now === 'en')) await switchLanguage(page, l);
}

test('depth: the toolbar at 390, a callout, a molecule, a diagram (two versions); autosave, preview, files; axe AR / EN at 390 and 1440', async ({ page }) => {
  test.setTimeout(6 * 60_000);
  const errors: string[] = [];
  watchErrors(page.context(), errors);
  const center = await learningCenter(page);
  const auth = await loginAs(page, center.url, center.login, center.password);
  const api = ApiSession.fromLogin(page, center.url, auth);

  const lesson = await test.step('a course, a unit and a text lesson (API)', async () => {
    const course = await api.post<LrnCourseDto>(LEARNING_PATHS.courses, { title: { ar: 'الفيزياء والكيمياء', en: 'Physics and chemistry' } });
    const unit = await api.post<LrnUnitDto>(LEARNING_PATHS.courseUnits(course.id), { title: { ar: 'الكهربية', en: '' } });
    return api.post<LrnLessonDto>(LEARNING_PATHS.unitLessons(unit.id), { kind: 'text', title: { ar: 'الدائرة الكهربية البسيطة', en: '' } });
  });

  await test.step('item 2: at 390 px the toolbar wraps — every tool on screen, nothing clipped', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${center.url}/learning/lessons/${lesson.id}`);
    await lang(page, 'ar');
    await expect(surface(page)).toBeVisible();
    const bar = page.getByTestId(LRN_TID.lesson.body).locator('.lrn-toolbar').first();
    const box = (await bar.boundingBox())!;
    expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    const buttons = bar.locator('button');
    expect(await buttons.count()).toBeGreaterThanOrEqual(25);
    for (const b of await buttons.all()) {
      const r = (await b.boundingBox())!;
      expect(r.x).toBeGreaterThanOrEqual(box.x - 1);
      expect(r.x + r.width).toBeLessThanOrEqual(box.x + box.width + 1);
    }
    // it wraps onto rows
    expect(box.height).toBeGreaterThan(70);
    for (const key of ['callout', 'diagram', 'molecule', 'redo']) await expect(tool(page, key)).toBeInViewport();
    await expectNoSideScroll(page, 'lesson 390');
  });

  await test.step('a callout: wrap, change its tone, the text stays inside', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await surface(page).click();
    await page.keyboard.type('انتبه: التيار يسري من القطب الموجب إلى السالب خارج المصدر.');
    await tool(page, 'callout').click();
    const callout = surface(page).locator('.lrn-callout');
    await expect(callout).toHaveCount(1);
    await expect(callout).toHaveAttribute('data-label', 'ملاحظة');
    await expect(tool(page, 'callout')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId(`${T}-tool-callout-warning`).click();
    await expect(callout).toHaveClass(/lrn-callout-warning/);
    await expect(page.getByTestId(`${T}-tool-callout-warning`)).toHaveAttribute('aria-pressed', 'true');
    await expect(callout).toContainText('التيار يسري');
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
  });

  await test.step('a molecule: SMILES → the server\'s drawing → inserted', async () => {
    await tool(page, 'molecule').click();
    const dialog = page.getByTestId(`${T}-molecule`);
    await expect(dialog).toBeVisible();
    // OpenChemLib's editor loads in its own chunk (its canvas appears)
    await expect(dialog.locator('.editor-host canvas').first()).toBeVisible({ timeout: 20_000 });
    await page.getByTestId(`${T}-molecule-smiles`).fill('CC(=O)O');
    const rendered = page.waitForResponse((r) => r.url().endsWith(LEARNING_PATHS.molecules) && r.request().method() === 'POST');
    await page.getByTestId(`${T}-molecule-render`).click();
    expect((await rendered).status()).toBe(200);
    await expect(page.getByTestId(`${T}-molecule-preview`).locator('img')).toHaveAttribute('src', /^\/files\/t\d+\/lrn\/[0-9a-f]{2}\/[0-9a-f]{64}\.svg$/);
    await page.getByTestId(`${T}-molecule-alt`).fill('حمض الأسيتيك (الخليك)');
    await page.getByTestId(`${T}-molecule-save`).click();
    await expect(dialog).toBeHidden();
    await expect(surface(page).locator('.lrn-nv-molecule img')).toHaveAttribute('alt', 'حمض الأسيتيك (الخليك)');
  });

  const first = await test.step('a diagram: an arrow, an Arabic label, a resistor → version 1', async () => {
    await tool(page, 'diagram').click();
    const dialog = page.getByTestId(`${T}-diagram`);
    await expect(dialog).toBeVisible();
    const canvas = page.getByTestId(`${T}-diagram-canvas`);
    const c = (await canvas.boundingBox())!;
    await page.getByTestId(`${T}-diagram-tool-arrow`).click();
    await page.mouse.move(c.x + c.width * 0.15, c.y + c.height * 0.3);
    await page.mouse.down();
    await page.mouse.move(c.x + c.width * 0.4, c.y + c.height * 0.5, { steps: 6 });
    await page.mouse.up();
    await page.getByTestId(`${T}-diagram-tool-label`).click();
    await page.getByTestId(`${T}-diagram-label`).fill('القوة الدافعة');
    await canvas.click({ position: { x: c.width * 0.6, y: c.height * 0.25 } });
    await page.getByTestId(`${T}-diagram-tool-circuit`).click();
    await canvas.click({ position: { x: c.width * 0.5, y: c.height * 0.7 } });
    await expect(canvas.locator('[data-i]')).toHaveCount(3);
    await page.getByTestId(`${T}-diagram-alt`).fill('دائرة بها مقاومة وسهم يوضح اتجاه القوة الدافعة');
    const saved = page.waitForResponse((r) => r.url().endsWith(LEARNING_PATHS.diagrams) && r.request().method() === 'POST');
    await page.getByTestId(`${T}-diagram-save`).click();
    const d = (await (await saved).json()) as LrnDiagramDto;
    expect(d.currentVersion).toBe(1);
    expect(d.pngPath).toMatch(/\.webp$/);
    await expect(dialog).toBeHidden();
    await expect(surface(page).locator('.lrn-nv-diagram img.lrn-diagram-svg')).toHaveAttribute('src', d.svgPath);
    return d;
  });

  await test.step('the diagram edited again: version 2 (PUT), the node follows', async () => {
    await surface(page).locator('.lrn-nv-diagram').click();
    const dialog = page.getByTestId(`${T}-diagram`);
    await expect(dialog).toBeVisible();
    const canvas = page.getByTestId(`${T}-diagram-canvas`);
    await expect(canvas.locator('[data-i]')).toHaveCount(3);
    const c = (await canvas.boundingBox())!;
    await page.getByTestId(`${T}-diagram-tool-rect`).click();
    await page.mouse.move(c.x + c.width * 0.7, c.y + c.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(c.x + c.width * 0.85, c.y + c.height * 0.8, { steps: 4 });
    await page.mouse.up();
    const saved = page.waitForResponse((r) => r.url().endsWith(LEARNING_PATHS.diagram(first.id)) && r.request().method() === 'PUT');
    await page.getByTestId(`${T}-diagram-save`).click();
    const d = (await (await saved).json()) as LrnDiagramDto;
    expect(d.currentVersion).toBe(2);
    await expect(surface(page).locator('.lrn-nv-diagram img.lrn-diagram-svg')).toHaveAttribute('src', d.svgPath);
    await expect(page.getByTestId(LRN_TID.lesson.saveState)).toContainText(/تم الحفظ/, { timeout: 15_000 });
  });

  await test.step('the API holds the three nodes; a reload and the preview draw them; the SVG files are sandboxed', async () => {
    const saved = await api.getJson<LrnLessonDto>(LEARNING_PATHS.lesson(lesson.id));
    const blocks = (saved.body as unknown as { content: { type: string; attrs?: Record<string, unknown>; content?: unknown[] }[] }).content;
    // top-level: the callout (its text inside), then the molecule and the diagram after it
    expect(blocks.map((b) => b.type).filter((t) => t !== 'paragraph')).toEqual(['callout', 'molecule', 'diagram']);
    expect(blocks.find((b) => b.type === 'callout')).toMatchObject({ attrs: { tone: 'warning' }, content: [{ type: 'paragraph' }] });
    expect(blocks.find((b) => b.type === 'diagram')!.attrs).toEqual({ diagramId: first.id, version: 2, alt: 'دائرة بها مقاومة وسهم يوضح اتجاه القوة الدافعة', width: 100 });
    expect(blocks.find((b) => b.type === 'molecule')!.attrs).toMatchObject({ smiles: 'CC(O)=O', mediaId: expect.any(Number), alt: 'حمض الأسيتيك (الخليك)', width: 'auto' });
    await page.reload();
    await expect(surface(page).locator('.lrn-callout-warning')).toContainText('التيار يسري');
    await expect(surface(page).locator('.lrn-nv-diagram img.lrn-diagram-svg')).toBeVisible();
    await page.getByTestId(LRN_TID.lesson.preview).click();
    const preview = page.locator('.preview ecms-lrn-content');
    await expect(preview.locator('[role="note"].lrn-callout-warning .lrn-callout-title')).toContainText('تنبيه');
    const svg = preview.locator('figure.lrn-diagram img.lrn-diagram-svg');
    await expect(svg).toHaveAttribute('alt', 'دائرة بها مقاومة وسهم يوضح اتجاه القوة الدافعة');
    await expect.poll(() => svg.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(0);
    const mol = preview.locator('figure.lrn-molecule img');
    await expect.poll(() => mol.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(0);
    for (const src of [await svg.getAttribute('src'), await mol.getAttribute('src')]) {
      const r = await page.request.get(`${center.url}${src}`);
      expect(r.status(), src!).toBe(200);
      expect(r.headers()['content-type']).toMatch(/^image\/svg\+xml/);
      if (r.headers()['content-security-policy'] !== undefined) {
        // behind the front door (Caddy files.caddy): sandboxed, nosniff
        expect(r.headers()['content-security-policy']).toBe("default-src 'none'; sandbox");
        expect(r.headers()['x-content-type-options']).toBe('nosniff');
      }
      expect(await r.text()).not.toMatch(/<script|on[a-z]+=|href=/i);
    }
  });

  for (const l of ['ar', 'en'] as const) {
    for (const width of [390, 1440]) {
      await test.step(`axe: the editor with the callout tools, the diagram and molecule dialogs (${l}, ${width} px)`, async () => {
        await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
        await page.goto(`${center.url}/learning/lessons/${lesson.id}`);
        await lang(page, l);
        await expect(surface(page).locator('.lrn-nv-diagram img')).toBeVisible();
        await surface(page).locator('.lrn-callout p').first().click();
        await expect(page.getByTestId(`${T}-tool-callout-note`)).toBeVisible();
        if (width === 390) await expectNoSideScroll(page, `lesson ${l}`);
        expect(await axeCheck(page, `lesson ${l} ${width}`)).toEqual([]);
        await surface(page).locator('.lrn-nv-diagram').click();
        await expect(page.getByTestId(`${T}-diagram-canvas`).locator('[data-i]')).toHaveCount(4);
        expect(await axeCheck(page, `diagram ${l} ${width}`)).toEqual([]);
        await page.keyboard.press('Escape');
        await expect(page.getByTestId(`${T}-diagram`)).toBeHidden();
        await surface(page).locator('.lrn-nv-molecule').click();
        await expect(page.getByTestId(`${T}-molecule-preview`)).toBeVisible();
        expect(await axeCheck(page, `molecule ${l} ${width}`)).toEqual([]);
        await page.keyboard.press('Escape');
        await expect(page.getByTestId(`${T}-molecule`)).toBeHidden();
      });
    }
  }
  await lang(page, 'ar');
  expect(errors).toEqual([]);
});
