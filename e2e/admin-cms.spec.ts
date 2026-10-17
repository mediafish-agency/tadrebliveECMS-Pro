/**
 * The CMS editor end to end, at the door (docs/SAAS-DESIGN.md §1.4, §5.3; Acceptance «live in ≤ 5 s with no deploy,
 * and version restore works»), as a member of the `content` role (its home is the pages list):
 *  1. the page «من نحن» opens in the editor; a click on a section INSIDE the sandboxed preview selects it in the outline
 *     and the inspector (postMessage, the frame never touches the console);
 *  2. the hero's Arabic title is edited → autosaved → the preview shows it → «نشر» → the public /about shows it within
 *     5 s (the API's purge after commit), English untouched;
 *  3. «السجل» → restoring the version before → «نشر» → the public page is back to the old title within 5 s.
 */
import { expect, test, type FrameLocator, type Page } from '@playwright/test';
import { API, TID, type CmsPageDto, type CmsPageListItem } from '@ecms/shared';
import { DOOR, consolePath, createStaff, freshPage, ownerApi, runStamp, signIn, type Watch } from './helpers/door.js';

test.describe.configure({ mode: 'serial' });

const SLUG = 'about';
const HERO = 'abouthero';
const OTHER = 'aboutbeliefs';
let page: Page;
let w: Watch;
let pageId = 0;
let original = '';
let edited = '';
let versionBefore = 0;
const startedAt = Date.now();

const preview = (): FrameLocator => page.frameLocator(`[data-testid="${TID.cms.preview}"]`);
const titleAr = () => page.getByTestId(`${TID.cms.field('title')}-ar`);

/** The public page's HTML at the door, polled until `pred` holds; the time it took (ms). */
async function liveWithin(request: import('@playwright/test').APIRequestContext, pred: (html: string) => boolean, what: string): Promise<number> {
  const started = Date.now();
  await expect.poll(async () => pred(await (await request.get(`${DOOR.url}/${SLUG}`)).text()), {
    timeout: 5_000, intervals: [200, 300, 500], message: `${what} on ${DOOR.url}/${SLUG} within 5 s`,
  }).toBe(true);
  return Date.now() - started;
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(2 * 60_000);
  const owner = await ownerApi();
  const pages = await owner.get<CmsPageListItem[]>(API.platform.cms.pages);
  pageId = pages.find((p) => p.slug === SLUG)!.id;
  const draft = await owner.get<CmsPageDto>(API.platform.cms.pageDraft(pageId));
  versionBefore = draft.publishedVersionNo ?? 0;
  expect(versionBefore, 'the seeded page is published').toBeGreaterThan(0);
  const hero = draft.draft.sections.find((s) => s.id === HERO)!;
  original = (hero.data as { title: { ar: string } }).title.ar.replace(/ · e2e \w+$/, '');

  const member = await createStaff(owner, 'content');
  const fresh = await freshPage(browser);
  page = fresh.page;
  w = fresh.w;
  // Phase 7: the console on its own host at the door (DOOR.consoleUrl), or under the platform's /admin without one
  await signIn(page, DOOR.consoleUrl, member.email, member.password);
  await expect.poll(() => new URL(page.url()).pathname).toBe(consolePath(DOOR, '/content/pages'));
});

test.afterAll(async () => {
  await page?.context().close();
  expect(w.errors, 'console errors').toEqual([]);
  expect(w.googleOrMeta).toEqual([]);
});

test('the editor: a click in the sandboxed preview selects that section in the outline and the inspector', async () => {
  await page.getByTestId(TID.cms.pageRow(pageId)).click();
  await expect(page.getByTestId(TID.cms.outline)).toBeVisible();
  await expect(preview().locator(`[data-section-id="${HERO}"]`)).toBeVisible({ timeout: 15_000 });
  // the frame is sandboxed (opaque origin): no cookies, no access to the console
  await expect(page.getByTestId(TID.cms.preview)).toHaveAttribute('sandbox', /allow-scripts/);

  await preview().locator(`[data-section-id="${OTHER}"] h2`).first().click();
  await expect(page.getByTestId(TID.cms.section(OTHER))).toHaveAttribute('aria-current', 'true');
  await expect(titleAr()).toHaveValue('ما نؤمن به');

  await preview().locator(`[data-section-id="${HERO}"] h1`).click();
  await expect(page.getByTestId(TID.cms.section(HERO))).toHaveAttribute('aria-current', 'true');
  await expect(titleAr()).toHaveValue(original);
});

test('edit → autosave → the preview shows it → «نشر» → live on /about within 5 s', async ({ request }) => {
  edited = `${original} · e2e ${runStamp()}`;
  const saved = page.waitForResponse((r) => new URL(r.url()).pathname === API.platform.cms.pageDraft(pageId) && r.request().method() === 'PUT');
  await titleAr().fill(edited);
  expect((await saved).status()).toBe(200);
  await expect(page.getByTestId(TID.cms.saved)).toBeVisible();
  await expect(preview().locator(`[data-section-id="${HERO}"] h1`)).toHaveText(edited, { timeout: 10_000 });
  // not live yet: a draft
  expect(await (await request.get(`${DOOR.url}/${SLUG}`)).text()).not.toContain(edited);

  await page.getByTestId(TID.cms.publish).click();
  const published = page.waitForResponse((r) => new URL(r.url()).pathname === API.platform.cms.pagePublish(pageId));
  await page.getByTestId(TID.cms.publishNow).click();
  expect((await published).status()).toBe(200);
  const ms = await liveWithin(request, (html) => html.includes(edited), 'the new title');
  console.log(`published title live after ${ms} ms`);
  // English untouched
  const en = await (await request.get(`${DOOR.url}/en/${SLUG}`)).text();
  expect(en).not.toContain('e2e ');
});

test('«السجل» → restore the version before → «نشر» → the old title is live again within 5 s', async ({ request }) => {
  await page.getByTestId(TID.cms.history).click();
  await page.getByTestId(TID.cms.restore(versionBefore)).click();
  await page.getByTestId('confirm-ok').click();
  await expect(titleAr()).toHaveValue(original, { timeout: 10_000 });
  await expect(preview().locator(`[data-section-id="${HERO}"] h1`)).toHaveText(original, { timeout: 10_000 });

  await page.getByTestId(TID.cms.publish).click();
  const published = page.waitForResponse((r) => new URL(r.url()).pathname === API.platform.cms.pagePublish(pageId));
  await page.getByTestId(TID.cms.publishNow).click();
  expect((await published).status()).toBe(200);
  const ms = await liveWithin(request, (html) => !html.includes(edited) && html.includes(original), 'the restored title');
  console.log(`restored title live after ${ms} ms`);

  const versions = await (await ownerApi()).get<{ versionNo: number }[]>(API.platform.cms.pageVersions(pageId));
  expect(Math.max(...versions.map((v) => v.versionNo)), 'two new versions: the edit, then the restore').toBe(versionBefore + 2);
  // audited: both publishes and the restore
  const audit = await (await ownerApi()).search<{ action: string; at: string }>('platform-audit', { limit: 50, order: 'id desc', fields: ['action', 'at'] });
  const recent = audit.records.filter((r) => Date.parse(r.at) >= startedAt - 1_000).map((r) => r.action);
  expect(recent.filter((a) => a === 'cms.page.publish'), 'audited publishes').toHaveLength(2);
  expect(recent, 'audited restore').toContain('cms.page.restore');
});
