import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import { API, type PublicResultsData, type ResultsLinkResponse, type StudentResultsData } from '@ecms/shared';

/** «الدرجات»: a student's results (the public page and the student tab) and the private link. */
@Injectable({ providedIn: 'root' })
export class MarksApi {
  private http = inject(HttpClient);

  /** GET /api/public/results/:token — no sign-in; names in the request's language (Accept-Language) */
  publicResults(token: string): Observable<PublicResultsData> {
    return this.http.get<PublicResultsData>(API.publicResults(token));
  }

  /** GET /api/students/:id/results — the «الدرجات» tab */
  studentResults(studentId: number): Observable<StudentResultsData> {
    return this.http.get<StudentResultsData>(API.marks.student(studentId));
  }

  /** POST /api/students/:id/results-link — a new link; the old one stops working */
  regenerateLink(studentId: number): Observable<ResultsLinkResponse> {
    return this.http.post<ResultsLinkResponse>(API.marks.regenerateLink(studentId), null);
  }
}
