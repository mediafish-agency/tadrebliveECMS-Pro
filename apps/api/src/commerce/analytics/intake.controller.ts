/**
 * Beacons of the public sites, on ANY host (no tenant lookup, no tenant pool; docs/SAAS-DESIGN.md §1.6, Phase 7 §B.3):
 *  - POST API.publicSite.collect (CollectRequest → 204): page_view, view_content, contact. Kept only when the visitor's
 *    `ecms_consent` cookie (the server's own record; common/request.ts storedConsent) agrees with the body: GA4 needs
 *    analytics, Meta and TikTok marketing — each provider checks its own bit (providers/*.ts). The host is recorded
 *    only as 'platform' / 'center', and only the platform site's events are forwarded (center hosts never reach a third
 *    party). The vendors' ids come from the request's own cookies (`_ga`, `_ga_<stream>`, `_fbp`, `_fbc`, `_ttp`,
 *    `_ecms_cid`; the body's are a fallback); the user agent and the IP go along only with marketing consent. The
 *    page's event id (`eventId`) is the browser pixel's too; `gtag: true` = the page's gtag sent it, so GA4 gets nothing
 *    from here. No query string or fragment ever leaves: the page is its path only and the referrer its origin + path
 *    (a query can carry a phone, an email or a search). A Phase 6 page's `generate_lead` (LEGACY_COLLECT_EVENTS) is
 *    accepted for one release and dropped: the lead endpoint sends the real one (GA4 never gets an event twice).
 *  - POST API.publicSite.rum (RumBeacon → 204): Core Web Vitals, no cookie, no identifier.
 *  - POST /api/public/csp-report (Phase 7): the tag pages' CSP violations (`report-uri`; application/csp-report or
 *    application/reports+json, at most 16 KB): COUNTED only — the directive and the blocked origin — for /admin/health.
 * Every one answers 204 whatever happens to the event (a beacon has no use for errors), except a malformed body (422).
 * site.js sends the first two as `application/json` (navigator.sendBeacon with a JSON Blob, or fetch keepalive).
 */
import { randomBytes } from 'node:crypto';
import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  COLLECT_EVENTS, LEGACY_COLLECT_EVENTS, PAGE_EVENT_ID_RE, RUM_LIMITS, RUM_METRICS, SITE_HOST_KINDS, isSitePageType, type SiteHostKind,
} from '@ecms/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { AnyHost, Public, SiteSafe } from '../../auth/decorators.js';
import { env } from '../../config/env.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { normalizeHost } from '../../core/tenancy/host.js';
import { UtmSchema, idText } from '../common/schemas.js';
import { hashedIds } from './hash.js';
import { AnalyticsRelay } from './relay.js';
import { RumService } from './rum.js';
import { liveRequest } from './server-events.js';
import { trackingStats } from './stats.js';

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
  event: z.enum([...COLLECT_EVENTS, ...LEGACY_COLLECT_EVENTS]),
  page: z.string().trim().min(1).max(500).regex(/^\/(?!\/)[^\s]*$/).transform(pathOnly),
  referrer: z.string().trim().max(500).nullish().transform(referrerOf),
  utm: UtmSchema,
  consent: z.object({ version: z.number().int().min(0).max(999_999), analytics: z.boolean(), marketing: z.boolean() }),
  eventId: z.string().regex(PAGE_EVENT_ID_RE).nullish(),
  gtag: z.boolean().nullish(),
  pageType: z.string().max(40).nullish().transform((v) => (v && isSitePageType(v) ? v : null)),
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

/** The event id the browser gave, else one of our own (a Phase 6 page: no browser pixel to match). */
const pageEventId = (event: string, given: string | null | undefined): string => given ?? `${event === 'view_content' ? 'vc' : event === 'contact' ? 'ct' : 'pv'}.${randomBytes(8).toString('hex')}`;

const BEACON_THROTTLE = { default: { limit: 120, ttl: 60_000 } };
const CSP_THROTTLE = { default: { limit: 60, ttl: 60_000 } };
export const CSP_REPORT_MAX_BYTES = 16 * 1024;

/** The bytes of a body no parser took (application/csp-report, application/reports+json), at most `max`; null when larger. */
function rawBodyOf(req: Request, max: number): Promise<string | null> {
  const parsed = req.body as unknown;
  if (parsed && typeof parsed === 'object' && Object.keys(parsed).length) return Promise.resolve(JSON.stringify(parsed));
  if (!req.readable) return Promise.resolve(null);
  return new Promise((done) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.byteLength;
      if (size <= max) chunks.push(c);
    });
    req.on('end', () => done(size > max ? null : Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => done(null));
  });
}

/** A violation's counter key, `<directive> <blocked>` — both reduced to safe tokens (an origin, or a CSP keyword). */
export function cspReportKeys(raw: string): string[] {
  let doc: unknown;
  try {
    doc = JSON.parse(raw);
  } catch {
    return [];
  }
  const reports: Record<string, unknown>[] = [];
  if (Array.isArray(doc)) {
    // Reporting API: [{type: 'csp-violation', body: {effectiveDirective, blockedURL}}]
    for (const r of doc.slice(0, 20)) {
      const body = r && typeof r === 'object' ? (r as { type?: unknown; body?: unknown }) : null;
      if (body?.type === 'csp-violation' && body.body && typeof body.body === 'object') {
        const b = body.body as Record<string, unknown>;
        reports.push({ directive: b['effectiveDirective'], blocked: b['blockedURL'] });
      }
    }
  } else if (doc && typeof doc === 'object' && (doc as Record<string, unknown>)['csp-report']) {
    const r = (doc as Record<string, Record<string, unknown>>)['csp-report']!;
    reports.push({ directive: r['effective-directive'] ?? r['violated-directive'], blocked: r['blocked-uri'] });
  }
  return reports.map(({ directive, blocked }) => {
    const d = typeof directive === 'string' ? directive.trim().split(/\s+/)[0]!.toLowerCase() : '';
    const dir = /^[a-z-]{3,40}$/.test(d) ? d : 'unknown';
    let what = 'other';
    if (typeof blocked === 'string') {
      const b = blocked.trim();
      if (/^[a-z-]{1,30}$/i.test(b)) what = b.toLowerCase();
      else {
        try {
          const u = new URL(b);
          if (u.protocol === 'https:' || u.protocol === 'http:') what = u.origin.toLowerCase().slice(0, 120);
          else if (/^[a-z-]{1,20}:$/.test(u.protocol)) what = u.protocol.slice(0, -1);
        } catch { /* other */ }
      }
    }
    return `${dir} ${what}`;
  });
}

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
  async collect(@Body(new ZodPipe(CollectSchema)) b: z.infer<typeof CollectSchema>, @Req() req: Request): Promise<void> {
    if (hostKindOf(req) !== 'platform' || b.event === 'generate_lead') return;
    const live = liveRequest(req, await this.relay.ga4MeasurementId());
    const analytics = b.consent.analytics && !!live.consent?.analytics;
    const marketing = b.consent.marketing && !!live.consent?.marketing;
    if (!analytics && !marketing) return;
    // `_ecms_cid` exists only with analytics consent: the cookie of this request, else what site.js read of it
    const cid = analytics ? (live.cookies.ecmsCid ?? b.cid) : null;
    this.relay.enqueue({
      name: b.event, eventId: pageEventId(b.event, b.eventId), at: Date.now(), page: b.page, referrer: b.referrer, utm: b.utm,
      consent: { analytics, marketing }, consentVersion: live.consent?.version ?? 1, gtag: !!b.gtag, ...(b.event === 'view_content' && b.pageType ? { contentName: b.pageType } : {}),
      gaClientId: analytics ? (live.cookies.gaCid ?? cid) : null, gaSessionId: analytics ? live.cookies.gaSid : null,
      ...(marketing ? {
        fbp: live.cookies.fbp ?? b.fbp, fbc: live.cookies.fbc ?? b.fbc, ttp: live.cookies.ttp, ttclid: b.utm?.ttclid ?? null,
        userAgent: live.userAgent, ip: live.ip, hashed: hashedIds({ cid }),
      } : {}),
    });
  }

  @Throttle(BEACON_THROTTLE)
  @Post('rum')
  @HttpCode(204)
  beacon(@Body(new ZodPipe(RumSchema)) b: z.infer<typeof RumSchema>, @Req() req: Request): void {
    // the host decides the kind (a beacon cannot pass itself off as the platform's)
    this.rum.record(b, hostKindOf(req));
  }

  /** The tag pages' CSP violations: counted (directive + blocked origin), never stored, never logged. */
  @Throttle(CSP_THROTTLE)
  @Post('csp-report')
  @HttpCode(204)
  async cspReport(@Req() req: Request): Promise<void> {
    if (hostKindOf(req) !== 'platform') return;
    const raw = await rawBodyOf(req, CSP_REPORT_MAX_BYTES);
    if (!raw) return;
    for (const key of cspReportKeys(raw).slice(0, 20)) trackingStats.cspViolation(key);
  }
}
