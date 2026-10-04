/**
 * Regression (round 4): center users and roles. Taiga's tuiCheckbox renders disabled when it has no NgControl, so the
 * new-user dialog offered no role to pick (and the roles matrix only looked editable). On a fresh center the owner adds
 * a user with two roles, swaps one of them, and toggles one permission of a non-owner role in the matrix (then toggles
 * it back); every change must survive a reload.
 *   E2E_PLATFORM_URL=… E2E_PLATFORM_EMAIL=… E2E_PLATFORM_PASSWORD=… npx playwright test e2e/users-roles.spec.ts
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { API, TID } from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { createCenter, uniqueCenter } from './helpers/platform.js';
import { pathIs } from './helpers/ui.js';

/** Test ids of the center settings «users» and «roles» sections (written in their templates). */
const SET = {
  userAdd: 'user-add',
  userName: 'user-name',
  userPhone: 'user-phone',
  userCreate: 'user-create-submit',
  userRole: (key: string) => `user-role-${key}`,
  userActions: (id: number) => `user-actions-${id}`,
  userRolesSave: 'user-roles-save',
  credentialsClose: 'credentials-close',
  roleTab: (key: string) => `role-${key}`,
  perm: (model: string, action: string) => `perm-${model}-${action}`,
};

const USER = { name: 'منى عبد الرحمن', phone: '01123456780' };
/** seeded roles: created with the first two, then accountant → teacher */
const FIRST = ['secretary', 'accountant'];
const SECOND = ['secretary', 'teacher'];
/** the secretary reads subjects but may not delete them (packages/shared/src/perms.ts) */
const PERM = { role: 'secretary', model: 'subject', action: 'delete' };

type RoleRec = { key: string; permissions: string[] };

/** Collects every console error and page error (the test expects none). */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** Role checkboxes of the open dialog: the listed keys are checked, every other one is not (all clickable). */
async function expectRoles(dialog: Locator, all: string[], checked: string[]): Promise<void> {
  for (const key of all) {
    const box = dialog.getByTestId(SET.userRole(key));
    await expect(box, key).toBeEnabled();
    if (checked.includes(key)) await expect(box, key).toBeChecked();
    else await expect(box, key).not.toBeChecked();
  }
}

async function openEditRoles(page: Page, userId: number): Promise<Locator> {
  await page.getByTestId(SET.userActions(userId)).click();
  await page.getByRole('option', { name: /تعديل الأدوار|Edit roles/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Loads the roles section afresh, selects PERM.role and returns the matrix checkbox of PERM. */
async function openPerm(page: Page, baseUrl: string): Promise<Locator> {
  await page.goto(`${baseUrl}/settings/center/roles`);
  await page.getByTestId(SET.roleTab(PERM.role)).click();
  await expect(page.getByTestId(SET.roleTab(PERM.role))).toHaveAttribute('aria-selected', 'true');
  const cell = page.getByTestId(SET.perm(PERM.model, PERM.action));
  await expect(cell).toBeEnabled();
  return cell;
}

async function saveRole(page: Page, roleId: number): Promise<void> {
  const saved = page.waitForResponse((r) => r.request().method() === 'PATCH' && pathIs(r.url(), API.record('role', roleId)));
  await page.getByTestId(TID.settings.save).click();
  const res = await saved;
  expect(res.ok(), `save role: HTTP ${res.status()} ${await res.text()}`).toBe(true);
}

test('center users: create with two roles, change them; roles matrix: toggle a permission and back', async ({ page }) => {
  test.skip(!ENV.platformEmail || !ENV.platformPassword, 'set E2E_PLATFORM_EMAIL and E2E_PLATFORM_PASSWORD to provision a center');
  test.setTimeout(4 * 60_000);
  const errors = watchErrors(page);

  const center = await test.step('platform admin creates a center', async () => {
    await loginAs(page, ENV.platformUrl, ENV.platformEmail!, ENV.platformPassword!);
    return createCenter(page, ENV.platformUrl, uniqueCenter());
  });
  const api = ApiSession.fromLogin(page, center.url, await loginAs(page, center.url, center.ownerPhone, center.ownerPassword));
  const roles = await api.search<RoleRec>('role', { fields: ['key', 'permissions'], limit: 50 });
  const roleId = (key: string): number => {
    const r = roles.records.find((x) => x.key === key);
    expect(r, `seeded role ${key}`).toBeDefined();
    return r!.id;
  };
  const ROLE_KEYS = [...new Set([...FIRST, ...SECOND])];
  const userRoles = async (id: number): Promise<number[]> =>
    (await api.getJson<{ roleIds: number[] }>(API.users.roles(id))).roleIds.toSorted((a, b) => a - b);
  const ids = (keys: string[]): number[] => keys.map(roleId).toSorted((a, b) => a - b);

  const userId = await test.step(`add «${USER.name}» as ${FIRST.join(' + ')}`, async () => {
    // «add» is shown before the roles have loaded: a click then must still get a dialog that lists them
    await page.route((url) => pathIs(url.toString(), API.search('role')), async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      await route.continue();
    }, { times: 1 });
    await page.goto(`${center.url}/settings/center/users`);
    await page.getByTestId(SET.userAdd).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByTestId(SET.userName).fill(USER.name);
    await dialog.getByTestId(SET.userPhone).fill(USER.phone);
    await expectRoles(dialog, ROLE_KEYS, []);

    // no role picked: the dialog says so and sends nothing
    let posted = false;
    const onRequest = (r: { method(): string; url(): string }) => {
      if (r.method() === 'POST' && pathIs(r.url(), '/api/users')) posted = true;
    };
    page.on('request', onRequest);
    await dialog.getByTestId(SET.userCreate).click();
    await expect(dialog.locator('tui-error').filter({ hasText: /\S/ })).toBeVisible();
    page.off('request', onRequest);
    expect(posted, 'no POST /api/users without a role').toBe(false);

    for (const key of FIRST) await dialog.getByTestId(SET.userRole(key)).check();
    await expectRoles(dialog, ROLE_KEYS, FIRST);
    await expect(dialog.locator('tui-error').filter({ hasText: /\S/ })).toHaveCount(0);

    const created = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), '/api/users'));
    await dialog.getByTestId(SET.userCreate).click();
    const res = await created;
    expect(res.ok(), `create user: HTTP ${res.status()} ${await res.text()}`).toBe(true);
    const { id } = (await res.json()) as { id: number };
    expect(JSON.parse(res.request().postData() ?? '{}')).toMatchObject({ name: USER.name, roleIds: expect.arrayContaining(ids(FIRST)) });

    // the one-time password dialog, then the new row in the list
    await page.getByTestId(SET.credentialsClose).click();
    await expect(page.getByTestId('users-table')).toContainText(USER.name);
    expect(await userRoles(id)).toEqual(ids(FIRST));
    return id;
  });

  await test.step('the user record shows both roles', async () => {
    const dialog = await openEditRoles(page, userId);
    await expectRoles(dialog, ROLE_KEYS, FIRST);
    await dialog.getByRole('button', { name: /إلغاء|Cancel/ }).click();
    await expect(dialog).toBeHidden();
  });

  await test.step(`change the roles to ${SECOND.join(' + ')}: saved and still there after a reload`, async () => {
    const dialog = await openEditRoles(page, userId);
    await expectRoles(dialog, ROLE_KEYS, FIRST);
    await dialog.getByTestId(SET.userRole('accountant')).uncheck();
    await dialog.getByTestId(SET.userRole('teacher')).check();
    await expectRoles(dialog, ROLE_KEYS, SECOND);

    const saved = page.waitForResponse((r) => r.request().method() === 'PUT' && pathIs(r.url(), API.users.roles(userId)));
    await dialog.getByTestId(SET.userRolesSave).click();
    const res = await saved;
    expect(res.ok(), `set roles: HTTP ${res.status()} ${await res.text()}`).toBe(true);
    await expect(dialog).toBeHidden();
    expect(await userRoles(userId)).toEqual(ids(SECOND));

    await page.reload();
    const again = await openEditRoles(page, userId);
    await expectRoles(again, ROLE_KEYS, SECOND);
    await again.getByRole('button', { name: /إلغاء|Cancel/ }).click();
  });

  const perm = `${PERM.model}:${PERM.action}`;
  const permsOf = async (): Promise<string[]> => (await api.get<RoleRec>('role', roleId(PERM.role))).permissions;
  expect(await permsOf(), `${PERM.role} starts without ${perm}`).not.toContain(perm);

  await test.step(`roles matrix: give ${PERM.role} ${perm}, save, reload`, async () => {
    const cell = await openPerm(page, center.url);
    await expect(cell).not.toBeChecked();
    // the subject row is partly granted (read): its header is the tri-state «some»
    const rowHead = cell.locator('xpath=ancestor::tr[1]').locator('th input[type=checkbox]');
    await expect(rowHead).toHaveJSProperty('indeterminate', true);
    await cell.check();
    await expect(cell).toBeChecked();
    await saveRole(page, roleId(PERM.role));
    expect(await permsOf()).toContain(perm);
    await expect(await openPerm(page, center.url)).toBeChecked();
  });

  await test.step(`roles matrix: take ${perm} back, save, reload`, async () => {
    const cell = await openPerm(page, center.url);
    await cell.uncheck();
    await expect(cell).not.toBeChecked();
    await saveRole(page, roleId(PERM.role));
    expect(await permsOf()).not.toContain(perm);
    await expect(await openPerm(page, center.url)).not.toBeChecked();
  });

  expect(errors, 'browser console errors').toEqual([]);
});
