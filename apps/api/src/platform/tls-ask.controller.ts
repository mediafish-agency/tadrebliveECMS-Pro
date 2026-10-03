/**
 * Caddy on-demand TLS: GET /internal/tls-ask?domain=<host> → 200 issue a certificate, 404 refuse.
 * Only answers loopback callers (/internal is never proxied). Yes for the platform host and for verified
 * domains of centers that are active, suspended (they still show their notice page) or provisioning.
 */
import { Controller, Get, HttpCode, NotFoundException, Query, Req } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import type { Request } from 'express';
import { AnyHost, Public } from '../auth/decorators.js';
import { env } from '../config/env.js';
import { isLoopback, normalizeHost } from '../core/tenancy/host.js';
import { platformDb } from '../db/platform-db.js';
import { tenantDomains, tenants } from '../db/platform.schema.js';

@Public()
@AnyHost()
@SkipThrottle()
@Controller('internal')
export class TlsAskController {
  @Get('tls-ask')
  @HttpCode(200)
  async ask(@Req() req: Request, @Query('domain') raw: unknown): Promise<{ ok: true }> {
    if (!isLoopback(req.socket.remoteAddress)) throw new NotFoundException({ code: 'not_found' });
    const domain = typeof raw === 'string' ? normalizeHost(raw) : null;
    if (!domain) throw new NotFoundException({ code: 'not_found' });
    if (domain === env().PLATFORM_HOST.toLowerCase()) return { ok: true };
    const rows = await platformDb().select({ id: tenantDomains.id }).from(tenantDomains)
      .innerJoin(tenants, eq(tenants.id, tenantDomains.tenantId))
      .where(and(eq(tenantDomains.domain, domain), isNotNull(tenantDomains.verifiedAt), inArray(tenants.status, ['active', 'suspended', 'provisioning'])))
      .limit(1);
    if (!rows.length) throw new NotFoundException({ code: 'not_found' });
    return { ok: true };
  }
}
