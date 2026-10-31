import { HttpErrorResponse, HttpResponse, type HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { from, map } from 'rxjs';

/** One call the reception screen made, as the local layer sees it. */
export interface LocalRequest {
  method: string;
  /** the URL without its query */
  path: string;
  query: Readonly<Record<string, string>>;
  idempotencyKey: string | null;
  body: unknown;
}

export interface LocalResponse {
  status: number;
  body: unknown;
}

/**
 * What answers the reception screen with no network (docs/DESKTOP-OFFLINE-PLAN.md §2). O0 binds a canned fake; the real one calls
 * the shell over IPC. The page's own code never knows the difference: it goes on using PosApi, BillingApi and the rest.
 */
export abstract class LocalApi {
  abstract handle(req: LocalRequest): Promise<LocalResponse>;
}

/** Nothing leaves this page: every HttpClient call stops here, and `next` is never called. */
export const localApiInterceptor: HttpInterceptorFn = (req) => {
  const query: Record<string, string> = {};
  for (const key of req.params.keys()) query[key] = req.params.get(key) ?? '';
  const [path = req.url, inline] = req.url.split('?');
  for (const [key, value] of new URLSearchParams(inline)) query[key] = value;
  const call = { method: req.method, path, query, idempotencyKey: req.headers.get('Idempotency-Key'), body: req.body };
  return from(inject(LocalApi).handle(call)).pipe(
    map((res) => {
      if (res.status >= 400) throw new HttpErrorResponse({ status: res.status, error: res.body, url: req.url });
      return new HttpResponse({ status: res.status, body: res.body, url: req.url });
    }),
  );
};
