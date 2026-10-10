/**
 * «فواتير الاشتراكات» in the console — API.platform.billing.* (docs/SAAS-DESIGN.md §5.6; @ecms/shared saas-billing.ts).
 * Platform host only (@PlatformApi()); reads need `saas-invoice:read` (accounting, owner; support reads too), every
 * action and `issue` `saas-invoice:manage` (accounting's `saas-invoice:*`, the owner's `*`), the readiness checklist
 * `integrations:test`. `id` is the ENGINE id (billing_invoices.id), never the uuid ref; no answer ever carries a pay or
 * PDF link.
 */
import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  SAAS_ADMIN_INVOICE_ACTIONS, SAAS_PERIODS,
  type SaasAdminInvoiceAction, type SaasAdminInvoiceActionResponse, type SaasAgingReport, type SaasBillingReadiness, type SaasInvoiceAdminDetail,
  type SaasReconciliationReport, type SaasRevenueReport,
} from '@ecms/shared';
import { z } from 'zod';
import { Can, PlatformApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentUser } from '../../core/tenancy/tenant-context.js';
import { ConsoleBillingService } from './console-billing.service.js';
import { billingError } from './errors.js';
import { BillingReadinessService } from './readiness.js';
import { BillingReportsService } from './reports.js';

const Id = new ParseIntPipe({ errorHttpStatusCode: 404 });
const ActionSchema = z.object({
  reason: z.string().trim().max(500).default(''),
  amount: z.number().positive().max(1_000_000_000).nullish(),
});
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

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('invoices/:id/:action')
  @HttpCode(200)
  @Can('saas-invoice:manage')
  action(@Param('id', Id) id: number, @Param('action') action: string, @Body(new ZodPipe(ActionSchema)) b: z.infer<typeof ActionSchema>): Promise<SaasAdminInvoiceActionResponse> {
    if (!(SAAS_ADMIN_INVOICE_ACTIONS as readonly string[]).includes(action)) throw billingError('invoice_not_found');
    return this.billing.action(id, action as SaasAdminInvoiceAction, { reason: b.reason, amount: b.amount ?? null }, currentUser().id);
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
