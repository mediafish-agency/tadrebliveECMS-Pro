/**
 * «اشتراك المركز» read_only (docs/SAAS-DESIGN.md §4.3; B2's gate): on a fresh center that the platform forces into
 * `read_only` (billing on, «فرض حالة»), the owner still works with the data:
 *   1. the shell shows the read-only banner;
 *   2. the student list loads, a search narrows it, a record opens, a group-by groups it (read_group) and the export
 *      downloads a file — with NO 402 answer and no console error (the engine's search / read_group / name_search are
 *      @ReadOnlySafe, the export @BillingAccess);
 *   3. a save answers 402 subscription_read_only exactly once: the read-only notice shows, the form stays (no crash).
 *   E2E_PLATFORM_URL=http://ecms.localhost:4320 E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/read-only-browse.spec.ts
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { API, TID, type RecordData } from '@ecms/shared';
import { PlatformApi, watchAccess } from './helpers/access.js';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { FormPage } from './helpers/form.js';
import { ListPage } from './helpers/list.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';

const TAG = 'قراءة';
const NAMES = [`سارة ${TAG} أحمد`, `مريم ${TAG} محمود`, `يوسف ${TAG} علي`];

/** billing back off once the spec is done (the other suites run with it off) */
let restoreBilling: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  await restoreBilling?.();
  restoreBilling = null;
});

test('read_only: the owner browses lists, opens a record, groups and exports; a save is refused once, politely', async ({ page }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(5 * 60_000);
  const watch = watchAccess(page.context());

  const { center, platform } = await test.step('platform admin creates a center (a standard trial)', async () => {
    const auth = await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    const c = await createCenter(page, ENV.platformUrl, uniqueCenter());
    return { center: c, platform: new PlatformApi(page.request, ENV.platformUrl, auth.accessToken) };
  });

  const owner = await test.step('the owner signs in; three students (API)', async () => {
    const s = ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword));
    const grade = (await s.search('grade', { order: 'sequence asc', limit: 1, fields: ['id'] })).records[0]!;
    for (const nameAr of NAMES) await s.post<RecordData>(API.m('student'), { nameAr, gradeId: grade.id });
    return s;
  });

  await test.step('the platform forces the center into read_only', async () => {
    const id = await platform.tenantId(center.slug);
    restoreBilling = await platform.enableBilling();
    await platform.forceState(id, 'read_only');
  });

  watch.reset();
  const list = new ListPage(page, center.url, 'student');
  let recordId = 0;

  await test.step('the shell says read-only', async () => {
    await page.goto(`${center.url}/`);
    await expect(page.getByTestId(TID.shell.sidebar)).toBeVisible();
    await expect(page.getByTestId(TID.subscription.banner)).toHaveAttribute('data-kind', 'readOnly');
  });

  await test.step('list, search, a record, group-by: all served', async () => {
    await list.open();
    await list.search(TAG);
    await list.expectTotal(NAMES.length);
    recordId = await list.openRow(0);
    await expect(page.getByTestId(TID.form.root)).toBeVisible();
    await list.open();
    await list.groupBy('gradeId');
  });

  await test.step('the export downloads a file', async () => {
    await list.open();
    await list.search(TAG);
    const download = await list.exportXlsx();
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
    const bytes = readFileSync((await download.path())!);
    expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK'); // a zip: the xlsx itself, not an error page
  });

  await test.step('no 402 and no console error while browsing', async () => {
    expect(watch.gated).toEqual([]);
    expect(watch.errors).toEqual([]);
    for (const k of [`POST ${API.search('student')}`, `POST ${API.readGroup('student')}`, `POST ${API.export('student')}`]) {
      expect(watch.api, k).toContain(k);
    }
  });

  await test.step('a save: one 402 subscription_read_only, the read-only notice, the form stays', async () => {
    watch.reset();
    const before = String((await owner.get('student', recordId))['nameAr']);
    const form = new FormPage(page, center.url, 'student');
    await form.open(recordId);
    await form.set('nameAr', `${before} معدّل`);
    const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && new URL(r.url()).pathname === API.record('student', recordId));
    await page.getByTestId(TID.form.save).click();
    const res = await saved;
    expect(res.status()).toBe(402);
    expect(((await res.json()) as { code: string }).code).toBe('subscription_read_only');
    await expect(page.getByText('لا يمكن حفظ التعديلات حتى يُجدَّد اشتراك المركز', { exact: false })).toBeVisible();
    await expect(page.getByTestId(TID.form.root)).toBeVisible();
    expect(watch.gated).toEqual([`PATCH ${API.record('student', recordId)}`]);
    // the browser logs the refused request itself («Failed to load resource … 402»); nothing else
    expect(watch.errors.filter((e) => !/status of 402/.test(e))).toEqual([]);
    // nothing changed
    expect((await owner.get('student', recordId))['nameAr']).toBe(before);
  });
});
