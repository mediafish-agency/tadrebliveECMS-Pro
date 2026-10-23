/**
 * «الدفع» in cart mode — API.saas.subscriptionOrders.* (docs/CART-PAYMENTS-PLAN.md §B.4; docs/ODOO-ECMS-API.md §23.6).
 * Center host, the OWNER only (`users.is_owner`; 403 owner_only otherwise), every route @BillingAccess() (it keeps
 * working in `billing_only`: the paywall pays through it) and no-store (pci.ts, registered in app-setup.ts — errors
 * included). `ref` = the order's uuid; another center's ref is a 404. Throttles: create 10/min, read 60/min, saved cards
 * 30/min, the card 5/min and «إضافة بطاقة جديدة» 5/min (and the per-tenant attempt / decline limits of the service), the
 * other methods 10/min, poll 30/min, reset 10/min.
 *
 * The card (v1.3): `pay/card/add` answers Fawry's plugin page for the browser (a top-level navigation; the card is
 * typed there and never reaches ECMS), `pay/card` charges a SAVED card by its token id. Their bodies (and the wallet's)
 * are read by the routes themselves (their own 4 KB parser kept no raw copy, app-setup.ts): card-input.ts refuses card
 * data (`card_data_not_accepted`, nothing logged), the body is wiped at once, and any failure that is not one of the
 * fixed answers becomes a PaymentPathError (only the error's class is logged — never its message, which might quote an
 * input).
 *
 * Phase 10 (docs/CONTRACTS.md «Phase 10 — step 0» rules 3–4): `orders` takes the plan and the packs of the new period
 * (SaasCreateOrderRequest.planCode / addons); `change/quote` answers the prorated SaasChangeQuote of an upgrade / packs
 * added now (nothing stored, 30/min) and `change` creates the `change` order for it (10/min; 409 change_quote_changed when
 * `expectedGross` differs from the server's total, 409 plan_change_blocked {why}).
 */
import { Body, Controller, Delete, Get, HttpCode, HttpException, Logger, Param, Post, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  SAAS_ADDON_CODE_RE, SAAS_INVOICE_REF_RE, SAAS_PERIODS, SAAS_PLAN_CODE_RE,
  type Lang, type SaasCardAddResponse, type SaasChangeQuote, type SaasChangeRequest, type SaasOrderView, type SaasPayStep, type SaasSavedCardsResponse,
} from '@ecms/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { BillingAccess } from '../../../auth/decorators.js';
import { ZodPipe } from '../../../core/http/zod.pipe.js';
import { currentTenant, currentUser } from '../../../core/tenancy/tenant-context.js';
import { saasError } from '../../common/messages.js';
import { billingError } from '../errors.js';
import { parseCardAdd, parseCardPay, parseWalletPay, wipeBody } from './card-input.js';
import { OrderPaymentService, type PayInput } from './order-payment.service.js';
import { PaymentPathError } from './pci.js';

/** The WHOLE pack quantities (code → 0–100; the add-on's own max is checked by the service). */
const AddonsSchema = z.record(z.string().regex(SAAS_ADDON_CODE_RE), z.number().int().min(0).max(100)).refine((o) => Object.keys(o).length <= 10, { error: 'too_many' });
const CreateSchema = z.object({
  period: z.enum(SAAS_PERIODS),
  planCode: z.string().regex(SAAS_PLAN_CODE_RE).optional(),
  addons: AddonsSchema.optional(),
}).strict();
const ChangeSchema = z.object({
  planCode: z.string().regex(SAAS_PLAN_CODE_RE).optional(),
  addons: AddonsSchema.optional(),
  expectedGross: z.number().finite().min(0).max(1_000_000_000).optional(),
}).strict() satisfies z.ZodType<SaasChangeRequest>;

const refOf = (ref: string): string => {
  if (!SAAS_INVOICE_REF_RE.test(ref)) throw billingError('order_not_found');
  return ref;
};

/** The owner of the center (403 owner_only for anyone else). */
function owner(): { tenantId: number; userId: number } {
  const u = currentUser();
  if (!u.isOwner) throw saasError('owner_only');
  return { tenantId: currentTenant().id, userId: u.id };
}

@Controller('api/subscription')
export class CenterOrdersController {
  private readonly log = new Logger('BillingPay');

  constructor(private readonly pay: OrderPaymentService) {}

  @BillingAccess()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('orders')
  @HttpCode(200)
  create(@Body(new ZodPipe(CreateSchema)) b: z.infer<typeof CreateSchema>): Promise<SaasOrderView> {
    const o = owner();
    return this.pay.create(o.tenantId, o.userId, b.period, new Date(), { planCode: b.planCode, addons: b.addons });
  }

  /** Phase 10: «ترقية الباقة / زيادة المساحة» — the prorated price (nothing stored). */
  @BillingAccess()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('change/quote')
  @HttpCode(200)
  changeQuote(@Body(new ZodPipe(ChangeSchema)) b: SaasChangeRequest): Promise<SaasChangeQuote> {
    return this.pay.quote(owner().tenantId, b);
  }

  /** Phase 10: the `change` order of the confirmed quote (then the usual pay routes). */
  @BillingAccess()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('change')
  @HttpCode(200)
  change(@Body(new ZodPipe(ChangeSchema)) b: SaasChangeRequest): Promise<SaasOrderView> {
    const o = owner();
    return this.pay.change(o.tenantId, o.userId, b);
  }

  @BillingAccess()
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Get('orders/:ref')
  view(@Param('ref') ref: string): Promise<SaasOrderView> {
    return this.pay.view(owner().tenantId, refOf(ref));
  }

  @BillingAccess()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get('orders/:ref/saved-cards')
  savedCards(@Param('ref') ref: string): Promise<SaasSavedCardsResponse> {
    return this.pay.savedCards(owner().tenantId, refOf(ref));
  }

  @BillingAccess()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('orders/:ref/pay/card')
  @HttpCode(200)
  async payCard(@Param('ref') ref: string, @Req() req: Request): Promise<SaasPayStep> {
    return this.guarded(req, () => {
      const input: PayInput = { method: 'card', tokenId: parseCardPay(req.body).tokenId };
      return input;
    }, ref);
  }

  /** «إضافة بطاقة جديدة»: Odoo's start_card_tokenization → Fawry's plugin page (the card is typed there only). */
  @BillingAccess()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('orders/:ref/pay/card/add')
  @HttpCode(200)
  async addCard(@Param('ref') ref: string, @Req() req: Request): Promise<SaasCardAddResponse> {
    try {
      const o = owner();
      const r = refOf(ref);
      try {
        parseCardAdd(req.body);
      } finally {
        wipeBody(req);
      }
      const lang: Lang = req.ecms?.lang === 'en' ? 'en' : 'ar';
      return await this.pay.addCard(o.tenantId, o.userId, r, lang);
    } catch (e) {
      if (e instanceof HttpException) throw e;
      this.log.warn({ msg: 'card add failed', err: e instanceof Error ? e.name : typeof e });
      throw new PaymentPathError();
    }
  }

  @BillingAccess()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('orders/:ref/pay/reference')
  @HttpCode(200)
  payReference(@Param('ref') ref: string): Promise<SaasPayStep> {
    const o = owner();
    return this.pay.pay(o.tenantId, o.userId, refOf(ref), { method: 'pay_at_fawry' });
  }

  @BillingAccess()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('orders/:ref/pay/wallet')
  @HttpCode(200)
  async payWallet(@Param('ref') ref: string, @Req() req: Request): Promise<SaasPayStep> {
    return this.guarded(req, () => {
      const w = parseWalletPay(req.body);
      const input: PayInput = w.subtype === 'r2p' ? { method: 'wallet', subtype: 'r2p', phone: w.phone } : { method: 'wallet', subtype: 'qr' };
      return input;
    }, ref);
  }

  @BillingAccess()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('orders/:ref/pay/myfawry')
  @HttpCode(200)
  payMyfawry(@Param('ref') ref: string): Promise<SaasPayStep> {
    const o = owner();
    return this.pay.pay(o.tenantId, o.userId, refOf(ref), { method: 'myfawry' });
  }

  @BillingAccess()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('orders/:ref/poll')
  @HttpCode(200)
  poll(@Param('ref') ref: string, @Query('display') display?: string): Promise<SaasOrderView> {
    return this.pay.poll(owner().tenantId, refOf(ref), display === '1' || display === 'true');
  }

  @BillingAccess()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('orders/:ref/reset')
  @HttpCode(200)
  reset(@Param('ref') ref: string): Promise<SaasOrderView> {
    const o = owner();
    return this.pay.reset(o.tenantId, o.userId, refOf(ref));
  }

  @BillingAccess()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Delete('saved-cards/:tokenId')
  @HttpCode(204)
  async deleteSavedCard(@Param('tokenId') tokenId: string): Promise<void> {
    if (!/^[1-9][0-9]{0,9}$/.test(tokenId)) throw billingError('token_not_found');
    await this.pay.deleteSavedCard(owner().tenantId, Number(tokenId));
  }

  /**
   * A payment request read from its own body (a saved card's token id, a wallet phone): owner first, then the body read
   * into its input and wiped at once; an unexpected failure becomes a PaymentPathError (its class logged, nothing else).
   */
  private async guarded(req: Request, read: () => PayInput, ref: string): Promise<SaasPayStep> {
    let input: PayInput | null = null;
    try {
      const o = owner();
      const r = refOf(ref);
      try {
        input = read();
      } finally {
        wipeBody(req);
      }
      return await this.pay.pay(o.tenantId, o.userId, r, input);
    } catch (e) {
      if (e instanceof HttpException) throw e;
      this.log.warn({ msg: 'payment path failed', err: e instanceof Error ? e.name : typeof e });
      throw new PaymentPathError();
    }
  }
}
