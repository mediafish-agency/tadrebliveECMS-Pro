import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  LEARNING_PATHS,
  type LrnAttemptDetailDto, type LrnAttemptGradeRequest, type LrnGradingQueueRow, type LrnItemAnalysisDto, type LrnPrintQuizDto, type LrnQuestionBulkRequest,
  type LrnQuestionBulkResponse, type LrnRegradeRequest, type LrnRegradeResponse,
} from '@ecms/shared';

/**
 * OWNER: L-T / Q2 (Phase 9b quiz2). The staff calls of the quiz tools added in Phase 9b (beside L-W2's LearningApi, so
 * the two never edit one file): per-item grading, the grading queue, the regrade (dry run / apply), the item analysis,
 * the Excel exports (blobs), the Word import's bulk check / commit, the print page with its bubble sheet.
 */
@Injectable({ providedIn: 'root' })
export class LearningQuizApi {
  private readonly http = inject(HttpClient);

  grade = (attemptId: number, r: LrnAttemptGradeRequest) => firstValueFrom(this.http.post<LrnAttemptDetailDto>(LEARNING_PATHS.attemptAction(attemptId, 'grade'), r));
  gradingQueue = (quizId?: number | null) =>
    firstValueFrom(this.http.get<LrnGradingQueueRow[]>(LEARNING_PATHS.gradingQueue, { params: quizId ? new HttpParams().set('quizId', quizId) : undefined }));
  regrade = (quizId: number, r: LrnRegradeRequest) => firstValueFrom(this.http.post<LrnRegradeResponse>(LEARNING_PATHS.quizRegrade(quizId), r));
  analysis = (quizId: number) => firstValueFrom(this.http.get<LrnItemAnalysisDto>(LEARNING_PATHS.quizAnalysis(quizId)));
  attemptsExport = (quizId: number, q: { status?: string | null; needsGrading?: boolean } = {}) => {
    let p = new HttpParams();
    if (q.status) p = p.set('status', q.status);
    if (q.needsGrading) p = p.set('needsGrading', '1');
    return firstValueFrom(this.http.get(LEARNING_PATHS.quizAttemptsExport(quizId), { params: p, responseType: 'blob', observe: 'response' }));
  };
  bankExport = (bankId: number, lang: 'ar' | 'en') =>
    firstValueFrom(this.http.get(LEARNING_PATHS.questionsExport, { params: new HttpParams().set('bankId', bankId).set('lang', lang), responseType: 'blob', observe: 'response' }));
  bulk = (r: LrnQuestionBulkRequest) => firstValueFrom(this.http.post<LrnQuestionBulkResponse>(LEARNING_PATHS.questionsBulk, r));
  print = (quizId: number, o: { form: 'A' | 'B'; key: boolean; sheet: boolean }) => {
    let p = new HttpParams().set('form', o.form);
    if (o.key) p = p.set('key', '1');
    if (o.sheet) p = p.set('sheet', '1');
    return firstValueFrom(this.http.get<LrnPrintQuizDto>(LEARNING_PATHS.quizPrint(quizId), { params: p }));
  };
}

/** Save a downloaded file under the server's name (Content-Disposition's UTF-8 `filename*`), else `fallback`. */
export function saveBlob(res: { body: Blob | null; headers: { get(name: string): string | null } }, fallback: string): void {
  if (!res.body) return;
  const cd = res.headers.get('content-disposition') ?? '';
  const star = /filename\*=UTF-8''([^;]+)/i.exec(cd);
  let name = fallback;
  if (star) {
    try {
      name = decodeURIComponent(star[1]!);
    } catch {
      name = fallback;
    }
  }
  const url = URL.createObjectURL(res.body);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
