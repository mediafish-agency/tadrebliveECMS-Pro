/** Group form override (F3): weekly schedule editor, enrollment dialog and session generation. */
import { expect, type Page } from '@playwright/test';
import { API, TID, WEEKDAY_LABELS, type EnrollResponse, type ScheduleSlot } from '@ecms/shared';
import { chooseOption, pathIs } from './ui.js';

/**
 * Fills the `schedule` widget slot by slot. The widget has no dedicated test ids yet, so it is driven by
 * role: an «إضافة ميعاد» button appends a row, each row has a day select and start/end time inputs.
 */
export async function setWeeklySchedule(page: Page, slots: ScheduleSlot[]): Promise<void> {
  const box = page.getByTestId(TID.form.field('schedule'));
  await expect(box).toBeVisible();
  for (const slot of slots) {
    const days = box.getByRole('combobox');
    const before = await days.count();
    await box.getByRole('button', { name: /إضافة|أضف|ميعاد|Add/ }).first().click();
    await expect(days).toHaveCount(before + 1);
    await days.nth(before).click();
    await chooseOption(page, WEEKDAY_LABELS[slot.day]!.ar);

    const times = box.locator('input[type="time"], input[data-time], input[placeholder*=":"]');
    await times.nth(before * 2).fill(slot.start);
    await times.nth(before * 2 + 1).fill(slot.end);
  }
}

/**
 * Opens «تسجيل طلاب» on the group form, picks each student by name in the dialog's student
 * autocomplete, submits and returns the API result.
 */
export async function enrollStudents(page: Page, names: string[]): Promise<EnrollResponse> {
  await page.getByTestId(TID.group.enroll).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  for (const name of names) {
    const input = dialog.getByRole('combobox').first();
    await input.fill(name);
    const option = page.getByTestId(TID.m2o.option(0));
    await expect(option).toContainText(name);
    await option.click();
    await expect(dialog).toContainText(name);
  }

  const enrolled = page.waitForResponse((r) => r.request().method() === 'POST' && /^\/api\/groups\/\d+\/enroll$/.test(new URL(r.url()).pathname));
  await page.getByTestId(TID.group.enrollSubmit).click();
  const res = await enrolled;
  expect(res.ok(), `enroll: HTTP ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as EnrollResponse;
}

/** «توليد الحصص» for the group currently open; resolves once the API has generated them. */
export async function generateSessions(page: Page, groupId: number): Promise<void> {
  const generated = page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.groups.generateSessions(groupId)));
  await page.getByTestId(TID.group.generateSessions).click();
  const res = await generated;
  expect(res.ok(), `generate sessions: HTTP ${res.status()} ${await res.text()}`).toBe(true);
}
