/**
 * OWNER: M1 (Meta core). Meta's WhatsApp Business webhook of every center — `https://<platform host>/api/public/wa/hook/<key>`
 * (whatsapp.ts waHookUrl; wa-0 fixed the path, the decorators and the answers below; the bodies are M1's).
 *
 * Any host, no tenant lookup: the prefix is in isPublicPath() (core/tenancy/host.ts), the key is redacted in the API
 * log (request-log.ts redactPath) and `log_skip` in Caddy; RouteKindGuard lets the `public` kind through for @AnyHost().
 * The route is found by `key` in the PLATFORM's wa_routes (an unknown or disabled key: 404, nothing else read).
 *
 *   GET  ?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…  → 200 text/plain = hub.challenge only when the verify
 *        token matches the route's (constant time); sets wa_routes.verified_at («تم التحقق»). Else 403.
 *   POST (Meta's events; JSON)  → the X-Hub-Signature-256 HMAC-SHA256 of the RAW body (req.rawBody; main.ts creates the
 *        app with rawBody: true) with the route's App Secret is checked FIRST (bad / missing: 401, forged_count + 1, an
 *        ops alert past a threshold; nothing stored). Entries whose WABA id or phone_number_id differ from the route's
 *        are dropped (no cross-center injection). The raw event is stored deduplicated (`wa_webhook_events.body_sha256`;
 *        events older than WA_LIMITS.webhookMaxAgeDays ignored) in the center's DB, the answer is 200 at once, and the
 *        worker is woken after commit — even for a locked / suspended center (inbound is always kept; nothing goes out).
 */
import { Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { AnyHost, Public } from '../../auth/decorators.js';
import { waNotImplemented } from '../wa-http.js';

@AnyHost()
@Public()
@Controller('api/public/wa/hook')
export class WaHookController {
  /** Meta's handshake (once per subscription change). */
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Get(':key')
  verify(@Param('key') _key: string, @Query() _query: Record<string, string>): string {
    throw waNotImplemented();
  }

  /** Meta retries a refused delivery for up to 7 days; the limit only stops a flood. */
  @Throttle({ default: { limit: 1200, ttl: 60_000 } })
  @Post(':key')
  @HttpCode(200)
  receive(@Param('key') _key: string, @Req() _req: RawBodyRequest<Request>): void {
    throw waNotImplemented();
  }
}
