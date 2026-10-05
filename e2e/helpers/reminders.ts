/** WhatsApp reminders (/reminders): one tap opens wa.me in a new tab and records the message (POST /api/reminders/log). */
import { expect, type Page } from '@playwright/test';
import { API, TID, reminderKey, type ReminderLogEntry } from '@ecms/shared';
import { pathIs } from './ui.js';

/** Answer every wa.me navigation locally: the test never leaves the machine and the popup loads instantly. */
export async function stubWhatsApp(page: Page): Promise<void> {
  await page.context().route(/^https:\/\/(api\.whatsapp\.com|wa\.me)\//, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>WhatsApp</title><p>stub</p>' }),
  );
}

export interface SentReminder {
  /** the wa.me URL the browser opened */
  url: URL;
  entry: ReminderLogEntry;
}

/**
 * Opens the absences of `date`, checks the student's row, presses «إرسال عبر واتساب» and waits for both the WhatsApp tab
 * and the log; the row then shows «أُرسلت …».
 */
export async function sendAbsenceReminder(page: Page, baseUrl: string, date: string, sessionId: number, studentId: number): Promise<SentReminder> {
  const key = reminderKey('absence', studentId, sessionId);
  await page.goto(`${baseUrl}/reminders?date=${date}`);
  const row = page.getByTestId(TID.reminders.row(key));
  await expect(row).toBeVisible();
  await expect(page.getByTestId(TID.reminders.sent(key))).toHaveCount(0);

  const [popup, logged] = await Promise.all([
    page.context().waitForEvent('page'),
    page.waitForResponse((r) => r.request().method() === 'POST' && pathIs(r.url(), API.reminders.log)),
    page.getByTestId(TID.reminders.send(key)).click(),
  ]);
  expect(logged.status(), 'POST /api/reminders/log').toBe(201);
  await popup.waitForURL(/^https:\/\/wa\.me\//);
  const url = new URL(popup.url());
  await popup.close();

  await expect(page.getByTestId(TID.reminders.sent(key))).toContainText('أُرسلت');
  return { url, entry: (await logged.json()) as ReminderLogEntry };
}
