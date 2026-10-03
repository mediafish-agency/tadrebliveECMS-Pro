import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { API, type AttendanceSheet, type SaveAttendanceRequest, type SaveAttendanceResponse, type SessionCard } from '@ecms/shared';

/** Attendance endpoints: day overview, session sheet, batched save. */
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
}

/** Accept both `SessionCard[]` and `{sessions}`; sort by start time. */
export function normalizeSessions(r: SessionCard[] | { sessions: SessionCard[] } | null | undefined): SessionCard[] {
  const list = Array.isArray(r) ? r : (r?.sessions ?? []);
  return [...list].sort((a, b) => a.startTime.localeCompare(b.startTime) || a.id - b.id);
}
