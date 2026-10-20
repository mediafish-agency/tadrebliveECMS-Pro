/**
 * «فواتير الاشتراكات» in the console — API.platform.billing.* (docs/SAAS-DESIGN.md §5.6; @ecms/shared saas-billing.ts).
 * Platform host only (@PlatformApi()); reads need `saas-invoice:read` (accounting, owner; support reads too), every
 * action and `issue` `saas-invoice:manage` (accounting's `saas-invoice:*`, the owner's `*`), the readiness checklist
 * `integrations:test`. One route per action of SAAS_ADMIN_INVOICE_ACTIONS (API.platform.billing.invoiceAction), the
 * ECMS-only «إغلاق محليًا» (close-missing) included.
 * `id` is the ENGINE id (billing_invoices.id), never the uuid ref; no answer ever carries a pay or
 * PDF link.
 * Cart payments (B4): an order's detail `orders/:id` (`saas-order:read`; the engine id, billing_orders.id) and one route
 * per action of SAAS_ADMIN_ORDER_ACTIONS (`saas-invoice:manage`, a reason, audited); `issue` offers an order in cart mode.
 */
import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  SAAS_PERIODS,
  type SaasAdminInvoiceAction, type SaasAdminInvoiceActionResponse, type SaasAgingReport, type SaasBillingReadiness, type SaasInvoiceAdminDetail,
  type SaasReconciliationReport, type SaasRevenueReport, type SaasAdminIssueResponse, type SaasAdminOrderAction, type SaasAdminOrderActionResponse,
  type SaasOrderAdminDetail,
} from '@ecms/shared';
import { z } from 'zod';
import { Can, PlatformApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentUser } from '../../core/tenancy/tenant-context.js';
import { ConsoleBillingService } from './console-billing.service.js';
import { ConsoleOrdersService } from './console-orders.service.js';
import { BillingReadinessService } from './readiness.js';
import { BillingReportsService } from './reports.js';

const Id = new ParseIntPipe({ errorHttpStatusCode: 404 });
const ActionSchema = z.object({
  reason: z.string().trim().max(500).default(''),
  amount: z.number().positive().max(1_000_000_000).nullish(),
});
type ActionBody = z.infer<typeof ActionSchema>;
const IssueSchema = z.object({
  kind: z.enum(['initial', 'reactivation', 'manual']),
  period: z.enum(SAAS_PERIODS),
  periodStart: z.iso.date().nullish(),
  reason: z.string().trim().max(500).default(''),
});
const OrderActionSchema = z.object({ reason: z.string().trim().max(500).default('') });
type OrderActionBody = z.infer<typeof OrderActionSchema>;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

@PlatformApi()
@Controller('api/platform/billing')
export class ConsoleBillingController {
  constructor(
    private readonly billing: ConsoleBillingService,
    private readonly reports: BillingReportsService,
    private readonly readinessService: BillingReadinessService,
    private readonly orders: ConsoleOrdersService,
  ) {}

  @Get('invoices/:id')
  @Can('saas-invoice', 'read')
  invoice(@Param('id', Id) id: number): Promise<SaasInvoiceAdminDetail> {
    return this.billing.detail(id);
  }

  /** «مزامنة»: ops that gave up run again under their keys, then a pull. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('invoices/:id/resync')
  @HttpCode(200)
  @Can('saas-invoice:manage')
  resync(@Param('id', Id) id: number, @Body(new ZodPipe(ActionSchema)) b: ActionBody): Promise<SaasAdminInvoiceActionResponse> {
    return this.act(id, 'resync', b);
  }

  /** «إلغاء الفاتورة» (Odoo cancels, or credits a hash-locked / ETA invoice). */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('invoices/:id/cancel')
  @HttpCode(200)
  @Can('saas-invoice:manage')
  cancel(@Param('id', Id) id: number, @Body(new ZodPipe(ActionSchema)) b: ActionBody): Promise<SaasAdminInvoiceActionResponse> {
    return this.act(id, 'cancel', b);
  }

  /** «إشعار دائن» (`amount` gross; default: all that is not credited yet). */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('invoices/:id/credit')
  @HttpCode(200)
  @Can('saas-invoice:manage')
  credit(@Param('id', Id) id: number, @Body(new ZodPipe(ActionSchema)) b: ActionBody): Promise<SaasAdminInvoiceActionResponse> {
    return this.act(id, 'credit', b);
  }

  /** «تحديث رابط الدفع» (stored; never answered). */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('invoices/:id/refresh-link')
  @HttpCode(200)
  @Can('saas-invoice:manage')
  refreshLink(@Param('id', Id) id: number, @Body(new ZodPipe(ActionSchema)) b: ActionBody): Promise<SaasAdminInvoiceActionResponse> {
    return this.act(id, 'refresh-link', b);
  }

  /** «إلغاء الرقم المرجعي». */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('invoices/:id/cancel-reference')
  @HttpCode(200)
  @Can('saas-invoice:manage')
  cancelReference(@Param('id', Id) id: number, @Body(new ZodPipe(ActionSchema)) b: ActionBody): Promise<SaasAdminInvoiceActionResponse> {
    return this.act(id, 'cancel-reference', b);
  }

  /**
   * «إغلاق محليًا»: closes in ECMS only a live invoice Odoo no longer has (a fresh get_invoice answered 404
   * invoice_not_found); anything else is 409 invoice_close_refused and changes nothing (console-billing.service.ts).
   */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('invoices/:id/close-missing')
  @HttpCode(200)
  @Can('saas-invoice:manage')
  closeMissing(@Param('id', Id) id: number, @Body(new ZodPipe(ActionSchema)) b: ActionBody): Promise<SaasAdminInvoiceActionResponse> {
    return this.act(id, 'close-missing', b);
  }

  private act(id: number, action: SaasAdminInvoiceAction, b: ActionBody): Promise<SaasAdminInvoiceActionResponse> {
    return this.billing.action(id, action, { reason: b.reason, amount: b.amount ?? null }, currentUser().id);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('subscriptions/:tenantId/issue')
  @HttpCode(200)
  @Can('saas-invoice:manage')
  issue(@Param('tenantId', Id) tenantId: number, @Body(new ZodPipe(IssueSchema)) b: z.infer<typeof IssueSchema>): Promise<SaasAdminIssueResponse> {
    return this.billing.issue(tenantId, { kind: b.kind, period: b.period, periodStart: b.periodStart ?? null, reason: b.reason }, currentUser().id);
  }

  /* ------------------------------------------------------------------ cart payments: orders (B4) */

  @Get('orders/:id')
  @Can('saas-order', 'read')
  order(@Param('id', Id) id: number): Promise<SaasOrderAdminDetail> {
    return this.orders.detail(id);
  }

  /** «مزامنة»: ops that gave up run again under their keys, then a pull (get_order). */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('orders/:id/resync')
  @HttpCode(200)
  @Can('saas-invoice:manage')
  orderResync(@Param('id', Id) id: number, @Body(new ZodPipe(OrderActionSchema)) b: OrderActionBody): Promise<SaasAdminOrderActionResponse> {
    return this.orderAct(id, 'resync', b);
  }

  /** «إلغاء الطلب» (a draft locally, else cancel_order — Fawry first). */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('orders/:id/cancel')
  @HttpCode(200)
  @Can('saas-invoice:manage')
  orderCancel(@Param('id', Id) id: number, @Body(new ZodPipe(OrderActionSchema)) b: OrderActionBody): Promise<SaasAdminOrderActionResponse> {
    return this.orderAct(id, 'cancel', b);
  }

  /** «إلغاء محاولة الدفع» (reset_payment: Fawry cancels the live attempt first). */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('orders/:id/reset-payment')
  @HttpCode(200)
  @Can('saas-invoice:manage')
  orderReset(@Param('id', Id) id: number, @Body(new ZodPipe(OrderActionSchema)) b: OrderActionBody): Promise<SaasAdminOrderActionResponse> {
    return this.orderAct(id, 'reset-payment', b);
  }

  /** «تطبيق دفعة متأخرة» (money after an ECMS void; refused while a sibling of the period is paid or live). */
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('orders/:id/apply-late-payment')
  @HttpCode(200)
  @Can('saas-invoice:manage')
  orderApplyLate(@Param('id', Id) id: number, @Body(new ZodPipe(OrderActionSchema)) b: OrderActionBody): Promise<SaasAdminOrderActionResponse> {
    return this.orderAct(id, 'apply-late-payment', b);
  }

  private orderAct(id: number, action: SaasAdminOrderAction, b: OrderActionBody): Promise<SaasAdminOrderActionResponse> {
    return this.orders.action(id, action, { reason: b.reason }, currentUser().id);
  }

  @Get('revenue')
  @Can('saas-invoice', 'read')
  revenue(@Query('from') from?: string, @Query('to') to?: string): Promise<SaasRevenueReport> {
    return this.reports.revenue(from && MONTH.test(from) ? from : null, to && MONTH.test(to) ? to : null);
  }

  @Get('aging')
  @Can('saas-invoice', 'read')
  aging(@Query('asOf') asOf?: string): Promise<SaasAgingReport> {
    return this.reports.aging(asOf && DAY.test(asOf) ? asOf : null);
  }

  @Get('reconciliation')
  @Can('saas-invoice', 'read')
  reconciliation(@Query('days') days?: string): Promise<SaasReconciliationReport> {
    const n = Number(days);
    return this.reports.reconciliation(Number.isInteger(n) && n >= 1 && n <= 35 ? n : 7);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Get('readiness')
  @Can('integrations:test')
  readiness(): Promise<SaasBillingReadiness> {
    return this.readinessService.check();
  }
}
