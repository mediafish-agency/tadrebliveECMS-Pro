import { type HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { Injector, inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthService, NoSessionError } from '../auth/auth.service';
import { I18nService } from '../i18n/i18n.service';
import { SubscriptionAccess, isAccess402 } from './subscription-access';

/**
 * Adds Bearer token + Accept-Language to /api calls; on a 401 refreshes once and retries with the new token.
 * A 402 of the «اشتراك المركز» gate (`subscription_read_only` / `subscription_billing_only`) is handed to
 * SubscriptionAccess (a notice, or the paywall) and still reaches the caller as an error.
 */
export const apiInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api')) return next(req);
  const auth = inject(AuthService);
  const i18n = inject(I18nService);
  const injector = inject(Injector);
  const withAuth = (token: string | null) =>
    req.clone({ setHeaders: { 'Accept-Language': i18n.lang(), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  /** the gate's 402: resolved only when one arrives (never a cost on the ordinary request) */
  const gate = (e: HttpErrorResponse) => {
    const code = (e.error as { code?: unknown } | null)?.code;
    if (isAccess402(e.status, code)) injector.get(SubscriptionAccess, null)?.blocked(code);
    return throwError(() => e);
  };
  return next(withAuth(auth.accessToken())).pipe(
    catchError((e: HttpErrorResponse) => {
      if (e.status === 402) return gate(e);
      if (e.status !== 401 || req.url.startsWith('/api/auth/') || req.url === '/api/boot') return throwError(() => e);
      return auth.refreshOnce().pipe(
        // no session left (204: no refresh cookie; 401: it ended) → login page; the caller still gets this request's 401.
        // Only a failed refresh does that: an error of the retried request (422, 409…) is the caller's to show.
        catchError((err) => {
          auth.expire();
          return throwError(() => (err instanceof NoSessionError ? e : err));
        }),
        switchMap((token) =>
          next(withAuth(token)).pipe(
            // the freshly refreshed token was rejected too (e.g. revoked) → the session is over
            catchError((retryErr: HttpErrorResponse) => {
              if (retryErr.status === 401) auth.expire();
              if (retryErr.status === 402) return gate(retryErr);
              return throwError(() => retryErr);
            }),
          ),
        ),
      );
    }),
  );
};
