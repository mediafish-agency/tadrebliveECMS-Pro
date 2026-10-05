/** Small, framework-agnostic locator helpers shared by the page objects. */
import { expect, type Locator, type Page } from '@playwright/test';
import { TID, toLatinDigits } from '@ecms/shared';

/** A TID factory such as `TID.list.row` (index) or `TID.cp.filter` (key). */
type TidFactory = (arg: never) => string;

/** `TID.list.row` → `'list-row-'`, `TID.cp.filter` → `'cp-filter-'`: the fixed part of a parameterized test id. */
export function tidPrefix(factory: TidFactory): string {
  const mark = '\u0000';
  const sample = (factory as (arg: string) => string)(mark);
  return sample.slice(0, sample.indexOf(mark));
}

/** All elements whose test id starts with the prefix of a parameterized TID (rows, facets, groups…). */
export function allByTid(scope: Page | Locator, indexed: TidFactory, exclude: string[] = []): Locator {
  const not = exclude.map((p) => `:not([data-testid^="${p}"])`).join('');
  return scope.locator(`[data-testid^="${tidPrefix(indexed)}"]${not}`);
}

/** The text a user sees in an element — the value for form controls. */
export async function readText(locator: Locator): Promise<string> {
  const isControl = await locator.evaluate((el) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement);
  const raw = isControl ? await locator.inputValue() : await locator.innerText();
  return toLatinDigits(raw).trim();
}

/** Last integer shown in an element: `'1-80 / 230'` → 230, `'٢٩'` → 29, `'29 طالب'` → 29. */
export async function readCount(locator: Locator): Promise<number> {
  const text = (await readText(locator)).replace(/[,٬]/g, '');
  const numbers = text.match(/\d+/g);
  if (!numbers) throw new Error(`no number in «${text}»`);
  return Number(numbers[numbers.length - 1]);
}

/** Resolves to the input inside a wrapper (or the element itself when it already is one). */
export async function inputOf(locator: Locator): Promise<Locator> {
  const isControl = await locator.evaluate(
    (el) => el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el.getAttribute('contenteditable') === 'true',
  );
  return isControl ? locator : locator.locator('input:not([type=hidden]), textarea').first();
}

export async function fillIn(locator: Locator, value: string): Promise<void> {
  const input = await inputOf(locator);
  await input.fill(value);
}

/**
 * Picks an option (role=option) from an open Taiga data list (tuiSelect / ComboBox dropdown). A string label prefers
 * the exact option («كاش» rather than «فودافون كاش») and falls back to a contains match.
 */
export async function chooseOption(page: Page, label: string | RegExp): Promise<void> {
  const loose = page.getByRole('option', { name: label });
  await expect(loose.first()).toBeVisible();
  const exact = typeof label === 'string' ? page.getByRole('option', { name: label, exact: true }) : loose;
  await ((await exact.count()) > 0 ? exact : loose).first().click();
  // single-choice lists close on pick: wait out the leave animation so the next dropdown's options are the only ones
  await expect(loose).toHaveCount(0);
}

/** Opens a select-like control (tuiSelect / ComboBox textfield, or a native select) and picks an option by label. */
export async function selectOption(page: Page, control: Locator, label: string): Promise<void> {
  const isNative = await control.evaluate((el) => el instanceof HTMLSelectElement);
  const nested = control.locator('select');
  if (isNative || (await nested.count()) > 0) {
    await (isNative ? control : nested.first()).selectOption({ label });
    return;
  }
  const combobox = control.getByRole('combobox').first();
  await ((await combobox.count()) > 0 ? combobox : control).click();
  await chooseOption(page, label);
}

/**
 * Types into a many2one / record picker (Taiga ComboBox fed by a debounced server search) and picks the first
 * suggestion, which must contain `text` (stale results from the previous search are waited out). Resolves once
 * the dropdown has finished its leave animation, so the next picker never sees two option lists at once.
 */
export async function pickSuggestion(page: Page, input: Locator, text: string): Promise<void> {
  await input.fill(text);
  const first = page.getByTestId(TID.m2o.option(0));
  await expect(first).toContainText(text);
  await first.click();
  await expect(allByTid(page, TID.m2o.option)).toHaveCount(0);
}

/** Clicks only when the element is currently shown (optional UI such as a dismissible hint). */
export async function clickIfVisible(locator: Locator): Promise<boolean> {
  if (!(await locator.isVisible())) return false;
  await locator.click();
  return true;
}

/** Escapes a literal for use inside a RegExp. */
export const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Path part of a response URL matches exactly (ignores host, port and query). */
export const pathIs = (url: string, path: string): boolean => new URL(url).pathname === path;

/**
 * Sets an `<ecms-time-input>` (located by its native input, e.g. `getByTestId(TID.schedule.start(0))`) to a stored
 * 'HH:mm'. The field reads its text on commit (blur, Enter): `fill('16:00')` + blur stores '16:00', but an hour of 01–12
 * alone takes the ص/م toggle's period (docs/DESIGN.md, «Time parsing»), so the text carries its period («09:00 am»,
 * «16:00 pm»: a written period wins, and may agree with a 24-hour hour). Waits for the canonical «hh:mm» + toggle.
 */
export async function fillTime(input: Locator, hhmm: string): Promise<void> {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  const period = h < 12 ? 'am' : 'pm';
  await input.fill(`${hhmm} ${period}`);
  await input.blur();
  await expect(input).toHaveValue(`${String(h % 12 || 12).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
  const host = input.locator('xpath=ancestor::ecms-time-input[1]');
  await expect(host.locator(`[data-period="${period}"]`)).toHaveAttribute('aria-checked', 'true');
}

/** Text without bidi controls: numbers in the Arabic UI are left-to-right isolates (LRI…PDI with LRM fences). */
export const bidiFree = (s: string | null | undefined): string => (s ?? '').replace(/[\u200e\u200f\u061c\u2066-\u2069]/g, '');

/** Like `toContainText`, ignoring those bidi controls (retries until it matches). */
export async function expectTextContains(locator: Locator, expected: string): Promise<void> {
  await expect.poll(async () => bidiFree(await locator.textContent())).toContain(expected);
}

/**
 * Tracks the page's requests so a test can wait until it has settled. `waitForLoadState('networkidle')` never resolves
 * in a signed-in center: the notifications stream (`API.notifications.stream`, a long-lived fetch) is always open.
 * Create it before the navigation whose requests should count: `const net = watchNetwork(page); …; await net.quiet();`
 */
export function watchNetwork(page: Page, ignore: RegExp = /\/api\/notifications\/stream(\?|$)/): { quiet(ms?: number, timeout?: number): Promise<void> } {
  const inflight = new Set<unknown>();
  let last = Date.now();
  const counts = (url: string) => !ignore.test(url);
  page.on('request', (r) => {
    if (!counts(r.url())) return;
    inflight.add(r);
    last = Date.now();
  });
  const done = (r: { url(): string }) => {
    if (inflight.delete(r)) last = Date.now();
  };
  page.on('requestfinished', done);
  page.on('requestfailed', done);
  return {
    /** resolves once no counted request has been open for `ms` (like networkidle's 500 ms) */
    async quiet(ms = 500, timeout = 15_000): Promise<void> {
      await expect.poll(() => inflight.size === 0 && Date.now() - last >= ms, { timeout, intervals: [100] }).toBe(true);
    },
  };
}
