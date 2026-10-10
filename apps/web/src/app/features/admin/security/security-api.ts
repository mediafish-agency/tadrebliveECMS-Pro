import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { provideTranslocoScope } from '@jsverse/transloco';
import { firstValueFrom, type Observable } from 'rxjs';
import {
  API, TOTP_REQUIRED_ROLES, isPlatformRole, type PlatformTotpDisableRequest, type PlatformTotpRecoveryCodes, type PlatformTotpSetupResponse,
  type PlatformTotpStatus,
} from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';

/** The `security` i18n scope (public/i18n/security/*): the «الأمان» page, the sign-in's code step, the staff page's reset. */
export const SECURITY_SCOPE = provideTranslocoScope('security');

/**
 * POST /api/platform/staff/:id/reset-totp (A4; the owner, staff:manage): another member — no body; the owner's own —
 * the password and a code (PlatformTotpDisableRequest). Not in `API` yet (a shared addition proposed to the lead).
 */
export const staffResetTotpUrl = (id: number): string => `/api/platform/staff/${id}/reset-totp`;

/** data-testid of the staff menu's «إعادة ضبط التحقق بخطوتين» (not in TID yet: proposed with the route). */
export const staffTotpResetTid = (id: number): string => `admin-staff-totp-reset-${id}`;

/** The member's role must have TOTP before billing goes live (platform-perms.ts TOTP_REQUIRED_ROLES). */
export const totpRequiredRole = (role: string | null | undefined): boolean => isPlatformRole(role) && TOTP_REQUIRED_ROLES.includes(role);

/** `code` of an ApiError response (null for anything else). */
export const apiCode = (e: unknown): string | null =>
  e instanceof HttpErrorResponse ? ((e.error as { code?: unknown } | null)?.code as string | undefined) ?? null : null;

/** Recovery codes as the downloaded text file: a header, one code per line. */
export function recoveryCodesFile(email: string, codes: readonly string[], at: Date = new Date()): string {
  return [`ECMS Pro — recovery codes / رموز الاسترداد`, email, at.toISOString().slice(0, 10), '', ...codes, ''].join('\n');
}

/**
 * «التحقق بخطوتين» calls (API.auth.totp.*). The interceptor never refreshes an `/api/auth/*` 401 (the sign-in's own
 * errors live there), so an access token that expired while the page stayed open is refreshed here, once, before the
 * call is retried; a session that cannot be refreshed ends (back to the sign-in page).
 */
@Injectable({ providedIn: 'root' })
export class SecurityApi {
  private http = inject(HttpClient);
  private auth = inject(AuthService);

  status(): Promise<PlatformTotpStatus> {
    return this.call(() => this.http.get<PlatformTotpStatus>(API.auth.totp.status));
  }

  setup(): Promise<PlatformTotpSetupResponse> {
    return this.call(() => this.http.post<PlatformTotpSetupResponse>(API.auth.totp.setup, {}));
  }

  confirm(code: string): Promise<PlatformTotpRecoveryCodes> {
    return this.call(() => this.http.post<PlatformTotpRecoveryCodes>(API.auth.totp.confirm, { code }));
  }

  disable(body: PlatformTotpDisableRequest): Promise<void> {
    return this.call(() => this.http.post<void>(API.auth.totp.disable, body));
  }

  recoveryCodes(code: string): Promise<PlatformTotpRecoveryCodes> {
    return this.call(() => this.http.post<PlatformTotpRecoveryCodes>(API.auth.totp.recoveryCodes, { code }));
  }

  /** The owner: another member's TOTP back to off (`body` empty), or their own with the password and a code. */
  resetStaff(id: number, body: Partial<PlatformTotpDisableRequest> = {}): Promise<void> {
    return firstValueFrom(this.http.post<void>(staffResetTotpUrl(id), body));
  }

  private async call<T>(req: () => Observable<T>): Promise<T> {
    try {
      return await firstValueFrom(req());
    } catch (e) {
      if (!(e instanceof HttpErrorResponse) || e.status !== 401) throw e;
      try {
        await firstValueFrom(this.auth.refreshOnce());
      } catch {
        this.auth.expire();
        throw e;
      }
      return firstValueFrom(req());
    }
  }
}
