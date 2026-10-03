import { type HttpErrorResponse, type HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { I18nService } from '../i18n/i18n.service';

/** Adds Bearer token + Accept-Language to /api calls; refreshes once on 401. */
export const apiInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api')) return next(req);
  const auth = inject(AuthService);
  const i18n = inject(I18nService);
  const withAuth = (token: string | null) =>
    req.clone({ setHeaders: { 'Accept-Language': i18n.lang(), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  return next(withAuth(auth.accessToken())).pipe(
    catchError((e: HttpErrorResponse) => {
      if (e.status !== 401 || req.url.startsWith('/api/auth/') || req.url === '/api/boot') return throwError(() => e);
      return auth.refreshOnce().pipe(
        switchMap((token) => next(withAuth(token))),
        catchError((err) => {
          auth.expire();
          return throwError(() => err);
        }),
      );
    }),
  );
};
