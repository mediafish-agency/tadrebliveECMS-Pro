import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CmsModule } from '../cms/cms.module.js';
import { PlatformModule } from '../platform/platform.module.js';
import { PublicIntakeController } from './analytics/intake.controller.js';
import { AnalyticsRelay } from './analytics/relay.js';
import { RumService } from './analytics/rum.js';
import { ServerEvents } from './analytics/server-events.js';
import { HandoffController, HandoffService } from './handoff/handoff.js';
import { CommerceJobs } from './jobs.js';
import { PublicLeadsController } from './leads/leads.controller.js';
import { LeadHooks } from './leads/leads.hooks.js';
import { LeadsService } from './leads/leads.service.js';
import { SUBSCRIPTION_PAYMENT_SINK } from './billing/contracts.js';
import { LifecycleKicks } from './lifecycle/kicks.js';
import { LifecycleService } from './lifecycle/lifecycle.service.js';
import { LifecyclePaymentSink } from './lifecycle/payment-sink.js';
import { SubscriptionReminders } from './lifecycle/reminders.js';
import { InvoiceIssuerRef, OrderIssuerRef, SubscriptionBilling } from './lifecycle/subscription-billing.js';
import { MetricsService } from './metrics/metrics.service.js';
import { OdooIntegrationController } from './odoo/odoo.controller.js';
import { OdooService } from './odoo/odoo.service.js';
import { OtpService } from './otp/otp.service.js';
import { PublicPlansController } from './plans/plans.controller.js';
import { PlanHooks } from './plans/plans.hooks.js';
import { PlansService } from './plans/plans.service.js';
import { RetentionService } from './retention/retention.service.js';
import { FindCenterController, FindCenterService } from './signup/find-center.js';
import { SignupConfigService } from './signup/signup-config.js';
import { FormTokenController, SignupController } from './signup/signup.controller.js';
import { SignupService } from './signup/signup.service.js';
import { SignupsAdminController } from './signup/signups-admin.controller.js';
import { CenterSubscriptionController, PlatformSubscriptionsController } from './subscriptions/subscriptions.controller.js';

/**
 * «اشتراك المركز» and self-serve sales (docs/SAAS-DESIGN.md §2–§5; work package A1). Areas, each in its own directory
 * under commerce/: plans, subscriptions, lifecycle (tick; billing off in Phase 1), signup (+ find-center, slug), otp,
 * handoff, leads, settings (platform_settings / platform_secrets readers), metrics, analytics (GA4 / Meta relay + RUM
 * intake), retention, odoo (client; Phase 2 adds billing/), and jobs.ts (the timers). Controllers and providers are
 * registered HERE (A1 owns this file); SubscriptionsService and TenantsService come from PlatformModule (the subscription
 * is created inside TenantsService.create()).
 * Phase 2 (B3): the lifecycle's billing side — SubscriptionBilling (RESTRICT_OK per center, renewals, voids through
 * B1's SaasInvoiceIssuer — and, cart payments, its SaasOrderIssuer —, resolved lazily by InvoiceIssuerRef /
 * OrderIssuerRef: this module never imports SaasBillingModule), the
 * reminders, the post-commit kicks, and SUBSCRIPTION_PAYMENT_SINK (LifecyclePaymentSink) exported for B1's apply.ts.
 * Contracts: @ecms/shared commerce.ts, platform-settings.ts, platform-perms.ts; routes API.saas.*, API.publicSite.*,
 * API.platform.{subscriptions,signups,integrations}. Rules: every platform write runs in runInPlatformTx()
 * (core/tenancy/tenant-context.ts) and its side effects (resolver invalidation, purge, alerts) are queued with
 * afterCommit(); public routes are @Public() and either platform-host (leads, signup, find-center, plans) or
 * @AnyHost() (collect, rum: isPublicPath; the form token); the handoff is on the center host; console routes are
 * @PlatformApi() + @Can(...).
 */
@Module({
  imports: [AuthModule, PlatformModule, CmsModule],
  controllers: [
    PublicPlansController, CenterSubscriptionController, PlatformSubscriptionsController, SignupController, FormTokenController,
    FindCenterController, SignupsAdminController, HandoffController, PublicLeadsController, PublicIntakeController, OdooIntegrationController,
  ],
  providers: [
    PlansService, PlanHooks, LeadHooks, LeadsService, OdooService, OtpService, SignupService, SignupConfigService, FindCenterService, HandoffService, AnalyticsRelay,
    ServerEvents, RumService, LifecycleService, MetricsService, RetentionService, CommerceJobs,
    InvoiceIssuerRef, OrderIssuerRef, SubscriptionBilling, SubscriptionReminders, LifecycleKicks, LifecyclePaymentSink,
    { provide: SUBSCRIPTION_PAYMENT_SINK, useExisting: LifecyclePaymentSink },
  ],
  exports: [OdooService, OtpService, SignupService, AnalyticsRelay, ServerEvents, LifecycleService, SUBSCRIPTION_PAYMENT_SINK, LifecyclePaymentSink, SubscriptionBilling],
})
export class CommerceModule {}
