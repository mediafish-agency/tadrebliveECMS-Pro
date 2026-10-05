/** Receive-payment dialog and printable receipt (F3). */
import { expect, type Page } from '@playwright/test';
import { API, TID, getModelDef, type CollectPaymentResponse } from '@ecms/shared';
import { fillIn, pathIs, readText, selectOption } from './ui.js';

export interface Collected {
  payment: CollectPaymentResponse;
  /** the page showing /print/receipt/:id (a popup or the same tab) */
  receipt: Page;
}

/** Label of a payment method in Arabic, from the registry (e.g. 'cash' → «كاش»). */
function methodLabel(method: string): string {
  const option = getModelDef('payment')?.fields['method']?.options?.find((o) => o.value === method);
  if (!option) throw new Error(`unknown payment method ${method}`);
  return option.label.ar;
}

/**
 * From the student form: «تحصيل دفعة» → amount + method → submit, then «طباعة الإيصال».
 * The collect button may live in the header or on the «خطة الدفع والمدفوعات» tab.
 */
export async function collectPayment(page: Page, amount: number, method = 'cash'): Promise<Collected> {
  const collect = page.getByTestId(TID.payment.collect);
  if (!(await collect.isVisible())) await page.getByRole('tab', { name: /الدفع|المدفوعات/ }).first().click();
  await collect.click();

  await fillIn(page.getByTestId(TID.payment.amount), String(amount));
  const methodControl = page.getByTestId(TID.payment.method);
  const label = methodLabel(method);
  // segmented buttons / radios, or a select
  const asButton = methodControl.getByRole('radio', { name: label, exact: true }).or(methodControl.getByRole('button', { name: label, exact: true }));
  if ((await asButton.count()) > 0) await asButton.first().click();
  else await selectOption(page, methodControl, label);

  const collected = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.billing.collect));
  await page.getByTestId(TID.payment.submit).click();
  const res = await collected;
  expect(res.ok(), `collect: HTTP ${res.status()} ${await res.text()}`).toBe(true);
  expect(res.request().headers()['idempotency-key'], 'Idempotency-Key header').toBeTruthy();
  const payment = (await res.json()) as CollectPaymentResponse;

  const popup = page.context().waitForEvent('page', { timeout: 5_000 }).catch(() => null);
  await page.getByTestId(TID.payment.receipt).click();
  const receipt = (await popup) ?? page;
  await receipt.waitForURL(/\/print\/receipt\/\d+/);
  return { payment, receipt };
}

/** The receipt shows the server's receipt number (digits may be rendered Arabic-Indic). */
export async function expectReceiptNumber(receipt: Page, receiptNo: string): Promise<void> {
  const el = receipt.getByTestId(TID.payment.receiptNo);
  await expect(el).toBeVisible();
  await expect.poll(() => readText(el)).toContain(receiptNo);
}
