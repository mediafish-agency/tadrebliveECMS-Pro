/** Group form override (F3): weekly schedule editor, enrollment dialog and session generation. */
import { expect, type Page } from '@playwright/test';
import { API, TID, WEEKDAY_LABELS, type EnrollResponse, type ScheduleSlot } from '@ecms/shared';
import { allByTid, chooseOption, fillTime, pathIs, pickSuggestion } from './ui.js';

/**
 * Fills the `schedule` widget slot by slot: «إضافة ميعاد» (TID.schedule.add) appends a row, each row has a
 * day select and start/end time inputs (TID.schedule.day/start/end(i)). Times are stored 'HH:mm'; `fillTime` writes the
 * period with the time and commits it (blur), so a morning slot ('09:00') is not read in the field's default م.
 */
export async function setWeeklySchedule(page: Page, slots: ScheduleSlot[]): Promise<void> {
  const box = page.getByTestId(TID.form.field('schedule'));
  await expect(box).toBeVisible();
  const days = allByTid(box, TID.schedule.day);
  const before = await days.count();
  for (const [n, slot] of slots.entries()) {
    const i = before + n;
    await box.getByTestId(TID.schedule.add).click();
    await expect(days).toHaveCount(i + 1);
    await box.getByTestId(TID.schedule.day(i)).click();
    await chooseOption(page, WEEKDAY_LABELS[slot.day]!.ar);
    await expect(box.getByTestId(TID.schedule.day(i))).toHaveValue(WEEKDAY_LABELS[slot.day]!.ar);
    await fillTime(box.getByTestId(TID.schedule.start(i)), slot.start);
    await fillTime(box.getByTestId(TID.schedule.end(i)), slot.end);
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
    await pickSuggestion(page, dialog.getByRole('combobox').first(), name);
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
