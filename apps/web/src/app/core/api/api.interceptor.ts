import { type HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { Injector, inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthService, NoSessionError } from '../auth/auth.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { isAccess402 } from '@ecms/client/http/access-402';

/**
 * Adds Bearer token + Accept-Language to /api calls; on a 401 refreshes once and retries with the new token.
 * A 402 of the «اشتراك المركز» gate (`subscription_read_only` / `subscription_billing_only`) is handed to
 * SubscriptionAccess (a notice, or the paywall) and still reaches the caller as an error. SubscriptionAccess (and the
 * notification service it uses) is a lazy chunk, loaded with the first such 402: the initial bundle stays as it was.
 */
export const apiInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api')) return next(req);
  const i18n = inject(I18nService);
  // the student and guardian portal (Phase 4): never a staff token, never the staff refresh — the portal's own client
  // (features/portal, W6) sends its portal Bearer and refreshes through API.portal.auth.refresh (/api/portal-admin is staff)
  if (isPortalApiUrl(req.url)) return next(req.clone({ setHeaders: { 'Accept-Language': i18n.lang() } }));
  const auth = inject(AuthService);
  const injector = inject(Injector);
  const withAuth = (token: string | null) =>
    req.clone({ setHeaders: { 'Accept-Language': i18n.lang(), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  /** the gate's 402: SubscriptionAccess is loaded only when one arrives (never a cost on the ordinary request) */
  const gate = (e: HttpErrorResponse) => {
    const code = (e.error as { code?: unknown } | null)?.code;
    if (isAccess402(e.status, code)) {
      import('./subscription-access')
        .then((m) => injector.get(m.SubscriptionAccess, null)?.blocked(code))
        .catch(() => undefined); // an app being torn down: the caller has its error anyway
    }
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

/** `/api/portal` and `/api/portal/…` — the guardians' API (not `/api/portal-admin`, the staff's). */
export const isPortalApiUrl = (url: string): boolean => /^\/api\/portal(?:[/?#]|$)/.test(url);
