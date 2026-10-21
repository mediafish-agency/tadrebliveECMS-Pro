import { HttpBackend, HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';
import {
  API,
  type FormTokenResponse, type OtpChallengeInfo, type SaasPlansResponse, type SignupCompleteRequest, type SignupConfigResponse, type SignupSlugCheck,
  type SignupStartRequest, type SignupStartResponse, type SignupStatusResponse, type SignupVerifyRequest, type SignupVerifyResponse,
} from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';

/**
 * GET API.saas.signup.config — what /signup needs before step 1 (A1). When it fails the wizard falls back to its i18n
 * texts and learns the mode from step 1's answer (`SignupStartResponse.mode`, or 403 `signup_closed`). Fields are read
 * defensively (`?.`): an older API may omit one.
 */
export type SignupConfig = SignupConfigResponse;

/**
 * GET API.publicSite.formToken — the signed time trap of the public forms (`SignupStartRequest.formToken`). A request
 * without a token is still accepted by the API (a no-JS form cannot fetch one), so a failed fetch only drops this check.
 */
export type { FormTokenResponse };

/**
 * The public signup API (API.saas.signup.*, platform host). It goes straight to the HTTP backend, past the app's
 * interceptor: a visitor has no session, and a 401 of an expired `signup` token must reach the wizard (step 1 again)
 * instead of the interceptor's refresh-and-go-to-login. The `signup` token travels only as this call's Bearer header.
 */
@Injectable()
export class SignupApi {
  private http = new HttpClient(inject(HttpBackend));
  private i18n = inject(I18nService);

  private headers(token?: string | null, post = false): HttpHeaders {
    let h = new HttpHeaders({ 'Accept-Language': this.i18n.lang() });
    if (post) h = h.set('X-ECMS', '1');
    if (token) h = h.set('Authorization', `Bearer ${token}`);
    return h;
  }

  config(): Promise<SignupConfig> {
    return firstValueFrom(this.http.get<SignupConfig>(API.saas.signup.config, { headers: this.headers() }));
  }

  formToken(): Promise<FormTokenResponse> {
    return firstValueFrom(this.http.get<FormTokenResponse>(API.publicSite.formToken, { headers: this.headers() }));
  }

  plans(): Promise<SaasPlansResponse> {
    return firstValueFrom(this.http.get<SaasPlansResponse>(API.saas.plans, { headers: this.headers() }));
  }

  start(body: SignupStartRequest): Promise<SignupStartResponse> {
    return firstValueFrom(this.http.post<SignupStartResponse>(API.saas.signup.start, body, { headers: this.headers(null, true) }));
  }

  resend(signupId: string): Promise<OtpChallengeInfo> {
    return firstValueFrom(this.http.post<OtpChallengeInfo>(API.saas.signup.resend(encodeURIComponent(signupId)), {}, { headers: this.headers(null, true) }));
  }

  verify(signupId: string, body: SignupVerifyRequest): Promise<SignupVerifyResponse> {
    return firstValueFrom(this.http.post<SignupVerifyResponse>(API.saas.signup.verify(encodeURIComponent(signupId)), body, { headers: this.headers(null, true) }));
  }

  /**
   * The live slug check (an Observable, so a newer keystroke cancels the older request). With the signup's id the API
   * also holds an available slug for that signup for 30 minutes (SIGNUP_LIMITS.slugReserveMinutes; A1's `&id=`, beside
   * the contract's `?s=`); the «اقتراح» candidates are checked without it, so they never move the hold.
   */
  slug(slug: string, signupId?: string | null): Observable<SignupSlugCheck> {
    let params = new HttpParams().set('s', slug);
    if (signupId) params = params.set('id', signupId);
    return this.http.get<SignupSlugCheck>(API.saas.signup.slug, { headers: this.headers(), params });
  }

  /** Step 3. `token` = the signup JWT (instant); assisted signups have none. */
  complete(signupId: string, body: SignupCompleteRequest, token: string | null): Promise<SignupStatusResponse> {
    return firstValueFrom(
      this.http.post<SignupStatusResponse>(API.saas.signup.complete(encodeURIComponent(signupId)), body, { headers: this.headers(token, true) }),
    );
  }

  status(signupId: string, token: string | null): Promise<SignupStatusResponse> {
    return firstValueFrom(this.http.get<SignupStatusResponse>(API.saas.signup.status(encodeURIComponent(signupId)), { headers: this.headers(token) }));
  }
}
