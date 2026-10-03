/** Attendance sheet (F3) at /attendance/:sessionId — «الكل حاضر», per-student marks, batched autosave. */
import { expect, type Page, type Response } from '@playwright/test';
import { API, TID, type AttendanceStatus, type SaveAttendanceRequest } from '@ecms/shared';
import { pathIs } from './ui.js';

export async function openAttendanceSheet(page: Page, baseUrl: string, sessionId: number): Promise<void> {
  await page.goto(`${baseUrl}/attendance/${sessionId}`);
  await expect(page.getByTestId(TID.attendance.allPresent)).toBeVisible();
}

/**
 * Marks everyone present, applies the exceptions, and waits until the autosaves (one batched PUT, or a few
 * if the sheet saves deltas) have successfully sent the final status of every student.
 */
export async function markAttendance(
  page: Page,
  sessionId: number,
  studentIds: number[],
  exceptions: Partial<Record<number, AttendanceStatus>> = {},
): Promise<void> {
  const expected = new Map<number, AttendanceStatus>(studentIds.map((id) => [id, exceptions[id] ?? 'present']));
  const sent = new Map<number, AttendanceStatus>();
  let failure: string | null = null;

  const onResponse = (r: Response): void => {
    if (!['PUT', 'POST'].includes(r.request().method()) || !pathIs(r.url(), API.attendance.save(sessionId))) return;
    if (!r.ok()) {
      failure = `save attendance: HTTP ${r.status()}`;
      return;
    }
    for (const m of (r.request().postDataJSON() as SaveAttendanceRequest).marks) sent.set(m.studentId, m.status);
  };

  page.on('response', onResponse);
  try {
    await page.getByTestId(TID.attendance.allPresent).click();
    for (const [studentId, status] of Object.entries(exceptions)) {
      await page.getByTestId(TID.attendance.mark(Number(studentId), status!)).click();
    }
    await expect
      .poll(() => failure ?? [...expected].every(([id, status]) => sent.get(id) === status), {
        message: 'autosave sent every mark',
        timeout: 20_000,
      })
      .toBe(true);
  } finally {
    page.off('response', onResponse);
  }
  await expect(page.getByTestId(TID.attendance.saved)).toBeVisible();
}
