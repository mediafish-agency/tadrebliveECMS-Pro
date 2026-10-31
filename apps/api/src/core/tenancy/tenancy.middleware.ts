/**
 * Global middleware (every route): builds the request context and runs the rest of the pipeline inside
 * AsyncLocalStorage (`als.run(ctx, next)`), so ctx()/tdb()/pdb() work in guards, pipes, controllers and services.
 *   public paths (/api/public/{health,collect,rum,…}, /internal/*)  → kind 'public' (no lookup)
 *   CONSOLE_HOST                     → kind 'platform', surface 'console' (Phase 7: the console's own host)
 *   PLATFORM_HOST                    → kind 'platform', surface 'site' once the console moved, else 'both'
 *   anything else                    → tenant_domains lookup (verified) + status / schema gate
 */
import { HttpException, Injectable, type NestMiddleware } from '@nestjs/common';
import { OFFLINE_PATHS } from '@ecms/shared';
import type { NextFunction, Request, Response } from 'express';
import { env, isProd } from '../../config/env.js';
import { latestSchemaVersion } from '../../db/migrator.js';
import { platformDb } from '../../db/platform-db.js';
import { tenantPools } from '../../db/tenant-pools.js';
import { apiError } from '../http/errors.js';
import { attachRequestLog, requestIdFor } from '../http/request-log.js';
import { platformHosts } from './console-host.js';
import { classifyRequest, langFromHeader, normalizeHost, primaryDomainFor } from './host.js';
import { noteTenantActivity } from './tenant-activity.js';
import { gateTenant } from './tenant-gate.js';
import { als, type ReqCtx } from './tenant-context.js';
import { TenantResolver } from './tenant-resolver.service.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Escape hatch for callback-style libraries: re-enter with als.run(req.ecms, …). */
      ecms?: ReqCtx;
    }
  }
}

@Injectable()
export class TenancyMiddleware implements NestMiddleware {
  constructor(private readonly resolver: TenantResolver) {}

  async use(req: Request, res: Response, next: NextFunction): Promise<void> {
    const e = env();
    const requestId = requestIdFor(req);
    res.setHeader('X-Request-Id', requestId);
    const host = this.effectiveHost(req);
    const { kind, surface } = classifyRequest(req.path, host, platformHosts(e));
    const c: ReqCtx = {
      kind, surface, tenant: null, db: null, platformDb: platformDb(),
      lang: langFromHeader(req.headers['accept-language']), host: host ?? '', ip: req.ip, requestId,
      // «الحسابات»: the reception screen's money calls (the shift and require-shift apply there only)
      station: req.headers['x-ecms-station'] === 'pos' ? 'pos' : null,
    };
    attachRequestLog(req, res, c);

    if (kind === 'tenant') {
      if (!host) throw apiError(400, 'invalid_host', { ar: 'العنوان غير صحيح', en: 'Invalid host' });
      const tenant = await this.resolver.resolve(host);
      const rejection = gateTenant(tenant, latestSchemaVersion('tenant'));
      // a PC's operations pass a suspended center's gate: the money was taken before anyone could know, so they are kept (`held`), not applied
      const heldOps = rejection?.code === 'tenant_suspended' && req.method === 'POST' && req.path === OFFLINE_PATHS.ops;
      if (rejection && !heldOps) throw new HttpException({ statusCode: rejection.status, code: rejection.code, message: rejection.message }, rejection.status);
      c.tenant = tenant;
      c.db = tenantPools().get(tenant!.dbName).db;
      noteTenantActivity(tenant!);
    }
    req.ecms = c;
    als.run(c, next);
  }

  /**
   * Normalized Host; outside production `X-Tenant-Slug` may pick a center (dev servers without subdomains) — never on the
   * platform or the console host.
   */
  private effectiveHost(req: Request): string | null {
    const host = normalizeHost(req.hostname);
    const devSlug = !isProd() ? req.header('x-tenant-slug')?.trim().toLowerCase() : undefined;
    const e = env();
    if (devSlug && /^[a-z][a-z0-9-]{2,30}$/.test(devSlug) && host !== e.PLATFORM_HOST.toLowerCase() && host !== e.CONSOLE_HOST) {
      return primaryDomainFor(devSlug, e.TENANT_BASE_DOMAIN);
    }
    return host;
  }
}
