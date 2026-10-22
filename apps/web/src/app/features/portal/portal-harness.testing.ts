import { Injector, runInInjectionContext, signal, type Provider } from '@angular/core';
import { HttpBackend, HttpClient, HttpErrorResponse, HttpResponse, type HttpRequest } from '@angular/common/http';
import { Observable, of, throwError } from 'rxjs';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PortalSessionPort } from '@ecms/client/portal/portal-session.port';
import { PortalSession } from './portal-session';

/**
 * OWNER: W6 (Phase 4). The portal specs' harness (node, no TestBed — the repo's way: `import '@angular/compiler'` in the
 * spec, an Injector over a recording HttpBackend). Not part of the app: nothing imports it but the portal's *.spec.ts.
 *
 * `reply(req)` answers each request: a body (200), `status(204)`, an `apiError(…)`, or `offline()`; a Promise delays it.
 */
export type Reply = unknown;

export const apiError = (status: number, code?: string, details?: Record<string, unknown>) =>
  new HttpErrorResponse({ status, error: code ? { statusCode: status, code, message: code, ...(details ? { details } : {}) } : null });

/** An answer with no body (204). */
export const noContent = () => new HttpResponse({ status: 204, body: null });

/** No answer at all (HttpClient's status 0). */
export const offline = () => new HttpErrorResponse({ status: 0, error: null });

export interface Harness {
  injector: Injector;
  requests: HttpRequest<unknown>[];
  /** the language the fake I18nService reports */
  lang: ReturnType<typeof signal<'ar' | 'en'>>;
  run<T>(make: () => T): T;
}

export function portalHarness(reply: (req: HttpRequest<unknown>) => Reply | Promise<Reply>, providers: Provider[] = []): Harness {
  const requests: HttpRequest<unknown>[] = [];
  const lang = signal<'ar' | 'en'>('ar');
  const backend: HttpBackend = {
    handle: (req) => {
      requests.push(req);
      return new Observable((sub) => {
        Promise.resolve(reply(req)).then((r) => {
          const out = r instanceof HttpErrorResponse ? throwError(() => r) : r instanceof HttpResponse ? of(r) : of(new HttpResponse({ status: 200, body: r, url: req.url }));
          out.subscribe(sub);
        });
      });
    },
  };
  const injector = Injector.create({
    providers: [
      { provide: HttpBackend, useValue: backend },
      // straight to the backend: the app's interceptor has its own spec (and the portal's calls never need it)
      { provide: HttpClient, useValue: new HttpClient(backend) },
      { provide: I18nService, useValue: { lang, l: (v: { ar: string; en?: string } | null) => (v ? (v as Record<string, string>)[lang()] || v.ar : ''), t: (k: string) => k } },
      // the portal's routes bind the session port (portal.routes.ts)
      { provide: PortalSessionPort, useExisting: PortalSession },
      ...providers,
    ],
  });
  return { injector, requests, lang, run: (make) => runInInjectionContext(injector, make) };
}

/** Lets pending microtasks (the fake backend's promises) settle. */
export const flush = async (times = 5): Promise<void> => {
  for (let i = 0; i < times; i++) await new Promise((r) => setTimeout(r, 0));
};
