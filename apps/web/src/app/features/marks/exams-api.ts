import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import {
  API, type CreateExamsRequest, type CreateExamsResponse, type ExamGroupOption, type ExamPublishResponse, type ExamSheet,
  type SaveExamResultsRequest, type SaveExamResultsResponse,
} from '@ecms/shared';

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

  sheet(examId: number): Observable<ExamSheet> {
    return this.http.get<ExamSheet>(API.exams.sheet(examId));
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
