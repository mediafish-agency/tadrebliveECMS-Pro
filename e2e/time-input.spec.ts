/**
 * <ecms-time-input> under a real keyboard in Chromium: the 12-hour typing rules of docs/DESIGN.md, on the design showcase
 * (/design: no login, its form value printed as JSON under the fields). No data is created.
 *   E2E_BASE_URL=http://uidemo.ecms.localhost:4300 npx playwright test e2e/time-input.spec.ts
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fillTime } from './helpers/ui.js';

type Period = 'am' | 'pm';

/** The showcase's «من الساعة» field, its native input, and the form value it stores. */
function timeField(page: Page) {
  const host = page.locator('ecms-time-input').first();
  const input = host.locator('input');
  const card = page.locator('section', { has: host }).last();
  const stored = async (): Promise<unknown> => JSON.parse((await card.locator('code.value').textContent()) ?? '{}')['startTime'];
  const period = (p: Period): Locator => host.locator(`[data-period="${p}"]`);
  return { host, input, stored, period };
}

/** Opens the showcase; `errors` collects every console error and page error (each test expects none). */
async function open(page: Page): Promise<ReturnType<typeof timeField> & { errors: string[] }> {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/design');
  const f = timeField(page);
  await expect(f.input).toBeVisible();
  return { ...f, errors };
}

/** Empties the field the way a user does (select all + Backspace). */
async function clear(input: Locator): Promise<void> {
  await input.click();
  await input.press('ControlOrMeta+a');
  await input.press('Backspace');
  await expect(input).toHaveValue('');
}

test.describe('ecms-time-input keyboard', () => {
  test('typing is 12-hour: the stored HH:mm follows the ص/م toggle', async ({ page }) => {
    const f = await open(page);
    const cases: [keys: string, shown: string, am: string, pm: string][] = [
      ['1:30', '01:30', '01:30', '13:30'],
      ['2:00', '02:00', '02:00', '14:00'],
      ['12:15', '12:15', '00:15', '12:15'],
      ['9', '09:00', '09:00', '21:00'],
      ['10:5', '10:50', '10:50', '22:50'],
      ['٤:٣٠', '04:30', '04:30', '16:30'],
      ['1:45', '01:45', '01:45', '13:45'],
      ['130', '01:30', '01:30', '13:30'],
    ];
    for (const [keys, shown, am, pm] of cases) {
      await test.step(`«${keys}»`, async () => {
        await clear(f.input);
        await f.input.pressSequentially(keys);
        await f.input.blur();
        await expect(f.input).toHaveValue(shown);
        await f.period('am').click();
        await expect.poll(f.stored, { message: `«${keys}» ص` }).toBe(am);
        await f.period('pm').click();
        await expect.poll(f.stored, { message: `«${keys}» م` }).toBe(pm);
      });
    }
    expect(f.errors).toEqual([]);
  });

  test('Backspace and fixing a digit in place', async ({ page }) => {
    const f = await open(page);
    const caret = (at: number) => f.input.evaluate((el, i) => (el as HTMLInputElement).setSelectionRange(i, i), at);
    await clear(f.input);
    await f.input.pressSequentially('4');
    await expect(f.input).toHaveValue('04:');
    await f.input.press('Backspace'); // the added colon goes with the hour digit
    await expect(f.input).toHaveValue('0');
    await f.input.pressSequentially('5:15');
    await expect(f.input).toHaveValue('05:15');
    await caret(3);
    await f.input.pressSequentially('4'); // overwrites the 1
    await expect(f.input).toHaveValue('05:45');
    await caret(0);
    await f.input.pressSequentially('9'); // a first hour digit of 2–9 is the whole hour
    await expect(f.input).toHaveValue('09:45');
    await f.period('am').click();
    await expect.poll(f.stored).toBe('09:45');
    expect(f.errors).toEqual([]);
  });

  test('24h hours convert and set the period; 01–12 keep the toggle; a written period wins', async ({ page }) => {
    const f = await open(page);
    for (const [keys, want] of [['16:00', '16:00'], ['13:00', '13:00'], ['20:30', '20:30'], ['00:15', '00:15']] as const) {
      await test.step(`typed «${keys}» with ص on`, async () => {
        await clear(f.input);
        await f.period('am').click();
        await f.input.pressSequentially(keys);
        await f.input.blur();
        await expect.poll(f.stored).toBe(want);
      });
    }
    const filled: [text: string, toggle: Period, want: string][] = [
      ['21:00', 'am', '21:00'],
      ['09:00', 'pm', '21:00'],
      ['09:00', 'am', '09:00'],
      ['9:00 am', 'pm', '09:00'],
      ['4:30 pm', 'am', '16:30'],
    ];
    for (const [text, toggle, want] of filled) {
      await test.step(`fill «${text}» with ${toggle}`, async () => {
        await clear(f.input);
        await f.period(toggle).click();
        await f.input.fill(text);
        await f.input.blur();
        await expect.poll(f.stored).toBe(want);
      });
    }
    await test.step('a period word from a phone keyboard (no key event) sets the period alone', async () => {
      await clear(f.input);
      await f.input.pressSequentially('4:15');
      await f.period('pm').click();
      await expect.poll(f.stored).toBe('16:15');
      await page.keyboard.insertText('ص');
      await expect(f.input).toHaveValue('04:15');
      await expect(f.period('am')).toHaveAttribute('aria-checked', 'true');
      await expect.poll(f.stored).toBe('04:15');
    });
    await test.step('fillTime sets the toggle for a morning time', async () => {
      await clear(f.input);
      await f.period('pm').click();
      await fillTime(f.input, '09:00');
      await expect.poll(f.stored).toBe('09:00');
    });
    expect(f.errors).toEqual([]);
  });

  test('the ص/م group is named after its field', async ({ page }) => {
    const f = await open(page);
    await expect(f.host.getByRole('radiogroup')).toHaveAttribute('aria-label', 'من الساعة: صباحًا أو مساءً');
    expect(f.errors).toEqual([]);
  });

  test('compact toggle: Enter/Space flip the period and keep the focus', async ({ page }) => {
    const f = await open(page);
    await clear(f.input);
    await f.input.pressSequentially('4:15');
    await f.period('pm').click();
    // a narrow field (schedule rows on a phone) shows only the active period
    await f.host.evaluate((el) => ((el as HTMLElement).style.inlineSize = '120px'));
    await expect(f.period('am')).toBeHidden();
    await f.period('pm').focus();
    await page.keyboard.press('Enter');
    await expect(f.period('am')).toBeFocused();
    await expect(f.period('pm')).toBeHidden();
    await expect.poll(f.stored).toBe('04:15');
    await page.keyboard.press('Space');
    await expect(f.period('pm')).toBeFocused();
    await expect.poll(f.stored).toBe('16:15');
    await page.keyboard.press('ArrowLeft');
    await expect(f.period('am')).toBeFocused();
    await expect.poll(f.stored).toBe('04:15');
    expect(f.errors).toEqual([]);
  });
});
