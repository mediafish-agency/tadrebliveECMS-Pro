/**
 * Read-only smoke checks, safe against production (G3):
 *   E2E_BASE_URL=https://demo.ecms.tadreb.live E2E_LOGIN=010… E2E_PASSWORD=… npm run e2e:smoke
 * Nothing is created or changed; only the session's own refresh token rotates.
 */
import { expect, test, type Page } from '@playwright/test';
import { TID, studentModel } from '@ecms/shared';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { ListPage } from './helpers/list.js';
import { readFirstSheet } from './helpers/xlsx.js';

test.describe('smoke @smoke', () => {
  test.skip(!ENV.login || !ENV.password, 'set E2E_LOGIN and E2E_PASSWORD (a center user) to run the smoke suite');

  let students: ListPage;

  async function signIn(page: Page): Promise<void> {
    await loginAs(page, ENV.baseUrl, ENV.login!, ENV.password!);
    students = new ListPage(page, ENV.baseUrl, 'student');
  }

  test('login, students list, search and open a record @smoke', async ({ page }) => {
    await test.step('login', () => signIn(page));

    await test.step('open the students list', async () => {
      await students.open();
      expect(await students.total()).toBeGreaterThanOrEqual(0);
    });

    await test.step(`search «${ENV.smokeSearch}» by name`, async () => {
      await students.search(ENV.smokeSearch, 'nameAr');
      await expect(students.facets.filter({ hasText: ENV.smokeSearch })).toBeVisible();
    });

    await test.step('open the first record', async () => {
      if ((await students.rows.count()) === 0) {
        await expect(page.getByTestId(TID.list.empty)).toBeVisible();
        test.info().annotations.push({ type: 'note', description: `no student matches «${ENV.smokeSearch}»` });
        return;
      }
      const id = await students.openRow(0);
      expect(id).toBeGreaterThan(0);
      await expect(page.getByTestId(TID.form.field('nameAr'))).toBeVisible();
    });
  });

  test('export the students list @smoke', async ({ page }, testInfo) => {
    await signIn(page);
    await students.open();
    // the export dialog disables «تصدير» for an empty list
    test.skip((await students.total()) === 0, 'the center has no students to export');
    const download = await students.exportXlsx();
    const file = testInfo.outputPath(download.suggestedFilename() || 'students.xlsx');
    await download.saveAs(file);

    const sheet = await readFirstSheet(file);
    const name = studentModel.fields['nameAr']!.label;
    expect(sheet.headers.some((h) => h === name.ar || h === name.en), `a «${name.ar}» column`).toBe(true);
    expect(sheet.rows.length).toBe(Math.min(await students.total(), 50_000));
  });
});
