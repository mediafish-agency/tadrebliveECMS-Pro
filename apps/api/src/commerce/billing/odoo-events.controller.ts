/**
 * Odoo's signed billing doorbell (docs/ODOO-ECMS-API.md v1.1 §11; API.saas.odooEvents = POST
 * /api/public/billing/odoo-events). p2-0 SKELETON: the route, its decorators and the raw-body seam are fixed here; B1
 * replaces the handler body (and only the body: the path, `@AnyHost() @Public()`, `@HttpCode(204)` and `req.rawBody`
 * stay — the route inventory and the seam spec pin them).
 *
 * Any host, no tenant lookup: the path is in isPublicPath() (core/tenancy/host.ts), so a request on `127.0.0.1:<port>`
 * (a developer's Odoo), the platform host or a center host is the same `public` request; RouteKindGuard lets the
 * `public` route kind through only for @AnyHost(). The body must be checked over its exact bytes: main.ts creates the
 * app with `rawBody: true` (configureApp's JSON parser inherits it) and every HTTP spec passes `{ rawBody: true }` to
 * createNestApplication() itself.
 *
 * B1's handler, in order: the three X-ECMS-* headers and the timestamp within ±300 s → the constant-time HMAC
 * (`v1=` + hex HMAC-SHA256 of `<timestamp>.<rawBody>`, keyed with the callback secret's TEXT from platform_secrets
 * `odoo.callback_secret`) → the body parses as OdooCallbackBody with the header's event id → billing_events (source
 * `callback`, ON CONFLICT (event_id) DO NOTHING) → one coalesced `pull_invoice` op → 204. 401 `invalid_signature`,
 * 400 `invalid_body`, 503 `billing_unavailable` (no callback secret yet); an event of the other environment is
 * recorded (`env_mismatch`) and answered 204. State changes only from the pulled get_invoice.
 */
import { Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { AnyHost, Public } from '../../auth/decorators.js';
import { apiError } from '../../core/http/errors.js';

@AnyHost()
@Public()
@Controller('api/public/billing/odoo-events')
export class OdooEventsController {
  /** Until B1: 501 `not_implemented` (Odoo retries, list_events polling is the fallback). `details.received` = the raw body's byte length (the seam spec). */
  @Post()
  @HttpCode(204)
  receive(@Req() req: RawBodyRequest<Request>): void {
    throw apiError(501, 'not_implemented', { ar: 'استقبال إشعارات Odoo غير متاح بعد.', en: 'Odoo events are not handled yet.' }, {
      received: req.rawBody?.length ?? null,
    });
  }
}
