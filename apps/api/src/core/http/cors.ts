/**
 * CORS for the «ECMS Pro» app (P8-A1; docs/PHASE8-APPS-PLAN.md §2.6, D6; CONTRACTS «Phase 8 — step 0» Deviation 6).
 * Registered FIRST in configureApp(), so every answer after it — the tenancy middleware's 404 / 423, the guards' 401 /
 * 402 / 403 / 429, the handlers' — carries the headers.
 *
 * It acts ONLY on `/api/*` requests whose Origin is one of MOBILE_APP_ORIGINS (`capacitor://localhost`,
 * `https://localhost`) or, outside production, MOBILE_DEV_ORIGINS — and only where the platform setting `apps` lets the
 * app in: on a CENTER host while `apps.mobile` lists that center, on the PLATFORM (marketing) host while it lists any
 * center; never on the console host, a public path or an unknown host. Then:
 *   - every answer: `Access-Control-Allow-Origin: <the origin>`, `Vary: Origin`, `Access-Control-Expose-Headers`
 *     (MOBILE_CORS_EXPOSE_HEADERS);
 *   - a preflight (OPTIONS + Access-Control-Request-Method): 204 with the methods, the request headers
 *     (MOBILE_CORS_ALLOW_HEADERS) and `Max-Age: 600`, answered here;
 *   - NEVER `Access-Control-Allow-Credentials`: no cookie ever rides along, the bearer tokens decide (the cookie
 *     endpoints still answer an app origin 403 bad_origin — auth/cookies.ts assertSameOriginApiCall).
 * Anything else passes through untouched: while the app is OFF no answer gains a header or changes a byte
 * (test/mobile/off-cors.int.spec.ts). A lookup failure lets the request through without the headers (fail-closed).
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { MOBILE_CORS_ALLOW_HEADERS, MOBILE_CORS_EXPOSE_HEADERS, MOBILE_CORS_MAX_AGE_SEC, MOBILE_CORS_METHODS } from '@ecms/shared';
import { appsAnyListed, appsMobileListed } from '../../auth/apps-state.js';
import { isAppOrigin } from '../../auth/mobile/app-request.js';
import { env, isProd } from '../../config/env.js';
import { platformHosts } from '../tenancy/console-host.js';
import { classifyRequest, normalizeHost, primaryDomainFor } from '../tenancy/host.js';

/** What the middleware needs of TenantResolver (host → center, cached). */
export interface CorsHostResolver {
  resolve(host: string): Promise<{ id: number } | null>;
}

const ALLOW_METHODS = MOBILE_CORS_METHODS.join(', ');
const ALLOW_HEADERS = MOBILE_CORS_ALLOW_HEADERS.join(', ');
const EXPOSE_HEADERS = MOBILE_CORS_EXPOSE_HEADERS.join(', ');

/** The host the tenancy middleware will resolve (its effectiveHost: outside production X-Tenant-Slug may pick a center). */
function effectiveHost(req: Request): string | null {
  const host = normalizeHost(req.hostname);
  if (isProd()) return host;
  const e = env();
  const devSlug = req.header('x-tenant-slug')?.trim().toLowerCase();
  if (devSlug && /^[a-z][a-z0-9-]{2,30}$/.test(devSlug) && host !== e.PLATFORM_HOST.toLowerCase() && host !== e.CONSOLE_HOST) {
    return primaryDomainFor(devSlug, e.TENANT_BASE_DOMAIN);
  }
  return host;
}

/** The app may call this host now. */
async function appAllowedHere(req: Request, resolver: CorsHostResolver | null): Promise<boolean> {
  const host = effectiveHost(req);
  const { kind, surface } = classifyRequest(req.path, host, platformHosts(env()));
  if (kind === 'platform') return surface !== 'console' && (await appsAnyListed());
  if (kind !== 'tenant' || !host || !resolver || typeof resolver.resolve !== 'function') return false;
  const tenant = await resolver.resolve(host);
  return !!tenant && (await appsMobileListed(tenant.id));
}

/** The middleware; `resolver()` is read lazily (the app's TenantResolver; null in a test app without one). */
export function mobileCors(resolver: () => CorsHostResolver | null): RequestHandler {
  const apply = (req: Request, res: Response, origin: string): boolean => {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.append('Vary', 'Origin');
    if (req.method === 'OPTIONS' && req.header('access-control-request-method')) {
      res.setHeader('Access-Control-Allow-Methods', ALLOW_METHODS);
      res.setHeader('Access-Control-Allow-Headers', ALLOW_HEADERS);
      res.setHeader('Access-Control-Max-Age', String(MOBILE_CORS_MAX_AGE_SEC));
      res.status(204).end();
      return true;
    }
    res.setHeader('Access-Control-Expose-Headers', EXPOSE_HEADERS);
    return false;
  };
  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.header('origin');
    if (!origin || !(req.path === '/api' || req.path.startsWith('/api/')) || !isAppOrigin(origin)) return next();
    void (async () => {
      let allowed = false;
      try {
        allowed = await appAllowedHere(req, resolver());
      } catch {
        allowed = false;
      }
      if (allowed && apply(req, res, origin)) return; // a preflight: answered here
      next();
    })();
  };
}
