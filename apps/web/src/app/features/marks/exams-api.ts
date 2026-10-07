import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import {
  API, type CreateExamsRequest, type CreateExamsResponse, type ExamGroupOption, type ExamPublishResponse, type ExamSheet,
  type SaveExamResultsRequest, type SaveExamResultsResponse,
} from '@ecms/shared';

/**
 * GET API.exams.sheet as the API sends it: ExamSheet plus `exam.subjectAr`, the subject in Arabic for the WhatsApp
 * messages (always Arabic, whatever the UI language). TODO(merge): fold `subjectAr` into ExamSheet['exam'] in
 * @ecms/shared marks.ts.
 */
export type ExamSheetData = ExamSheet & { exam: ExamSheet['exam'] & { subjectAr?: string | null } };

/** Exams endpoints (marks.ts): equivalent groups, create a series, the sheet, results, publish. */
@Injectable({ providedIn: 'root' })
export class ExamsApi {
  private http = inject(HttpClient);

  groups(groupId: number): Observable<ExamGroupOption[]> {
    return this.http.get<ExamGroupOption[]>(API.exams.groups, { params: { groupId: String(groupId) } });
  }

  create(body: CreateExamsRequest): Observable<CreateExamsResponse> {
    return this.http.post<CreateExamsResponse>(API.exams.create, body);
  }

  sheet(examId: number): Observable<ExamSheetData> {
    return this.http.get<ExamSheetData>(API.exams.sheet(examId));
  }

  save(examId: number, body: SaveExamResultsRequest): Observable<SaveExamResultsResponse> {
    return this.http.put<SaveExamResultsResponse>(API.exams.results(examId), body);
  }

  publish(examId: number): Observable<ExamPublishResponse> {
    return this.http.post<ExamPublishResponse>(API.exams.publish(examId), null);
  }

  unpublish(examId: number): Observable<ExamPublishResponse> {
    return this.http.delete<ExamPublishResponse>(API.exams.publish(examId));
  }
}
