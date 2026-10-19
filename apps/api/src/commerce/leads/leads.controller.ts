/**
 * Public lead intake on the platform host (route kind platform, no sign-in):
 *  - POST API.publicSite.leads       JSON LeadRequest → {ok: true, eventId} (site.js; Phase 7: `eventId` is the lead's
 *    generate_lead id, which the browser pixels reuse);
 *  - POST API.publicSite.leadsForm   the no-JS form post (urlencoded, the same field names; `consent.privacy` /
 *    `consent.marketing` may come flat as `privacy` / `marketing` = on | 1 | true) → 303 back to `sourcePath` with
 *    `?sent=1`, or `?error=invalid|rate_limited|rejected` (S1 renders the matching message).
 * Both refuse a cross-site Origin (when the browser sends one) and are throttled in memory on top of the DB-counted
 * limits. Phase 7: a stored lead queues its server `generate_lead` (GA4 with analytics consent; Meta and TikTok with
 * marketing consent and the hashed phone / email) by the request's `ecms_consent` cookie; the first touch (`utmFirst`)
 * is kept only with that cookie's analytics consent.
 */
import { Body, Controller, HttpCode, HttpException, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { LeadResponse } from '@ecms/shared';
import type { Request, Response } from 'express';
import { Public, SiteApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { liveRequest, ServerEvents } from '../analytics/server-events.js';
import { assertSameSite, sameSiteOrigin, storedConsent } from '../common/request.js';
import { SourcePathSchema } from '../common/schemas.js';
import { LeadSchema, LeadsService, type LeadInput } from './leads.service.js';

const LEAD_THROTTLE = { default: { limit: 20, ttl: 60_000 } };

const truthy = (v: unknown): boolean => v === true || v === 'on' || v === '1' || v === 'true' || v === 'yes';
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** The flat form fields as a LeadRequest. */
function fromForm(f: Record<string, unknown>): Record<string, unknown> {
  const consent = (f['consent'] && typeof f['consent'] === 'object' ? f['consent'] : {}) as Record<string, unknown>;
  const utm = Object.fromEntries(['source', 'medium', 'campaign', 'term', 'content'].map((k) => [k, str(f[`utm_${k}`])]).filter(([, v]) => v));
  const clicks = Object.fromEntries(['gclid', 'fbclid', 'ttclid', 'gbraid', 'wbraid'].map((k) => [k, str(f[k])]).filter(([, v]) => v));
  return {
    kind: str(f['kind']), name: str(f['name']), phone: str(f['phone']), email: str(f['email']) || null, centerName: str(f['centerName']) || null,
    governorate: str(f['governorate']) || null, studentsRange: str(f['studentsRange']) || null, message: str(f['message']) || null,
    preferredTime: str(f['preferredTime']) || null, sourcePath: str(f['sourcePath']) || null,
    utm: { ...utm, ...clicks }, lang: str(f['lang']) === 'en' ? 'en' : 'ar',
    consent: { privacy: truthy(consent['privacy'] ?? f['privacy']), marketing: truthy(consent['marketing'] ?? f['marketing']) },
    website: str(f['website']) ?? null, formToken: str(f['formToken']) ?? null,
  };
}

// Phase 7 (§A.2): the marketing host only (never the console's)
@SiteApi()
@Controller('api/public/leads')
export class PublicLeadsController {
  constructor(private readonly leads: LeadsService, private readonly events: ServerEvents) {}

  /** Store the lead (the first touch only with the stored analytics consent), then queue its generate_lead. */
  private async store(body: LeadInput, req: Request): Promise<string> {
    const input = { ...body, utmFirst: storedConsent(req)?.analytics ? body.utmFirst : null };
    const r = await this.leads.submit(input, req.ip ?? null);
    if (r.outcome === 'stored') {
      this.events.lead({
        eventId: r.eventId, email: input.email, phoneE164: input.phone, sourcePath: input.sourcePath, utm: input.utm,
        live: liveRequest(req, await this.events.measurementId()),
      });
    }
    return r.eventId;
  }

  @Public()
  @Throttle(LEAD_THROTTLE)
  @Post()
  @HttpCode(200)
  async submit(@Body(new ZodPipe(LeadSchema)) body: LeadInput, @Req() req: Request): Promise<LeadResponse> {
    assertSameSite(req);
    return { ok: true, eventId: await this.store(body, req) };
  }

  @Public()
  @Throttle(LEAD_THROTTLE)
  @Post('form')
  async form(@Body() raw: unknown, @Req() req: Request, @Res() res: Response): Promise<void> {
    const fields = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const back = SourcePathSchema.safeParse(str(fields['sourcePath']) ?? null);
    const page = (back.success && back.data ? back.data : '/').split(/[?#]/)[0]!;
    let outcome = 'sent=1';
    if (!sameSiteOrigin(req)) {
      outcome = 'error=rejected';
    } else {
      const parsed = LeadSchema.safeParse(fromForm(fields));
      if (!parsed.success) outcome = 'error=invalid';
      else {
        try {
          await this.store(parsed.data, req);
        } catch (e) {
          if (!(e instanceof HttpException)) throw e;
          const code = (e.getResponse() as { code?: string }).code;
          outcome = code === 'lead_rate_limited' ? 'error=rate_limited' : 'error=rejected';
        }
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(303, `${page}?${outcome}`);
  }
}
