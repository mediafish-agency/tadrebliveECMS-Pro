/** Small, framework-agnostic locator helpers shared by the page objects. */
import { expect, type Locator, type Page } from '@playwright/test';
import { toLatinDigits } from '@ecms/shared';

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
 * Picks an option from an open mat-select / mat-autocomplete / listbox overlay. A string label prefers
 * the exact option («كاش» rather than «فودافون كاش») and falls back to a contains match.
 */
export async function chooseOption(page: Page, label: string | RegExp): Promise<void> {
  const loose = page.getByRole('option', { name: label });
  await expect(loose.first()).toBeVisible();
  const exact = typeof label === 'string' ? page.getByRole('option', { name: label, exact: true }) : loose;
  await ((await exact.count()) > 0 ? exact : loose).first().click();
}

/** Opens a select-like control (mat-select, native select or combobox wrapper) and picks an option by label. */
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
