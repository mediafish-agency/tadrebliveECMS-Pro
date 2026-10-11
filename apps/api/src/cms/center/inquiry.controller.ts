/**
 * The website's inquiry intake «طلبات الالتحاق» (API.publicSite.inquiries / inquiriesForm; SiteInquiryRequest in
 * @ecms/shared site/center-dto.ts). A CENTER-host route (the default route kind: tenant), @Public — deliberately NOT in
 * isPublicPath(): it is the only public site path that resolves the center and opens its pool. Never gated by the
 * subscription's access mode (@Public routes are not), so a read_only center still receives requests.
 *
 *   POST /api/public/site/inquiries        JSON → 200 {ok: true}
 *        403 inquiry_origin (a cross-site / opaque Origin), 422 inquiry_invalid (`details.issues`; consent required),
 *        400 form_rejected (`details.reason`: `expired` time trap, `missing` — the JSON post needs one —, or
 *        `site_off`: the center's site is not live — never published, taken down, or answering its 503 page — so its
 *        host takes no request and notifies nobody), 429
 *        inquiry_rate_limited (the DB-counted limits); a bot (honeypot, forged or too-fast time trap) gets exactly the
 *        success answer and nothing is stored (inquiries.service.ts).
 *   POST /api/public/site/inquiries/form   the no-JS form post (urlencoded, the same field names; `consent` = on / 1 /
 *        true; no time-trap token: a page without script cannot fetch one) → 303 back to the form's page (`sourcePath`, same site only; `/contact` when absent) with `?sent=1`, or
 *        `?error=invalid | rate_limited | rejected`.
 * Both are throttled in memory on top of the DB-counted limits. A controller constructed without its service answers
 * 501 `not_implemented` (the p3-0 skeleton's answer).
 */
import { Body, Controller, HttpCode, HttpException, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { SiteInquiryResponse } from '@ecms/shared';
import type { Request, Response } from 'express';
import { Public } from '../../auth/decorators.js';
import { sameSiteOrigin } from '../../commerce/common/request.js';
import { SourcePathSchema } from '../../commerce/common/schemas.js';
import { honeypotFilled } from '../../commerce/common/form-guard.js';
import { siteError } from './errors.js';
import { SiteInquiriesService } from './inquiries.service.js';
import { inquiryFromForm, inquirySchema } from './schemas.js';

const THROTTLE = { default: { limit: 20, ttl: 60_000 } };

interface ZodIssueLike {
  path: PropertyKey[];
  message: string;
  code: string;
}
const issuesOf = (issues: readonly ZodIssueLike[]) =>
  issues.slice(0, 20).map((i) => ({ path: i.path.map(String).join('.'), code: i.code === 'custom' || i.message === 'consent_required' ? i.message : i.code }));

const field = (raw: unknown, key: string): unknown => (raw && typeof raw === 'object' ? (raw as Record<string, unknown>)[key] : undefined);

@Public()
@Controller('api/public/site/inquiries')
export class SiteInquiryController {
  constructor(private readonly inquiries?: SiteInquiriesService) {}

  private need(): SiteInquiriesService {
    if (!this.inquiries) throw siteError('not_implemented');
    return this.inquiries;
  }

  /** JSON (SiteInquiryResponse) */
  @Throttle(THROTTLE)
  @Post()
  @HttpCode(200)
  create(@Body() body?: unknown, @Req() req?: Request): Promise<SiteInquiryResponse> {
    const svc = this.need();
    return (async () => {
      if (!sameSiteOrigin(req!)) throw siteError('inquiry_origin');
      // a bot gets the success answer before anything else is looked at (nothing about the data leaks)
      if (honeypotFilled(field(body, 'website'))) return { ok: true as const };
      const parsed = inquirySchema.safeParse(body ?? {});
      if (!parsed.success) throw siteError('inquiry_invalid', { issues: issuesOf(parsed.error.issues) });
      await svc.submit(parsed.data, req!.ip ?? null, 'json');
      return { ok: true as const };
    })();
  }

  /** The no-JS form post (application/x-www-form-urlencoded): 303 back to the site. */
  @Throttle(THROTTLE)
  @Post('form')
  @HttpCode(303)
  form(@Body() raw?: unknown, @Req() req?: Request, @Res() res?: Response): Promise<void> {
    const svc = this.need();
    return (async () => {
      const fields = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
      const back = SourcePathSchema.safeParse(typeof fields['sourcePath'] === 'string' ? fields['sourcePath'] : null);
      const page = (back.success && back.data ? back.data : '/contact').split(/[?#]/)[0]!;
      let outcome = 'sent=1';
      if (!sameSiteOrigin(req!)) outcome = 'error=rejected';
      else if (!honeypotFilled(fields['website'])) {
        const parsed = inquirySchema.safeParse(inquiryFromForm(fields));
        if (!parsed.success) outcome = 'error=invalid';
        else {
          try {
            await svc.submit(parsed.data, req!.ip ?? null, 'form');
          } catch (e) {
            if (!(e instanceof HttpException)) throw e;
            const code = (e.getResponse() as { code?: string }).code;
            outcome = code === 'inquiry_rate_limited' ? 'error=rate_limited' : 'error=rejected';
          }
        }
      }
      res!.setHeader('Cache-Control', 'no-store');
      res!.redirect(303, `${page}?${outcome}`);
    })();
  }
}
