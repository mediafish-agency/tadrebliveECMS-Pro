import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import {
  API, type AttendanceSheet, type CheckInRequest, type CheckInResponse, type GuestCheckResponse, type SaveAttendanceRequest,
  type SaveAttendanceResponse, type SessionCard, type SessionLessonRequest, type SessionLessonResponse, type StudentSessionMarksRequest,
  type StudentSessionMarksResponse,
} from '@ecms/shared';

/** Attendance endpoints: day overview, session sheet, batched save, guest check, one student's check-in and marks. */
@Injectable({ providedIn: 'root' })
export class AttendanceApi {
  private http = inject(HttpClient);

  day(date: string): Observable<SessionCard[]> {
    return this.http
      .get<SessionCard[] | { sessions: SessionCard[] }>(API.attendance.day, { params: { date } })
      .pipe(map(normalizeSessions));
  }

  sheet(sessionId: number): Observable<AttendanceSheet> {
    return this.http.get<AttendanceSheet>(API.attendance.sheet(sessionId));
  }

  save(sessionId: number, body: SaveAttendanceRequest): Observable<SaveAttendanceResponse> {
    return this.http.put<SaveAttendanceResponse>(API.attendance.save(sessionId), body);
  }

  /** The session's lesson number «رقم الحصة» (and title): the response carries the suggestion and the coverage. */
  setLesson(sessionId: number, body: SessionLessonRequest): Observable<SessionLessonResponse> {
    return this.http.patch<SessionLessonResponse>(API.attendance.lesson(sessionId), body);
  }

  /** Take a guest's mark off the sheet (204; 409 member_not_removable for a member). */
  removeGuest(sessionId: number, studentId: number): Observable<void> {
    return this.http.delete<void>(API.attendance.removeGuest(sessionId, studentId));
  }

  /** A student who is not on the sheet (by id from the picker, or by the scanned / typed code): member or guest, warnings. */
  guestCheck(sessionId: number, q: { studentId: number } | { code: string }): Observable<GuestCheckResponse> {
    const params: Record<string, string> = 'studentId' in q ? { studentId: String(q.studentId) } : { code: q.code };
    return this.http.get<GuestCheckResponse>(API.attendance.guestCheck(sessionId), { params });
  }

  /**
   * One student's check-in on a session of today (the reception screen): the server decides present or late, keeps an
   * existing present / late / excused mark (`already`), never marks the session as taken. 409 guest_unconfirmed for a
   * student from another group sent without `guestConfirmed`.
   */
  checkIn(sessionId: number, body: CheckInRequest): Observable<CheckInResponse> {
    return this.http.post<CheckInResponse>(API.attendance.checkIn(sessionId), body);
  }

  /** «التسميع» / «الواجب» of one student (omitted = keep, null = clear); the status is never touched. */
  studentMarks(sessionId: number, studentId: number, body: StudentSessionMarksRequest): Observable<StudentSessionMarksResponse> {
    return this.http.patch<StudentSessionMarksResponse>(API.attendance.studentMarks(sessionId, studentId), body);
  }
}

/** Accept both `SessionCard[]` and `{sessions}`; sort by start time. */
export function normalizeSessions(r: SessionCard[] | { sessions: SessionCard[] } | null | undefined): SessionCard[] {
  const list = Array.isArray(r) ? r : (r?.sessions ?? []);
  return [...list].sort((a, b) => a.startTime.localeCompare(b.startTime) || a.id - b.id);
}
