/**
 * Beacons of the public sites, on ANY host (isPublicPath: no tenant lookup, no tenant pool; docs/SAAS-DESIGN.md §1.6):
 *  - POST API.publicSite.collect (CollectRequest → 204): dropped without analytics consent — in the body AND in the
 *    visitor's `ecms_consent` cookie (the server's own record; common/request.ts storedConsent); the host is recorded
 *    only as 'platform' / 'center', and in Phase 1 only the platform site's events are forwarded (center hosts never
 *    reach a third party). Meta gets an event only with marketing consent (body and cookie). No query string or
 *    fragment ever leaves: the page is its path only and the referrer its origin + path (site.js sends them so; the
 *    server enforces it, since a query can carry a phone, an email or a search).
 *  - POST API.publicSite.rum (RumBeacon → 204): Core Web Vitals, no cookie, no identifier.
 * Both answer 204 whatever happens to the event (a beacon has no use for errors), except a malformed body (422).
 * site.js sends them as `application/json` (navigator.sendBeacon with a JSON Blob, or fetch keepalive).
 */
import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { COLLECT_EVENTS, RUM_LIMITS, RUM_METRICS, SITE_HOST_KINDS, isSitePageType, type SiteHostKind } from '@ecms/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { AnyHost, Public, SiteSafe } from '../../auth/decorators.js';
import { env } from '../../config/env.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { normalizeHost } from '../../core/tenancy/host.js';
import { storedConsent } from '../common/request.js';
import { UtmSchema, idText } from '../common/schemas.js';
import { AnalyticsRelay } from './relay.js';
import { RumService } from './rum.js';

/** A page path without its query or fragment. */
export const pathOnly = (page: string): string => page.split(/[?#]/, 1)[0] || '/';

/** An http(s) referrer as origin + path (never its query, fragment or credentials); null for anything else. */
export function referrerOf(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? `${u.origin}${u.pathname}`.slice(0, 500) : null;
  } catch {
    return null;
  }
}

export const CollectSchema = z.object({
  event: z.enum(COLLECT_EVENTS),
  page: z.string().trim().min(1).max(500).regex(/^\/(?!\/)[^\s]*$/).transform(pathOnly),
  referrer: z.string().trim().max(500).nullish().transform(referrerOf),
  utm: UtmSchema,
  consent: z.object({ version: z.number().int().min(0).max(999_999), analytics: z.boolean(), marketing: z.boolean() }),
  cid: idText(100),
  fbc: idText(300),
  fbp: idText(300),
});

export const RumSchema = z.object({
  metric: z.enum(RUM_METRICS),
  value: z.number().finite().min(0).max(RUM_LIMITS.maxValueMs),
  // the closed list only: a forged beacon never adds a web_vitals_daily key
  pageType: z.string().regex(RUM_LIMITS.pageTypeRe).refine(isSitePageType),
  hostKind: z.enum(SITE_HOST_KINDS),
});

/** 'platform' on the platform host, 'center' anywhere else (never a tenant lookup). */
export const hostKindOf = (req: Request): SiteHostKind => (normalizeHost(req.hostname) === env().PLATFORM_HOST.toLowerCase() ? 'platform' : 'center');

const BEACON_THROTTLE = { default: { limit: 120, ttl: 60_000 } };

// Phase 7 (§A.2): the beacons answer on the marketing host after the console moved too (collect and rum are public
// paths already; P7-B's /csp-report rides on this)
@AnyHost()
@SiteSafe()
@Public()
@Controller('api/public')
export class PublicIntakeController {
  constructor(private readonly relay: AnalyticsRelay, private readonly rum: RumService) {}

  @Throttle(BEACON_THROTTLE)
  @Post('collect')
  @HttpCode(204)
  collect(@Body(new ZodPipe(CollectSchema)) b: z.infer<typeof CollectSchema>, @Req() req: Request): void {
    const stored = storedConsent(req);
    if (!b.consent.analytics || !stored?.analytics) return;
    if (hostKindOf(req) !== 'platform') return;
    const marketing = b.consent.marketing && stored.marketing;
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
