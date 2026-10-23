/**
 * «الدفع» on the center's «اشتراك المركز» page — API.saas.subscriptionBilling.* except `cancel` (B3's
 * CenterSubscriptionController serves GET /api/subscription and POST /api/subscription/cancel on the same prefix).
 * Center host, the OWNER only (`users.is_owner`; 403 owner_only otherwise, decision 19: no tenant permission), every
 * route @BillingAccess() so it keeps working in `billing_only` (the paywall) and `read_only`. `ref` = the invoice's
 * uuid (`billing_invoices.ref`, the `?inv=` of the return URL); another center's ref is a 404.
 */
import { Body, Controller, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  SAAS_INVOICE_REF_RE, SAAS_PERIODS, SAAS_PLAN_CODE_RE, isValidNationalId,
  type SaasBillingDetails, type SaasCancelReferenceResponse, type SaasCenterBillingView, type SaasCheckoutResponse, type SaasInvoiceRefreshResponse,
  type SaasPayResponse,
} from '@ecms/shared';
import { z } from 'zod';
import { BillingAccess } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentTenant, currentUser } from '../../core/tenancy/tenant-context.js';
import { saasError } from '../common/messages.js';
import { EgMobileSchema } from '../common/schemas.js';
import { CenterBillingService } from './center-billing.service.js';
import { billingError } from './errors.js';

/** an optional text: trimmed, empty → null */
const opt = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);

export const BillingDetailsSchema = z.object({
  legalName: z.string().trim().min(2).max(128),
  legalNameEn: opt(128),
  phone: EgMobileSchema,
  email: z.union([z.literal(''), z.email().max(254)]).nullish().transform((v) => v || null),
  /** the tax registration number «البطاقة الضريبية» (digits, optionally grouped with dashes) */
  taxId: z.string().trim().max(32).regex(/^[0-9A-Za-z-]*$/, { error: 'tax_id' }).nullish().transform((v) => v || null),
  /** an individual owner's 14-digit national ID */
  nationalId: z.string().trim().nullish().transform((v) => v || null).refine((v) => v === null || isValidNationalId(v), { error: 'national_id' }),
  address: z.object({ governorate: opt(128), city: opt(128), street: opt(128) }).nullish().transform((v) => (v && (v.governorate || v.city || v.street) ? v : null)),
  lang: z.enum(['ar', 'en']),
});
const CheckoutSchema = z.object({ period: z.enum(SAAS_PERIODS), planCode: z.string().regex(SAAS_PLAN_CODE_RE).optional() });

const refOf = (ref: string): string => {
  if (!SAAS_INVOICE_REF_RE.test(ref)) throw billingError('invoice_not_found');
  return ref;
};

/** The owner of the center (403 owner_only for anyone else). */
function owner(): { tenantId: number; userId: number } {
  const u = currentUser();
  if (!u.isOwner) throw saasError('owner_only');
  return { tenantId: currentTenant().id, userId: u.id };
}

@Controller('api/subscription')
export class CenterBillingController {
  constructor(private readonly billing: CenterBillingService) {}

  @BillingAccess()
  @Get('billing')
  view(): Promise<SaasCenterBillingView> {
    return this.billing.view(owner().tenantId);
  }

  @BillingAccess()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Put('billing-details')
  details(@Body(new ZodPipe(BillingDetailsSchema)) b: z.infer<typeof BillingDetailsSchema>): Promise<SaasBillingDetails> {
    const o = owner();
    const { phone, ...rest } = b;
    return this.billing.saveDetails(o.tenantId, o.userId, { ...rest, phoneE164: phone });
  }

  @BillingAccess()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('checkout')
  @HttpCode(200)
  checkout(@Body(new ZodPipe(CheckoutSchema)) b: z.infer<typeof CheckoutSchema>): Promise<SaasCheckoutResponse> {
    const o = owner();
    return this.billing.checkout(o.tenantId, o.userId, b.period, new Date(), b.planCode);
  }

  @BillingAccess()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('invoices/:ref/pay')
  @HttpCode(200)
  pay(@Param('ref') ref: string): Promise<SaasPayResponse> {
    return this.billing.pay(owner().tenantId, refOf(ref));
  }

  @BillingAccess()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('invoices/:ref/refresh')
  @HttpCode(200)
  refresh(@Param('ref') ref: string): Promise<SaasInvoiceRefreshResponse> {
    return this.billing.refresh(owner().tenantId, refOf(ref));
  }

  @BillingAccess()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('invoices/:ref/cancel-reference')
  @HttpCode(200)
  cancelReference(@Param('ref') ref: string): Promise<SaasCancelReferenceResponse> {
    const o = owner();
    return this.billing.cancelReference(o.tenantId, refOf(ref), `owner:${o.userId}`);
  }
}
