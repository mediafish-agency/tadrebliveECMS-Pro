/**
 * «فواتير الاشتراكات» in the console — API.platform.billing.* (docs/SAAS-DESIGN.md §5.6; @ecms/shared saas-billing.ts).
 * Platform host only (@PlatformApi()); reads need `saas-invoice:read` (accounting, owner; support reads too), every
 * action and `issue` `saas-invoice:manage` (accounting's `saas-invoice:*`, the owner's `*`), the readiness checklist
 * `integrations:test`. One route per action of SAAS_ADMIN_INVOICE_ACTIONS (API.platform.billing.invoiceAction).
 * `id` is the ENGINE id (billing_invoices.id), never the uuid ref; no answer ever carries a pay or
 * PDF link.
 */
import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  SAAS_PERIODS,
  type SaasAdminInvoiceAction, type SaasAdminInvoiceActionResponse, type SaasAgingReport, type SaasBillingReadiness, type SaasInvoiceAdminDetail,
  type SaasReconciliationReport, type SaasRevenueReport,
} from '@ecms/shared';
import { z } from 'zod';
import { Can, PlatformApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentUser } from '../../core/tenancy/tenant-context.js';
import { ConsoleBillingService } from './console-billing.service.js';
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
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

@PlatformApi()
@Controller('api/platform/billing')
export class ConsoleBillingController {
  constructor(
    private readonly billing: ConsoleBillingService,
    private readonly reports: BillingReportsService,
    private readonly readinessService: BillingReadinessService,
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

  private act(id: number, action: SaasAdminInvoiceAction, b: ActionBody): Promise<SaasAdminInvoiceActionResponse> {
    return this.billing.action(id, action, { reason: b.reason, amount: b.amount ?? null }, currentUser().id);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('subscriptions/:tenantId/issue')
  @HttpCode(200)
  @Can('saas-invoice:manage')
  issue(@Param('tenantId', Id) tenantId: number, @Body(new ZodPipe(IssueSchema)) b: z.infer<typeof IssueSchema>): Promise<SaasAdminInvoiceActionResponse> {
    return this.billing.issue(tenantId, { kind: b.kind, period: b.period, periodStart: b.periodStart ?? null, reason: b.reason }, currentUser().id);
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
