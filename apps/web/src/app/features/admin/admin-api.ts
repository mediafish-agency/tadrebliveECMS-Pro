import { Injectable, inject } from '@angular/core';
import { HttpClient, type HttpErrorResponse } from '@angular/common/http';
import type { Observable } from 'rxjs';
import {
  API,
  type ApiError,
  type OdooPingResult,
  type OdooTestOtpRequest,
  type OdooTestOtpResponse,
  type PlatformAlertAckResponse,
  type PlatformBadges,
  type PlatformDashboardDto,
  type PlatformHealthDto,
  type PlatformSettingDto,
  type PlatformSettingKey,
  type PlatformSettingWrite,
  type PlatformSettings,
  type PlatformStaffCreateRequest,
  type PlatformStaffCreateResponse,
  type PlatformStaffResetPasswordResponse,
  type SaasSubscriptionDetail,
  type SignupDecisionRequest,
  type SignupStatusResponse,
  type SubscriptionOverride,
  type SubscriptionOverrideRequest,
} from '@ecms/shared';

/**
 * The endpoint itself is missing (the API package that serves it has not landed on this server): a generic 404 from
 * the router (`not_found`, no domain code), 405 or 501. A 404 with a domain code (`subscription_not_found`…) is a real
 * answer, not a missing endpoint.
 */
export function isMissingEndpoint(e: unknown): boolean {
  const err = e as HttpErrorResponse | null;
  const status = err?.status;
  if (status === 405 || status === 501) return true;
  if (status !== 404) return false;
  const code = (err?.error as Partial<ApiError> | null)?.code;
  return !code || code === 'not_found';
}

/** OWNER: W1. The /admin console's own endpoints (docs/SAAS-DESIGN.md §5.6); engine models go through ModelApi. */
@Injectable({ providedIn: 'root' })
export class AdminApi {
  private http = inject(HttpClient);

  dashboard(): Observable<PlatformDashboardDto> {
    return this.http.get<PlatformDashboardDto>(API.platform.dashboard);
  }
  badges(): Observable<PlatformBadges> {
    return this.http.get<PlatformBadges>(API.platform.badges);
  }
  /** «إغلاق التنبيه» (ops-alert:ack) */
  ackAlert(id: number): Observable<PlatformAlertAckResponse> {
    return this.http.post<PlatformAlertAckResponse>(API.platform.opsAlertAck(id), {});
  }
  /** «الحالة» (ops-alert:read) */
  health(): Observable<PlatformHealthDto> {
    return this.http.get<PlatformHealthDto>(API.platform.health);
  }

  /* «اشتراك المركز» (A1's endpoints) */
  subscription(tenantId: number): Observable<SaasSubscriptionDetail> {
    return this.http.get<SaasSubscriptionDetail>(API.platform.subscriptions.get(tenantId));
  }
  override(tenantId: number, action: SubscriptionOverride, body: SubscriptionOverrideRequest): Observable<unknown> {
    return this.http.post(API.platform.subscriptions.action(tenantId, action), body);
  }

  /** assisted-mode signups «اعتماد» / «رفض»: `id` is the engine id (signups.id) */
  decideSignup(id: number, action: 'approve' | 'reject', body: SignupDecisionRequest): Observable<SignupStatusResponse> {
    return this.http.post<SignupStatusResponse>(API.platform.signups.action(id, action), body);
  }

  /* «فريق المنصة» (A3) */
  createStaff(body: PlatformStaffCreateRequest): Observable<PlatformStaffCreateResponse> {
    return this.http.post<PlatformStaffCreateResponse>(API.platform.staff.create, body);
  }
  resetStaffPassword(id: number): Observable<PlatformStaffResetPasswordResponse> {
    return this.http.post<PlatformStaffResetPasswordResponse>(API.platform.staff.resetPassword(id), {});
  }

  /* platform_settings (A3): PUT `{value, version}` (strict); the version the editor loaded guards against two admins saving at once (409 setting_stale) */
  setting<K extends PlatformSettingKey>(key: K): Observable<PlatformSettingDto<K>> {
    return this.http.get<PlatformSettingDto<K>>(API.platform.settings(key));
  }
  saveSetting<K extends PlatformSettingKey>(key: K, value: PlatformSettings[K], version: number | null): Observable<PlatformSettingDto<K>> {
    const body: PlatformSettingWrite<K> = { value, version: version ?? 0 };
    return this.http.put<PlatformSettingDto<K>>(API.platform.settings(key), body);
  }

  /* Odoo (A1, integrations:test) */
  odooPing(): Observable<OdooPingResult> {
    return this.http.post<OdooPingResult>(API.platform.integrations.odooPing, {});
  }
  odooTestOtp(body: OdooTestOtpRequest): Observable<OdooTestOtpResponse> {
    return this.http.post<OdooTestOtpResponse>(API.platform.integrations.odooTestOtp, body);
  }
}
