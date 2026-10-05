/**
 * Regression: an opened record shows the display name of every many2one field and is not dirty. Taiga's textfield
 * binds its text to the <input> only after the first render; a record written into the combobox before that was wiped
 * (blank inputs, ~7 loads in 8) and could mark the form dirty. Reads /m/group/1 of the uidemo center (nothing is saved).
 *   E2E_BASE_URL=http://uidemo.ecms.localhost:4300 npx playwright test e2e/m2o-display.spec.ts
 */
import { expect, test, type Page } from '@playwright/test';
import { TID, type M2O } from '@ecms/shared';
import { ApiSession } from './helpers/api.js';
import { loginAs } from './helpers/auth.js';
import { watchNetwork } from './helpers/ui.js';
import { ENV } from './helpers/env.js';

const DEMO = { login: '01000000009', password: 'UiDemo2026x' };
const LOADS = 3;

const isM2O = (v: unknown): v is M2O => typeof v === 'object' && v !== null && 'id' in v && 'display' in v;

/** Collects every console error and page error (the test expects none). */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

test('opened group: every many2one shows its display name and the form stays clean', async ({ page }) => {
  const errors = watchErrors(page);
  const net = watchNetwork(page);
  const api = ApiSession.fromLogin(page, ENV.baseUrl, await loginAs(page, ENV.baseUrl, DEMO.login, DEMO.password));
  const record = await api.get('group', 1);
  const expected = Object.entries(record).filter((e): e is [string, M2O] => isM2O(e[1]));
  expect(expected.length, 'group 1 has many2one values').toBeGreaterThanOrEqual(3);

  for (let load = 1; load <= LOADS; load++) {
    await page.goto('/m/group/1');
    await expect(page.getByTestId(TID.form.root)).toBeVisible();
    const inputs = page.locator('ecms-m2o-autocomplete input');
    await expect(inputs.first()).toBeVisible();

    const check = async (): Promise<void> => {
      let shown = 0;
      for (const [name, value] of expected) {
        const input = page.getByTestId(TID.form.field(name)).locator('ecms-m2o-autocomplete input');
        if ((await input.count()) === 0) continue; // not an editable many2one on this form
        await expect(input, `load ${load}: ${name}`).toHaveValue(value.display);
        shown++;
      }
      expect(shown, `load ${load}: many2one inputs checked`).toBeGreaterThanOrEqual(3);
      for (const value of await inputs.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))) {
        expect(value, `load ${load}: no blank many2one`).not.toBe('');
      }
      await expect(page.getByTestId(TID.form.save), `load ${load}: form not dirty`).toBeHidden();
    };

    await check();
    // nothing may reset the text (or dirty the form) once the page has settled either (not «networkidle»: the
    // notifications stream is always open)
    await net.quiet();
    await check();
  }
  expect(errors).toEqual([]);
});
