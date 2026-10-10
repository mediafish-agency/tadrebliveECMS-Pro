/**
 * The website's inquiry intake «طلبات الالتحاق» (API.publicSite.inquiries / inquiriesForm; SiteInquiryRequest in
 * @ecms/shared site/center-dto.ts). A CENTER-host route (the default route kind: tenant), @Public — deliberately NOT in
 * isPublicPath(): it is the only public site path that resolves the center and opens its pool. p3-0 SKELETON (501
 * `not_implemented`); A5 owns the body: honeypot, the time trap (formToken), the Origin check, consent, the limits
 * counted in site_inquiries (SITE_INQUIRY_LIMITS: 5 per hour per host + IP hash, 3 per day per phone), the row, the
 * `inquiry.new` notification after commit; the no-JS form answers 303 to `/contact?sent=1` (or the page with `?error=`).
 * Never gated by the subscription's access mode (@Public routes are not), so a read_only center still receives them.
 */
import { Controller, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../auth/decorators.js';
import { apiError } from '../../core/http/errors.js';

const notImplemented = () => apiError(501, 'not_implemented', { ar: 'هذه الخدمة غير متاحة بعد', en: 'Not implemented yet' });

@Public()
@Controller('api/public/site/inquiries')
export class SiteInquiryController {
  /** JSON (SiteInquiryResponse) */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post()
  @HttpCode(200)
  create(): never {
    throw notImplemented();
  }

  /** the no-JS form post (application/x-www-form-urlencoded): 303 back to the site */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('form')
  @HttpCode(303)
  form(): never {
    throw notImplemented();
  }
}
