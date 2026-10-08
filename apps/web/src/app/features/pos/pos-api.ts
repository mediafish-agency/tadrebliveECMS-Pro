import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import {
  API, POS_LIMITS, type CashierSummary, type KioskCheckInResult, type PosLookupResponse, type PosStudentCard,
} from '@ecms/shared';

/**
 * The reception screen's own endpoints (pos.ts). The check-in and one student's marks are attendance endpoints
 * (AttendanceApi), the payment and its receipt billing ones (BillingApi), the exam scores ExamsApi.
 */
@Injectable({ providedIn: 'root' })
export class PosApi {
  private http = inject(HttpClient);

  /** A scan or a typed code / national ID / mobile / name: the candidates, and the card when exactly one matched. */
  lookup(q: string): Observable<PosLookupResponse> {
    return this.http.get<PosLookupResponse>(API.pos.lookup, { params: { q: q.slice(0, POS_LIMITS.queryMax) } });
  }

  student(studentId: number): Observable<PosStudentCard> {
    return this.http.get<PosStudentCard>(API.pos.student(studentId));
  }

  /** «ملخص اليوم» of the signed-in user (default: today in Cairo). */
  summary(date?: string): Observable<CashierSummary> {
    return this.http.get<CashierSummary>(API.pos.summary, date ? { params: { date } } : {});
  }

  /** The self check-in device: always 200 (a whitelisted greeting, or why the student should see the desk). */
  kioskCheckIn(code: string): Observable<KioskCheckInResult> {
    return this.http.post<KioskCheckInResult>(API.kiosk.checkIn, { code: code.slice(0, POS_LIMITS.queryMax) });
  }
}
