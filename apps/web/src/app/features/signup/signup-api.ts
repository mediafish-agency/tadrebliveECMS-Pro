import { HttpBackend, HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';
import {
  API,
  type OtpChallengeInfo, type SaasPlansResponse, type SignupCompleteRequest, type SignupMode, type SignupSlugCheck, type SignupStartRequest,
  type SignupStartResponse, type SignupStatusResponse, type SignupTextsGlobal, type SignupVerifyRequest, type SignupVerifyResponse,
} from '@ecms/shared';
import { I18nService } from '../../core/i18n/i18n.service';

/**
 * GET — what /signup needs before step 1. NOT in the p1-0 contract yet: proposed to the lead as
 * `API.saas.signup.config` + `SignupConfigResponse` (commerce.ts), served by A1 (commerce/signup). Until it exists the
 * wizard falls back to its i18n texts, and learns the mode from step 1's answer (`SignupStartResponse.mode`, or 403
 * `signup_closed`).
 */
export const SIGNUP_CONFIG_URL = '/api/public/signup/config';

/** The proposed `SignupConfigResponse` (see SIGNUP_CONFIG_URL). Every field is optional on read: an older API may omit it. */
export interface SignupConfig {
  /** platform_settings.signup.mode */
  mode: SignupMode;
  /** the PUBLISHED cms_globals.signup_texts; null = never published (the wizard's i18n texts apply) */
  texts: SignupTextsGlobal | null;
  /** versions of the published legal pages, recorded with the consent (`SaasConsents.versions`) */
  legalVersions?: Record<string, string> | null;
  /** platform_settings.brand.salesWhatsApp (digits): «تحتاج إلى مساعدة؟ راسلنا عبر واتساب» */
  salesWhatsApp?: string | null;
}

/**
 * GET — the signed time trap of every public form (`SignupStartRequest.formToken`), as A1 serves it (commerce/signup:
 * `{token, minSec, maxAgeSec}`; any host). NOT in `API.*` yet: proposed to the lead as `API.publicSite.formToken`.
 * A request without a token is still accepted by the API (a no-JS form cannot fetch one), so a failed fetch only
 * drops this one check.
 */
export const FORM_TOKEN_URL = '/api/public/form-token';

export interface FormTokenResponse {
  token: string;
  /** the token is refused when posted sooner than this after it was issued */
  minSec: number;
  /** … or later than this */
  maxAgeSec: number;
}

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
    return firstValueFrom(this.http.get<SignupConfig>(SIGNUP_CONFIG_URL, { headers: this.headers() }));
  }

  formToken(): Promise<FormTokenResponse> {
    return firstValueFrom(this.http.get<FormTokenResponse>(FORM_TOKEN_URL, { headers: this.headers() }));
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
