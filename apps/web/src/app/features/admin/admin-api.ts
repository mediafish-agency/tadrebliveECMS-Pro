import { Injectable, inject } from '@angular/core';
import { HttpClient, type HttpErrorResponse } from '@angular/common/http';
import type { Observable } from 'rxjs';
import {
  API,
  type ApiError,
  type OdooPingResult,
  type OdooTestOtpRequest,
  type OdooTestOtpResponse,
  type PlatformBadges,
  type PlatformDashboardDto,
  type PlatformSettingDto,
  type PlatformSettingKey,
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
 * Console endpoints that are NOT in `API.platform` yet (proposed to the lead in W1's report). Until they exist on a
 * server the pages call them and degrade (isMissingEndpoint).
 */
export const PROPOSED_PLATFORM_ROUTES = {
  /**
   * POST, no body → the acknowledged alert (200): «إغلاق التنبيه» (`ops-alert:ack`). A3 serves it
   * (platform/admin-actions/ops-alerts.controller.ts); proposed as `API.platform.alertAck(id)`.
   */
  alertAck: (id: number) => `/api/platform/ops-alerts/${id}/ack`,
  /** GET (PlatformHealthView): «الحالة» — provisioning queue, OTP use per purpose, renderer, DB connections (not served yet) */
  health: '/api/platform/health',
} as const;

/**
 * GET PROPOSED_PLATFORM_ROUTES.health — every part optional: the page shows what the API exposes. Proposed shape for
 * A3 (`PlatformHealthDto` in platform-console.ts); no personal data.
 */
export interface PlatformHealthView {
  /** ISO timestamp */
  computedAt: string;
  /** centers whose provisioning is running or failed (also read from the engine when this is missing) */
  provisioning?: { tenantId: number; slug: string; status: string; error: string | null; since: string | null }[];
  /** today's OTP sends per purpose against its daily budget (platform_settings.otp.budgets) */
  otp?: { purpose: string; sent: number; budget: number | null; failed: number }[];
  /** OTP_DELIVERY and the Odoo environment of this API (read-only) */
  otpDelivery?: string;
  odooEnvironment?: string | null;
  /**
   * the ecms-site renderer (Phase 1: cache and purges); null = the site process is off on this server. `epoch` below
   * `committedEpoch` = the last publish has not reached the site yet
   */
  renderer?: {
    up: boolean; cacheEntries: number | null; cacheBytes: number | null; lastPurgeAt: string | null; purgesToday: number | null;
    purgeFailuresToday?: number | null; epoch?: number | null; committedEpoch?: number | null; openAlerts?: number;
  } | null;
  /** pg_stat_activity of the platform role: connections by state; null = it could not be read */
  db?: { total: number; active: number; idle: number; idleInTx: number; max: number | null } | null;
  /** jobs (lifecycle tick, metrics rollup…): name, last run, last error */
  jobs?: { name: string; lastRunAt: string | null; ok: boolean; error: string | null }[];
}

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
  ackAlert(id: number): Observable<unknown> {
    return this.http.post(PROPOSED_PLATFORM_ROUTES.alertAck(id), {});
  }
  health(): Observable<PlatformHealthView> {
    return this.http.get<PlatformHealthView>(PROPOSED_PLATFORM_ROUTES.health);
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
    return this.http.put<PlatformSettingDto<K>>(API.platform.settings(key), { value, version: version ?? 0 });
  }

  /* Odoo (A1, integrations:test) */
  odooPing(): Observable<OdooPingResult> {
    return this.http.post<OdooPingResult>(API.platform.integrations.odooPing, {});
  }
  odooTestOtp(body: OdooTestOtpRequest): Observable<OdooTestOtpResponse> {
    return this.http.post<OdooTestOtpResponse>(API.platform.integrations.odooTestOtp, body);
  }
}
