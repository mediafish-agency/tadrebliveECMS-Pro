/**
 * Odoo's signed billing doorbell (docs/ODOO-ECMS-API.md v1.1 §11; API.saas.odooEvents = POST
 * /api/public/billing/odoo-events). The path, `@AnyHost() @Public()`, `@HttpCode(204)` and `req.rawBody` are p2-0's
 * seam (the route inventory and the seam spec pin them); the body is B1's (doorbell.ts DoorbellService.receive).
 *
 * Any host, no tenant lookup: the path is in isPublicPath() (core/tenancy/host.ts), so a request on `127.0.0.1:<port>`
 * (a developer's Odoo), the platform host or a center host is the same `public` request; RouteKindGuard lets the
 * `public` route kind through only for @AnyHost(). The HMAC covers the exact bytes: main.ts creates the app with
 * `rawBody: true` (configureApp's JSON parser inherits it) and every HTTP spec passes `{ rawBody: true }` to
 * createNestApplication() itself.
 *
 * Answers: 204 (accepted, a duplicate, or an event of the other environment recorded `env_mismatch`); 401
 * `invalid_signature` (missing / bad signature, timestamp outside ±300 s; nothing enqueued; alert after repeats);
 * 400 `invalid_body`; 503 `billing_unavailable` while no callback secret is stored (Odoo retries; polling covers it).
 * State changes only from the pulled get_invoice.
 */
import { Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { AnyHost, Public } from '../../auth/decorators.js';
import { DoorbellService } from './doorbell.js';

@AnyHost()
@Public()
@Controller('api/public/billing/odoo-events')
export class OdooEventsController {
  constructor(private readonly doorbell: DoorbellService) {}

  /** Odoo retries a refused delivery (1 min … 24 h); the limit only stops a flood. */
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @Post()
  @HttpCode(204)
  async receive(@Req() req: RawBodyRequest<Request>): Promise<void> {
    await this.doorbell.receive(req.headers, req.rawBody);
  }
}
