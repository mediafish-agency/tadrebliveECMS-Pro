import { Module } from '@nestjs/common';
import { CommerceModule } from '../commerce.module.js';
import { PlatformModule } from '../../platform/platform.module.js';
import { BillingJobs } from './billing-jobs.js';
import { BillingWorker } from './billing-worker.js';
import { CenterBillingController } from './center-billing.controller.js';
import { CenterBillingService } from './center-billing.service.js';
import { ConsoleBillingController } from './console-billing.controller.js';
import { ConsoleBillingService } from './console-billing.service.js';
import { ConsoleOrdersService } from './console-orders.service.js';
import { ModeSwitch } from './mode-switch.js';
import { SAAS_INVOICE_ISSUER, SAAS_ORDER_ISSUER } from './contracts.js';
import { DoorbellService } from './doorbell.js';
import { EnvSwitch } from './env-switch.js';
import { SaasInvoiceIssuerService } from './issuer.js';
import { OdooEventsController } from './odoo-events.controller.js';
import { BillingPoller } from './poll.js';
import { BillingReadinessService } from './readiness.js';
import { BillingReconciler } from './reconcile.js';
import { SaasOrderIssuerService } from './orders/order-issuer.js';
import { OrderReconciler } from './orders/order-reconcile.js';
import { CenterOrdersController } from './orders/center-orders.controller.js';
import { OrderPaymentService } from './orders/order-payment.service.js';
import { BillingReportsService } from './reports.js';
import { SinkResolver } from './sink.js';

/**
 * «فواتير الاشتراكات» — Phase 2 billing (docs/SAAS-DESIGN.md §3.5–3.6; docs/ODOO-ECMS-API.md v1.1; @ecms/shared
 * saas-billing.ts; B1). Registered in AppModule by p2-0. Everything of commerce/billing/** is registered here:
 *  - controllers: the doorbell (odoo-events, any host), the center owner's billing (API.saas.subscriptionBilling.*
 *    except cancel, @BillingAccess), the console (API.platform.billing.*, @PlatformApi + @Can);
 *  - the outbox worker (billing-worker.ts) and its timers (billing-jobs.ts: tick, pay pulls, list_events poll,
 *    the nightly reconciliation, retention; the ODOO_ENV switch at boot);
 *  - SAAS_INVOICE_ISSUER (issuer.ts) for B3's lifecycle and the console — B3 resolves it lazily with
 *    ModuleRef.get(SAAS_INVOICE_ISSUER, { strict: false }); B3's SubscriptionPaymentSink is resolved the same way
 *    (sink.ts), so neither module imports the other's.
 * Imports CommerceModule (OdooService) and PlatformModule (SubscriptionsService); never edited by them.
 */
@Module({
  imports: [CommerceModule, PlatformModule],
  controllers: [OdooEventsController, CenterBillingController, ConsoleBillingController, CenterOrdersController],
  providers: [
    SinkResolver, BillingWorker, SaasInvoiceIssuerService, { provide: SAAS_INVOICE_ISSUER, useExisting: SaasInvoiceIssuerService },
    DoorbellService, CenterBillingService, ConsoleBillingService, BillingReportsService, BillingReadinessService, BillingPoller, BillingReconciler,
    EnvSwitch, BillingJobs,
    // cart payments (B1): the order issuer (B3's lifecycle, B4's console and B2's endpoints reach it by SAAS_ORDER_ISSUER)
    SaasOrderIssuerService, { provide: SAAS_ORDER_ISSUER, useExisting: SaasOrderIssuerService }, OrderReconciler,
    // cart payments (B2): the center owner's synchronous payment endpoints (API.saas.subscriptionOrders.*)
    OrderPaymentService,
    // cart payments (B4): the console's orders and the billing.mode switch (registered with the settings PUT at init)
    ConsoleOrdersService, ModeSwitch,
  ],
  exports: [SAAS_INVOICE_ISSUER, SaasInvoiceIssuerService, SAAS_ORDER_ISSUER, SaasOrderIssuerService, BillingWorker],
})
export class SaasBillingModule {}
