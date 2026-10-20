/**
 * «الدفع» in cart mode — API.saas.subscriptionOrders.* (docs/CART-PAYMENTS-PLAN.md §B.4). Center host, the OWNER only
 * (`users.is_owner`; 403 owner_only otherwise), every route @BillingAccess() (it keeps working in `billing_only`: the
 * paywall pays through it) and no-store (pci.ts, registered in app-setup.ts — errors included). `ref` = the order's
 * uuid; another center's ref is a 404. Throttles: create 10/min, read 60/min, saved cards 30/min, the card 5/min (and the
 * per-tenant attempt / decline limits of the service), the other methods 10/min, poll 30/min, reset 10/min.
 *
 * The card route reads its body itself (its own 4 KB parser kept no raw copy, app-setup.ts): parseCardPay() puts the
 * values in their wrappers, the body is wiped at once, and any failure that is not one of the fixed answers becomes a
 * PaymentPathError (only the error's class is logged — never its message, which might quote an input).
 */
import { Body, Controller, Delete, Get, HttpCode, HttpException, Logger, Param, Post, Query, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  SAAS_INVOICE_REF_RE, SAAS_PERIODS,
  type SaasOrderView, type SaasPayStep, type SaasSavedCardsResponse,
} from '@ecms/shared';
import type { Request } from 'express';
import { z } from 'zod';
import { BillingAccess } from '../../../auth/decorators.js';
import { ZodPipe } from '../../../core/http/zod.pipe.js';
import { currentTenant, currentUser } from '../../../core/tenancy/tenant-context.js';
import { saasError } from '../../common/messages.js';
import { billingError } from '../errors.js';
import { parseCardPay, parseWalletPay, wipeBody } from './card-input.js';
import { OrderPaymentService, type PayInput } from './order-payment.service.js';
import { PaymentPathError } from './pci.js';

const CreateSchema = z.object({ period: z.enum(SAAS_PERIODS) }).strict();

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
    return this.pay.create(o.tenantId, o.userId, b.period);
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
      const p = parseCardPay(req.body);
      const input: PayInput = p.kind === 'new' ? { method: 'card', card: p.card } : { method: 'card', tokenId: p.tokenId, cvv: p.cvv };
      return input;
    }, ref);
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
   * A payment request whose body carries a secret (a card, a wallet phone): owner first, then the body read into its
   * wrappers and wiped at once; an unexpected failure becomes a PaymentPathError (its class logged, nothing else).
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
