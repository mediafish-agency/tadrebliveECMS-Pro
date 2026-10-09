/**
 * Beacons of the public sites, on ANY host (isPublicPath: no tenant lookup, no tenant pool; docs/SAAS-DESIGN.md §1.6):
 *  - POST API.publicSite.collect (CollectRequest → 204): dropped without analytics consent; the host is recorded only as
 *    'platform' / 'center', and in Phase 1 only the platform site's events are forwarded (center hosts never reach a
 *    third party). Meta gets an event only with marketing consent.
 *  - POST API.publicSite.rum (RumBeacon → 204): Core Web Vitals, no cookie, no identifier.
 * Both answer 204 whatever happens to the event (a beacon has no use for errors), except a malformed body (422).
 * site.js sends them as `application/json` (navigator.sendBeacon with a JSON Blob, or fetch keepalive).
 */
import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { COLLECT_EVENTS, RUM_LIMITS, RUM_METRICS, SITE_HOST_KINDS, type SiteHostKind } from '@ecms/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { AnyHost, Public } from '../../auth/decorators.js';
import { env } from '../../config/env.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { normalizeHost } from '../../core/tenancy/host.js';
import { UtmSchema, idText } from '../common/schemas.js';
import { AnalyticsRelay } from './relay.js';
import { RumService } from './rum.js';

export const CollectSchema = z.object({
  event: z.enum(COLLECT_EVENTS),
  page: z.string().trim().min(1).max(500).regex(/^\/(?!\/)[^\s]*$/),
  referrer: z.string().trim().max(500).nullish().transform((v) => v || null),
  utm: UtmSchema,
  consent: z.object({ version: z.number().int().min(0).max(999_999), analytics: z.boolean(), marketing: z.boolean() }),
  cid: idText(100),
  fbc: idText(300),
  fbp: idText(300),
});

export const RumSchema = z.object({
  metric: z.enum(RUM_METRICS),
  value: z.number().finite().min(0).max(RUM_LIMITS.maxValueMs),
  pageType: z.string().regex(RUM_LIMITS.pageTypeRe),
  hostKind: z.enum(SITE_HOST_KINDS),
});

/** 'platform' on the platform host, 'center' anywhere else (never a tenant lookup). */
export const hostKindOf = (req: Request): SiteHostKind => (normalizeHost(req.hostname) === env().PLATFORM_HOST.toLowerCase() ? 'platform' : 'center');

const BEACON_THROTTLE = { default: { limit: 120, ttl: 60_000 } };

@AnyHost()
@Public()
@Controller('api/public')
export class PublicIntakeController {
  constructor(private readonly relay: AnalyticsRelay, private readonly rum: RumService) {}

  @Throttle(BEACON_THROTTLE)
  @Post('collect')
  @HttpCode(204)
  collect(@Body(new ZodPipe(CollectSchema)) b: z.infer<typeof CollectSchema>, @Req() req: Request): void {
    if (!b.consent.analytics) return;
    if (hostKindOf(req) !== 'platform') return;
    const marketing = b.consent.marketing;
    this.relay.enqueue({
      name: b.event, cid: b.cid, page: b.page, referrer: b.referrer, utm: b.utm, marketing, at: Date.now(),
      fbc: marketing ? b.fbc : null, fbp: marketing ? b.fbp : null,
      userAgent: marketing ? (req.header('user-agent') ?? null)?.slice(0, 400) ?? null : null, ip: marketing ? (req.ip ?? null) : null,
    });
  }

  @Throttle(BEACON_THROTTLE)
  @Post('rum')
  @HttpCode(204)
  beacon(@Body(new ZodPipe(RumSchema)) b: z.infer<typeof RumSchema>, @Req() req: Request): void {
    // the host decides the kind (a beacon cannot pass itself off as the platform's)
    this.rum.record(b, hostKindOf(req));
  }
}
