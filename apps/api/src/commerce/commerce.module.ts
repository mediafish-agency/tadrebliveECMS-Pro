import { Module } from '@nestjs/common';

/**
 * «اشتراك المركز» and self-serve sales (docs/SAAS-DESIGN.md §2–§5; work package A1). Areas, each in its own directory
 * under commerce/: plans, subscriptions, lifecycle (tick; billing off in Phase 1), signup (+ otp, handoff), leads,
 * settings (platform_settings), metrics, analytics (GA4 / Meta relay + RUM intake), retention, odoo (client; Phase 2
 * adds billing/). Their controllers and providers are registered HERE (A1 owns this file).
 * Contracts: @ecms/shared commerce.ts, platform-settings.ts, platform-perms.ts; routes API.saas.*, API.publicSite.*,
 * API.platform.{subscriptions,signups,settings,secrets,integrations}. Rules: every platform write runs in
 * runInPlatformTx() (core/tenancy/tenant-context.ts) and its side effects (purge, wake-ups, notifications) are queued
 * with afterCommit(); public routes are @Public() and either platform-host (leads, signup) or @AnyHost() (collect, rum:
 * isPublicPath); ops alerts through platform/ops-alerts.ts.
 */
@Module({})
export class CommerceModule {}
