import { Module } from '@nestjs/common';
import { OdooEventsController } from './odoo-events.controller.js';

/**
 * «فواتير الاشتراكات» — Phase 2 billing (docs/SAAS-DESIGN.md §3.5–3.6; docs/ODOO-ECMS-API.md v1.1; @ecms/shared
 * saas-billing.ts). p2-0 registers the module in AppModule with the doorbell skeleton; **B1 owns this file** and
 * registers here everything of commerce/billing/**: the worker (outbox `billing_ops`), checkout, the center billing
 * controller (API.saas.subscriptionBilling.*, every route @BillingAccess()), the console controller
 * (API.platform.billing.*, @PlatformApi() + @Can('saas-invoice', 'read') / @Can('saas-invoice:manage')), poll,
 * reconcile, env-switch, apply, and the SAAS_INVOICE_ISSUER provider (contracts.ts). B1 imports what it needs
 * (CommerceModule for OdooService / the settings readers, PlatformModule) — never edits commerce.module.ts or app.module.ts.
 */
@Module({
  controllers: [OdooEventsController],
})
export class SaasBillingModule {}
