import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, finalize, of, shareReplay, tap } from 'rxjs';
import {
  API,
  type LmsAccountUpdate, type LmsBulkRetryRequest, type LmsBulkRetryResult, type LmsCatalogResponse, type LmsHoldRequest, type LmsLookupRequest,
  type LmsLookupResult, type LmsMappingsResponse, type LmsMappingsUpdate, type LmsMappingsUpdateResult, type LmsRetryRequest,
  type LmsSettingsDto, type LmsSettingsUpdate, type LmsStatus, type LmsStudentLms, type LmsSubscriptionRow, type LmsTestRequest,
  type LmsTestResult,
} from '@ecms/shared';

/** Typed client of API.lms.* (docs/LMS.md). The catalog is kept for the session per (environment, instance). */
@Injectable({ providedIn: 'root' })
export class LmsApi {
  private http = inject(HttpClient);
  private catalogCache: { key: string; value: LmsCatalogResponse } | null = null;
  private catalogInflight: Observable<LmsCatalogResponse> | null = null;

  status(): Observable<LmsStatus> {
    return this.http.get<LmsStatus>(API.lms.status);
  }

  settings(): Observable<LmsSettingsDto> {
    return this.http.get<LmsSettingsDto>(API.lms.settings);
  }
  saveSettings(body: LmsSettingsUpdate): Observable<LmsSettingsDto> {
    return this.http.put<LmsSettingsDto>(API.lms.settings, body).pipe(tap(() => (this.catalogCache = null)));
  }
  testConnection(body: LmsTestRequest): Observable<LmsTestResult> {
    return this.http.post<LmsTestResult>(API.lms.settingsTest, body);
  }

  /**
   * The current instance's catalog. Served from memory when `scope` ('environment:instance') matches the last answer,
   * unless `refresh` (the API then bypasses its own 10-minute cache too).
   */
  catalog(scope: string, refresh = false): Observable<LmsCatalogResponse> {
    if (!refresh && this.catalogCache?.key === scope) return of(this.catalogCache.value);
    if (!refresh && this.catalogInflight) return this.catalogInflight;
    const params = refresh ? new HttpParams().set('refresh', '1') : undefined;
    const req = this.http.get<LmsCatalogResponse>(API.lms.catalog, { params }).pipe(
      tap((value) => (this.catalogCache = { key: `${value.environment}:${value.instanceId}`, value })),
      finalize(() => (this.catalogInflight = null)),
      shareReplay(1),
    );
    this.catalogInflight = req;
    return req;
  }

  mappings(): Observable<LmsMappingsResponse> {
    return this.http.get<LmsMappingsResponse>(API.lms.mappings);
  }
  saveMappings(body: LmsMappingsUpdate): Observable<LmsMappingsUpdateResult> {
    return this.http.put<LmsMappingsUpdateResult>(API.lms.mappings, body);
  }

  retry(id: number, body: LmsRetryRequest = {}): Observable<LmsSubscriptionRow> {
    return this.http.post<LmsSubscriptionRow>(API.lms.subscriptionRetry(id), body);
  }
  retryMany(body: LmsBulkRetryRequest): Observable<LmsBulkRetryResult> {
    return this.http.post<LmsBulkRetryResult>(API.lms.subscriptionsRetry, body);
  }
  skip(id: number): Observable<LmsSubscriptionRow> {
    return this.http.post<LmsSubscriptionRow>(API.lms.subscriptionSkip(id), {});
  }
  /** «إيقاف مؤقت» of the row's course for the student (every month of that course follows); `reason` is optional (≤ 200). */
  hold(id: number, reason: string | null): Observable<LmsSubscriptionRow> {
    const body: LmsHoldRequest = reason ? { reason } : {};
    return this.http.post<LmsSubscriptionRow>(API.lms.subscriptionHold(id), body);
  }
  /** «استئناف»: the hold of the row's course is lifted. */
  release(id: number): Observable<LmsSubscriptionRow> {
    return this.http.post<LmsSubscriptionRow>(API.lms.subscriptionRelease(id), {});
  }

  student(studentId: number): Observable<LmsStudentLms> {
    return this.http.get<LmsStudentLms>(API.lms.student(studentId));
  }
  setAccount(studentId: number, body: LmsAccountUpdate): Observable<LmsStudentLms> {
    return this.http.put<LmsStudentLms>(API.lms.studentAccount(studentId), body);
  }
  lookup(studentId: number, body: LmsLookupRequest = {}): Observable<LmsLookupResult> {
    return this.http.post<LmsLookupResult>(API.lms.studentLookup(studentId), body);
  }
}
