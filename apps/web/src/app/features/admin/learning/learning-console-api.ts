import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { LEARNING_PLATFORM_PATHS, type LearningJobRow, type LearningJobsResponse, type LearningUsageResponse } from '@ecms/shared';

/**
 * OWNER: video-core (Phase 9b, L-C2). The console's «معالجة الفيديو» / «استهلاك التعلّم» (LEARNING_PLATFORM_PATHS jobs /
 * jobAction / usage / usageCsv): reading is `tenant:read`, the job actions `tenant:provision`.
 */
@Injectable({ providedIn: 'root' })
export class LearningConsoleApi {
  private readonly http = inject(HttpClient);

  jobs(q: { status?: string | null; tenantId?: number | null } = {}): Promise<LearningJobsResponse> {
    let p = new HttpParams();
    if (q.status) p = p.set('status', q.status);
    if (q.tenantId) p = p.set('tenantId', String(q.tenantId));
    return firstValueFrom(this.http.get<LearningJobsResponse>(LEARNING_PLATFORM_PATHS.jobs, { params: p }));
  }

  action = (id: number, action: 'retry' | 'cancel' | 'prioritize') => firstValueFrom(this.http.post<LearningJobRow>(LEARNING_PLATFORM_PATHS.jobAction(id, action), {}));

  usage = (month: string) => firstValueFrom(this.http.get<LearningUsageResponse>(LEARNING_PLATFORM_PATHS.usage, { params: { month } }));

  /** The month's CSV as a file to save (the bearer rides on HttpClient; a link could not carry it). */
  async usageCsv(month: string): Promise<void> {
    const blob = await firstValueFrom(this.http.get(LEARNING_PLATFORM_PATHS.usageCsv, { params: { month }, responseType: 'blob' }));
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `learning-usage-${month}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
}
