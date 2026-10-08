/**
 * <ecms-time-input> under a real keyboard, mouse and clipboard in Chromium, in Arabic and English: PARSE ON COMMIT
 * (docs/DESIGN.md, «Time parsing»). While the field has the focus its text stays exactly as typed and the caret stays
 * where the user put it; blur, Enter, the ص/م toggle (or a/p, ص/م keys) read the text and show «hh:mm» + the period.
 * Mostly on the design showcase (/design: no login; its form value is printed as JSON under the fields); the last test
 * reads the group form's schedule summary on /m/group/1 of the uidemo center (nothing is saved).
 * Needs a dev server (`ng serve`): /design exists only in a dev build (isDevMode(), app.routes.ts), so against a
 * production build or behind the real Caddy the showcase tests skip themselves.
 *   E2E_BASE_URL=http://uidemo.ecms.localhost:4363 npx playwright test e2e/time-input.spec.ts
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { TID } from '@ecms/shared';
import { loginAs, switchLanguage } from './helpers/auth.js';
import { ENV } from './helpers/env.js';
import { expectTextContains } from './helpers/ui.js';

type Lang = 'ar' | 'en';
type Period = 'am' | 'pm';
const COPY = {
  ar: { am: 'ص', pm: 'م', error: 'الوقت غير صحيح', group: 'من الساعة: صباحًا أو مساءً' },
  en: { am: 'AM', pm: 'PM', error: 'Invalid time', group: 'من الساعة: AM or PM' },
} as const;
const DEMO = { login: '01000000009', password: 'UiDemo2026x' };

/** The showcase's «من الساعة» field: its native input, the form value it stores, the toggle and the error under it. */
interface Field {
  page: Page;
  host: Locator;
  input: Locator;
  stored: () => Promise<unknown>;
  period: (p: Period) => Locator;
  error: Locator;
  errors: string[];
}

/** Collects every console error and page error (each test expects none). */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

async function openDesign(page: Page, lang: Lang): Promise<Field> {
  const errors = watchErrors(page);
  await page.goto('/design');
  // a production build has no /design route: the router redirects it away
  await page.waitForFunction(() => location.pathname !== '/design' || !!document.querySelector('ecms-time-input'));
  test.skip(new URL(page.url()).pathname !== '/design', '/design exists only in a dev build (ng serve)');
  if (lang === 'en') {
    await page.getByRole('button', { name: 'English', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  }
  const host = page.locator('ecms-time-input').first();
  const input = host.locator('input');
  const card = page.locator('section', { has: host }).last();
  const stored = async (): Promise<unknown> => JSON.parse((await card.locator('code.value').textContent()) ?? '{}')['startTime'];
  await expect(input).toBeVisible();
  return { page, host, input, stored, period: (p) => host.locator(`[data-period="${p}"]`), error: host.locator('tui-error'), errors };
}

/** Sets the field the way e2e helpers do (fill + blur) and checks what it stores and shows. */
async function set(f: Field, text: string, stored: string, shown: string, period: Period): Promise<void> {
  await f.input.fill(text);
  await f.input.blur();
  await expectCommitted(f, stored, shown, period);
}

async function expectCommitted(f: Field, stored: string | null, shown: string, period: Period): Promise<void> {
  await expect.poll(f.stored, { message: `stored for «${shown}»` }).toBe(stored);
  await expect(f.input).toHaveValue(shown);
  await expect(f.period(period)).toHaveAttribute('aria-checked', 'true');
}

/** While focused: the text is exactly what was typed and the caret is where the keys left it. */
async function expectRaw(f: Field, text: string, caret: number): Promise<void> {
  await expect(f.input).toHaveValue(text);
  await expect(f.input).toBeFocused();
  expect(await f.input.evaluate((el) => (el as HTMLInputElement).selectionStart), `caret in «${text}»`).toBe(caret);
}

/**
 * A real mouse click between characters `i - 1` and `i` of the field's text. The x position is measured with a copy of
 * the input's text styles (font, tabular digits, letter spacing) and its alignment (end in Arabic, start in English).
 */
async function clickAt(f: Field, i: number): Promise<void> {
  const x = await f.input.evaluate((el, at) => {
    const input = el as HTMLInputElement;
    const cs = getComputedStyle(input);
    const probe = document.createElement('span');
    for (const k of ['font', 'fontVariantNumeric', 'letterSpacing', 'fontFeatureSettings'] as const) probe.style[k] = cs[k];
    probe.style.position = 'absolute';
    probe.style.whiteSpace = 'pre';
    probe.style.visibility = 'hidden';
    document.body.append(probe);
    const width = (t: string): number => {
      probe.textContent = t;
      return probe.getBoundingClientRect().width;
    };
    const full = width(input.value);
    const prefix = width(input.value.slice(0, at));
    probe.remove();
    const box = input.getBoundingClientRect();
    const alignEnd = cs.textAlign === 'end' || cs.textAlign === 'right';
    const start = alignEnd ? box.right - parseFloat(cs.paddingRight) - full : box.left + parseFloat(cs.paddingLeft);
    return start + prefix - box.left;
  }, i);
  const box = (await f.input.boundingBox())!;
  await f.input.click({ position: { x, y: box.height / 2 } });
}

for (const lang of ['ar', 'en'] as const) {
  test.describe(`ecms-time-input (${lang})`, () => {
    test('fill(«16:00») + blur stores 16:00 and shows 04:00 + the period', async ({ page }) => {
      const f = await openDesign(page, lang);
      await f.input.fill('');
      await f.input.blur();
      await expect.poll(f.stored).toBeNull();
      await set(f, '16:00', '16:00', '04:00', 'pm');
      await expect(f.period('pm')).toHaveText(COPY[lang].pm);
      expect(f.errors).toEqual([]);
    });

    test('clicking into a value at every caret position edits it in place (no caret jumps, no rewriting)', async ({ page }) => {
      const f = await openDesign(page, lang);
      await set(f, '06:00 ص', '06:00', '06:00', 'am');

      await clickAt(f, 5); // end
      await expectRaw(f, '06:00', 5);
      await f.input.press('Backspace');
      await f.input.press('Backspace');
      await expectRaw(f, '06:', 3);
      await f.input.pressSequentially('30');
      await expectRaw(f, '06:30', 5);
      await f.input.blur();
      await expectCommitted(f, '06:30', '06:30', 'am');

      await clickAt(f, 1); // after the first digit
      await expectRaw(f, '06:30', 1);
      await f.input.press('Backspace');
      await expectRaw(f, '6:30', 0);
      await f.input.pressSequentially('1');
      await expectRaw(f, '16:30', 1);
      await f.input.blur();
      await expectCommitted(f, '16:30', '04:30', 'pm'); // a 24-hour hour sets the period

      await clickAt(f, 2); // before the colon
      await expectRaw(f, '04:30', 2);
      await f.input.press('Backspace');
      await f.input.pressSequentially('5');
      await expectRaw(f, '05:30', 2);
      await f.input.press('Enter'); // Enter commits too; the focus stays
      await expect(f.input).toBeFocused();
      await expectCommitted(f, '17:30', '05:30', 'pm');

      await clickAt(f, 3); // after the colon
      await expectRaw(f, '05:30', 3);
      await f.input.press('Delete');
      await f.input.pressSequentially('4');
      await expectRaw(f, '05:40', 4);

      await clickAt(f, 4); // inside the minutes
      await expectRaw(f, '05:40', 4);
      await f.input.press('Delete');
      await f.input.pressSequentially('5');
      await expectRaw(f, '05:45', 5);
      await f.input.blur();
      await expectCommitted(f, '17:45', '05:45', 'pm');

      await clickAt(f, 0); // start: a digit typed there makes «105:45», which is not a time
      await expectRaw(f, '05:45', 0);
      await f.input.pressSequentially('1');
      await expectRaw(f, '105:45', 1);
      await f.input.blur();
      await expect(f.input).toHaveValue('105:45'); // kept as typed
      await expect(f.error).toContainText(COPY[lang].error);
      await expect.poll(f.stored).toBe('105:45'); // never a guessed time: the form is invalid until it is fixed
      await clickAt(f, 1);
      await f.input.press('Backspace');
      await expectRaw(f, '05:45', 0);
      await f.input.blur();
      await expectCommitted(f, '17:45', '05:45', 'pm');
      await expect(f.error).not.toContainText(COPY[lang].error);
      expect(f.errors).toEqual([]);
    });

    test('select all + type replaces the value; the toggle decides 1–12', async ({ page }) => {
      const f = await openDesign(page, lang);
      await set(f, '05:45 م', '17:45', '05:45', 'pm');
      await f.input.click();
      await f.input.press('ControlOrMeta+a');
      await f.input.pressSequentially('9');
      await expectRaw(f, '9', 1);
      await f.input.blur();
      await expectCommitted(f, '21:00', '09:00', 'pm');
      await f.period('am').click();
      await expectCommitted(f, '09:00', '09:00', 'am');
      expect(f.errors).toEqual([]);
    });

    test('colon-less «1430» is 14:30 whatever the toggle says', async ({ page }) => {
      const f = await openDesign(page, lang);
      for (const toggle of ['am', 'pm'] as const) {
        await set(f, `06:00 ${toggle}`, toggle === 'am' ? '06:00' : '18:00', '06:00', toggle);
        await f.input.click();
        await f.input.press('ControlOrMeta+a');
        await f.input.pressSequentially('1430');
        await expectRaw(f, '1430', 4);
        await expect(f.period(toggle)).toHaveAttribute('aria-checked', 'true'); // nothing is read before the commit
        await f.input.blur();
        await expectCommitted(f, '14:30', '02:30', 'pm');
      }
      await f.input.click();
      await f.input.press('ControlOrMeta+a');
      await f.input.pressSequentially('0930'); // hour 09: the toggle's period (now م)
      await f.input.blur();
      await expectCommitted(f, '21:30', '09:30', 'pm');
      expect(f.errors).toEqual([]);
    });

    test('«12:15» typed over «06:00» follows the toggle: 00:15 ص, 12:15 م', async ({ page }) => {
      const f = await openDesign(page, lang);
      for (const [toggle, want] of [['am', '00:15'], ['pm', '12:15']] as const) {
        await set(f, `06:00 ${toggle}`, toggle === 'am' ? '06:00' : '18:00', '06:00', toggle);
        await f.input.click();
        await f.input.press('ControlOrMeta+a');
        await f.input.pressSequentially('12:15');
        await expectRaw(f, '12:15', 5);
        await f.input.blur();
        await expectCommitted(f, want, '12:15', toggle);
      }
      await f.period('am').click();
      await expectCommitted(f, '00:15', '12:15', 'am');
      expect(f.errors).toEqual([]);
    });

    test('pasting «4:30 م» keeps the text until the commit, then stores 16:30', async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      const f = await openDesign(page, lang);
      await set(f, '06:00 ص', '06:00', '06:00', 'am');
      for (const text of ['4:30 م', '4:30 pm', '٤:٣٠ م']) {
        await page.evaluate((t) => navigator.clipboard.writeText(t), text);
        await f.input.click();
        await f.input.press('ControlOrMeta+a');
        await f.input.press('ControlOrMeta+v');
        await expectRaw(f, text, text.length);
        await f.input.press('Enter');
        await expectCommitted(f, '16:30', '04:30', 'pm');
        await f.period('am').click(); // back to ص for the next paste
        await expectCommitted(f, '04:30', '04:30', 'am');
      }
      expect(f.errors).toEqual([]);
    });

    test('↑/↓ step 5 minutes across noon and midnight', async ({ page }) => {
      const f = await openDesign(page, lang);
      await set(f, '11:55 ص', '11:55', '11:55', 'am');
      await f.input.focus();
      await f.input.press('ArrowUp');
      await expectCommitted(f, '12:00', '12:00', 'pm');
      await f.input.press('ArrowDown');
      await f.input.press('ArrowDown');
      await expectCommitted(f, '11:50', '11:50', 'am');
      await set(f, '23:55', '23:55', '11:55', 'pm');
      await f.input.focus();
      await f.input.press('ArrowUp');
      await expectCommitted(f, '00:00', '12:00', 'am');
      await f.input.fill('12:6'); // not a time: ↑ leaves it alone
      await f.input.press('ArrowUp');
      await expectRaw(f, '12:6', 4);
      expect(f.errors).toEqual([]);
    });

    test('a/p and ص/م keys press the toggle; other letters are not typed', async ({ page }) => {
      const f = await openDesign(page, lang);
      await set(f, '06:00 ص', '06:00', '06:00', 'am');
      await f.input.click();
      await f.input.press('ControlOrMeta+a');
      await f.input.pressSequentially('7pm'); // «p» commits 7 in م, the «m» is dropped
      await expectCommitted(f, '19:00', '07:00', 'pm');
      await f.input.pressSequentially('ص');
      await expectCommitted(f, '07:00', '07:00', 'am');
      await f.input.pressSequentially('م');
      await expectCommitted(f, '19:00', '07:00', 'pm');
      await f.input.pressSequentially('a');
      await expectCommitted(f, '07:00', '07:00', 'am');
      await f.input.press('ControlOrMeta+a');
      await f.input.pressSequentially('4xyz');
      await expectRaw(f, '4', 1);
      expect(f.errors).toEqual([]);
    });

    test('text that is not a time stays as typed under «الوقت غير صحيح» until it is fixed', async ({ page }) => {
      const f = await openDesign(page, lang);
      for (const bad of ['12:60', '24:00', '4:3', '16:00 ص']) {
        await f.input.fill(bad);
        await f.input.blur();
        await expect(f.input).toHaveValue(bad);
        await expect(f.error).toContainText(COPY[lang].error);
        await expect.poll(f.stored).toBe(bad);
      }
      await f.input.fill('');
      await f.input.blur();
      await expect.poll(f.stored).toBeNull(); // empty → null
      await expect(f.error).not.toContainText(COPY[lang].error);
      expect(f.errors).toEqual([]);
    });

    test('the toggle: named after its field, 44×44 touch targets on phones, compact Enter/Space keep the focus', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const f = await openDesign(page, lang);
      await expect(f.host.getByRole('radiogroup')).toHaveAttribute('aria-label', COPY[lang].group);
      await set(f, '4:15 م', '16:15', '04:15', 'pm');
      for (const p of ['am', 'pm'] as const) {
        const seg = f.period(p);
        const box = (await seg.boundingBox())!;
        expect(box.width, `${p} width`).toBeGreaterThanOrEqual(44);
        expect(box.height, `${p} height`).toBeGreaterThanOrEqual(44);
        // the whole box takes the tap, edges included
        for (const [dx, dy] of [[2, 2], [box.width - 2, box.height - 2]]) {
          const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest('[data-period]')?.getAttribute('data-period'), [box.x + dx!, box.y + dy!]);
          expect(hit, `${p} at +${dx},+${dy}`).toBe(p);
        }
      }
      // a narrow field (schedule rows on a phone) shows only the active period
      await f.host.evaluate((el) => ((el as HTMLElement).style.inlineSize = '140px'));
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
      const box = (await f.period('am').boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      expect(f.errors).toEqual([]);
    });
  });
}

test('group form: typed times reach the schedule summary in both languages (not saved)', async ({ page }) => {
  const errors = watchErrors(page);
  await loginAs(page, ENV.baseUrl, DEMO.login, DEMO.password);
  try {
    for (const lang of ['ar', 'en'] as const) {
      await switchLanguage(page, lang);
      await page.goto('/m/group/1');
      const start = page.getByTestId(TID.schedule.start(0));
      const end = page.getByTestId(TID.schedule.end(0));
      await expect(start).toBeVisible();
      const summary = page.locator('ecms-schedule-editor .summary');
      const day = lang === 'ar' ? 'السبت' : 'Saturday';
      const t = (h: string) => `${h} ${COPY[lang].pm}`;

      await start.click();
      await start.press('ControlOrMeta+a');
      await start.pressSequentially('1430');
      await expect(start).toHaveValue('1430');
      await end.click(); // leaving the field commits it
      await expect(start).toHaveValue('02:30');
      await end.fill('16:00');
      await end.blur();
      await expect(end).toHaveValue('04:00');
      await expectTextContains(summary, `${day} ${t('2:30')} – ${t('4:00')}`);

      await end.click();
      await end.press('ControlOrMeta+a');
      await end.pressSequentially('5');
      await end.press('Enter');
      await expectTextContains(summary, `${day} ${t('2:30')} – ${t('5:00')}`); // 1–12: the toggle's م
      await page.getByTestId(TID.form.discard).click();
    }
  } finally {
    await switchLanguage(page, 'ar'); // the language is a saved preference of the demo user
  }
  expect(errors).toEqual([]);
});
