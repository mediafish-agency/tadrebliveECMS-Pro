import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  API,
  type PortalAttendanceResponse, type PortalAuthConfig, type PortalAuthResponse, type PortalBalanceResponse, type PortalBooksResponse, type PortalChildrenResponse,
  type PortalExamsResponse, type PortalLmsResponse, type PortalMarksResponse, type PortalMe, type PortalOtpRequest, type PortalOtpRequestResponse,
  type PortalOtpVerifyRequest, type PortalOverview, type PortalReceiptsResponse, type PortalResultsResponse, type PortalScheduleResponse,
  type PortalSessionDto, type TourState, type TourStatePatch,
} from '@ecms/shared';
import { errorCode } from './portal-errors';
import { PortalSessionPort, X_ECMS, endReason } from './portal-session.port';

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

/**
 * OWNER: W6 (Phase 4). Every call of the portal (@ecms/shared API.portal.*, DTOs in portal.ts). The app's interceptor
 * adds only `Accept-Language` to `/api/portal` (names come in the reader's language) — the Bearer here is the PORTAL
 * token of PortalSession, never a staff one.
 *  - public (`/api/portal/auth/*`): config; request / verify / link carry X-ECMS: 1 (the API checks it with the Origin);
 *  - session calls: the token (refreshed first when about to expire); a 401 refreshes once and retries — except
 *    `portal_no_access` / `portal_revoked` (the number no longer sees a student / was revoked), which end the session
 *    at once; a 403 `portal_notice_required` brings the privacy notice back (PortalSession.noticeRequired).
 */
@Injectable({ providedIn: 'root' })
export class PortalApi {
  private http = inject(HttpClient);
  private session = inject(PortalSessionPort);

  /* ------------------------------------------------------------------ public */

  config(): Promise<PortalAuthConfig> {
    return firstValueFrom(this.http.get<PortalAuthConfig>(API.portal.auth.config));
  }

  requestCode(body: PortalOtpRequest): Promise<PortalOtpRequestResponse> {
    return firstValueFrom(this.http.post<PortalOtpRequestResponse>(API.portal.auth.request, body, { headers: X_ECMS }));
  }

  verify(body: PortalOtpVerifyRequest): Promise<PortalAuthResponse> {
    return firstValueFrom(this.http.post<PortalAuthResponse>(API.portal.auth.verify, body, { headers: X_ECMS }));
  }

  redeemLink(token: string): Promise<PortalAuthResponse> {
    return firstValueFrom(this.http.post<PortalAuthResponse>(API.portal.auth.link, { token }, { headers: X_ECMS }));
  }

  /* ------------------------------------------------------------------ the signed-in number */

  me(): Promise<PortalMe> {
    return this.call<PortalMe>('GET', API.portal.me);
  }

  /** «موافق» on the privacy notice of this version → the updated PortalMe. */
  acceptNotice(version: number): Promise<PortalMe> {
    return this.call<PortalMe>('POST', API.portal.notice, { version });
  }

  /** «الجولة الإرشادية»: this identity's tours (PATCH: `auto` / `invite` replace, `seen` merges) → the whole state. */
  tours(patch: TourStatePatch): Promise<TourState> {
    return this.call<TourState>('PATCH', API.portal.tours, patch);
  }

  sessions(): Promise<PortalSessionDto[]> {
    return this.call<PortalSessionDto[]>('GET', API.portal.sessions);
  }

  /** «تسجيل الخروج من الأجهزة الأخرى» */
  endOtherSessions(): Promise<void> {
    return this.call<void>('DELETE', API.portal.sessions);
  }

  endSession(id: number): Promise<void> {
    return this.call<void>('DELETE', API.portal.session(id));
  }

  /* ------------------------------------------------------------------ data */

  children(): Promise<PortalChildrenResponse> {
    return this.call<PortalChildrenResponse>('GET', API.portal.children);
  }

  overview(id: number): Promise<PortalOverview> {
    return this.call<PortalOverview>('GET', API.portal.student(id).overview);
  }

  /** `page` 1-based, PORTAL_LIMITS.attendancePageSize rows a page */
  attendance(id: number, page = 1): Promise<PortalAttendanceResponse> {
    return this.call<PortalAttendanceResponse>('GET', API.portal.student(id).attendance, undefined, new HttpParams().set('page', page));
  }

  marks(id: number): Promise<PortalMarksResponse> {
    return this.call<PortalMarksResponse>('GET', API.portal.student(id).marks);
  }

  results(id: number): Promise<PortalResultsResponse> {
    return this.call<PortalResultsResponse>('GET', API.portal.student(id).results);
  }

  exams(id: number): Promise<PortalExamsResponse> {
    return this.call<PortalExamsResponse>('GET', API.portal.student(id).exams);
  }

  schedule(id: number): Promise<PortalScheduleResponse> {
    return this.call<PortalScheduleResponse>('GET', API.portal.student(id).schedule);
  }

  lms(id: number): Promise<PortalLmsResponse> {
    return this.call<PortalLmsResponse>('GET', API.portal.student(id).lms);
  }

  /** «كتبي» (inventory.ts): prices only while the center shows money */
  books(id: number): Promise<PortalBooksResponse> {
    return this.call<PortalBooksResponse>('GET', API.portal.student(id).books);
  }

  balance(id: number): Promise<PortalBalanceResponse> {
    return this.call<PortalBalanceResponse>('GET', API.portal.student(id).balance);
  }

  receipts(id: number): Promise<PortalReceiptsResponse> {
    return this.call<PortalReceiptsResponse>('GET', API.portal.student(id).receipts);
  }

  /* ------------------------------------------------------------------ the session's calls */

  private async call<T>(method: Method, url: string, body?: unknown, params?: HttpParams): Promise<T> {
    const send = (token: string) => firstValueFrom(this.http.request<T>(method, url, {
      body, params, headers: { Authorization: `Bearer ${token}`, ...(method === 'GET' ? {} : X_ECMS) },
    }));
    const first = await this.session.accessToken();
    try {
      return await send(first);
    } catch (e) {
      if (!(e instanceof HttpErrorResponse)) throw e;
      if (e.status === 403 && errorCode(e) === 'portal_notice_required') this.noticeAgain();
      if (e.status !== 401) throw e;
      const code = errorCode(e);
      if (code === 'portal_no_access' || code === 'portal_revoked') {
        this.session.end(code);
        throw e;
      }
      // an expired / stale token: one refresh (shared by every caller), one retry
      const fresh = await this.session.refresh();
      try {
        return await send(fresh);
      } catch (again) {
        if (again instanceof HttpErrorResponse && again.status === 401) this.session.end(endReason(again));
        throw again;
      }
    }
  }

  /** A data call refused for the privacy notice (a new version since sign-in): the shell shows the notice again. */
  private noticeAgain(): void {
    const me = this.session.me();
    if (me && me.notice.accepted === me.notice.required) this.session.me.set({ ...me, notice: { ...me.notice, accepted: null } });
    // the version to accept is the server's (a newer notice than this session knew): `me` answers before the notice
    this.me().then((m) => this.session.me.set(m)).catch(() => undefined);
  }
}
