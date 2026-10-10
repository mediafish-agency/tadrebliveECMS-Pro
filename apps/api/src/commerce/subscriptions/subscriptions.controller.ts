/**
 * «اشتراك المركز» endpoints:
 *  - GET API.saas.subscription (center host): the owner's view (CenterSubscriptionView); 403 owner_only for anyone else
 *    (decision 19: billing access is `users.is_owner`, no tenant permission);
 *  - GET API.platform.subscriptions.get(tenantId) (`saas-subscription:read`) and the overrides
 *    POST API.platform.subscriptions.action(tenantId, …): `extend-trial` needs `subscription:extend_trial`, the others
 *    `subscription:override` (platform-perms.ts; §4.6 reserves them to accounting and the owner). Every override needs
 *    a reason and is audited (platform_audit + subscription_events).
 */
import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post } from '@nestjs/common';
import {
  SAAS_PERIODS, SAAS_PLAN_CODE_RE, SUBSCRIPTION_STATES, type CenterSubscriptionView, type SaasSubscriptionDetail, type SubscriptionOverride,
} from '@ecms/shared';
import { z } from 'zod';
import { BillingAccess, Can, PlatformApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentTenant, currentUser } from '../../core/tenancy/tenant-context.js';
import { saasError } from '../common/messages.js';
import { SubscriptionsService } from './subscriptions.service.js';

export const SubscriptionOverrideSchema = z.object({
  reason: z.string().trim().min(2, { error: 'required' }).max(500),
  days: z.number().int().min(1).max(90).optional(),
  exemptUntil: z.iso.date().nullable().optional(),
  founding: z.boolean().optional(),
  planCode: z.string().trim().regex(SAAS_PLAN_CODE_RE, { error: 'plan_code' }).optional(),
  period: z.enum(SAAS_PERIODS).optional(),
  when: z.enum(['now', 'renewal']).optional(),
  state: z.enum(SUBSCRIPTION_STATES).optional(),
});
type OverrideBody = z.infer<typeof SubscriptionOverrideSchema>;
const body = new ZodPipe(SubscriptionOverrideSchema);
const TenantId = new ParseIntPipe({ errorHttpStatusCode: 404 });

/** The center's own subscription (center host, the owner only). */
@Controller('api/subscription')
export class CenterSubscriptionController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  /** the paywall's own page: open in every access mode (Phase 2 tag, p2-0) */
  @BillingAccess()
  @Get()
  view(): Promise<CenterSubscriptionView> {
    if (!currentUser().isOwner) throw saasError('owner_only');
    return this.subscriptions.centerView(currentTenant().id, { markPayOffered: true });
  }
}

@PlatformApi()
@Controller('api/platform/subscriptions')
export class PlatformSubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService) {}

  @Get(':tenantId')
  @Can('saas-subscription', 'read')
  detail(@Param('tenantId', TenantId) tenantId: number): Promise<SaasSubscriptionDetail> {
    return this.subscriptions.detail(tenantId);
  }

  @Post(':tenantId/extend-trial')
  @HttpCode(200)
  @Can('subscription:extend_trial')
  extendTrial(@Param('tenantId', TenantId) tenantId: number, @Body(body) b: OverrideBody): Promise<SaasSubscriptionDetail> {
    return this.run(tenantId, 'extend-trial', b);
  }

  @Post(':tenantId/exempt')
  @HttpCode(200)
  @Can('subscription:override')
  exempt(@Param('tenantId', TenantId) tenantId: number, @Body(body) b: OverrideBody): Promise<SaasSubscriptionDetail> {
    return this.run(tenantId, 'exempt', b);
  }

  @Post(':tenantId/set-founding')
  @HttpCode(200)
  @Can('subscription:override')
  setFounding(@Param('tenantId', TenantId) tenantId: number, @Body(body) b: OverrideBody): Promise<SaasSubscriptionDetail> {
    return this.run(tenantId, 'set-founding', b);
  }

  @Post(':tenantId/set-plan')
  @HttpCode(200)
  @Can('subscription:override')
  setPlan(@Param('tenantId', TenantId) tenantId: number, @Body(body) b: OverrideBody): Promise<SaasSubscriptionDetail> {
    return this.run(tenantId, 'set-plan', b);
  }

  @Post(':tenantId/force-state')
  @HttpCode(200)
  @Can('subscription:override')
  forceState(@Param('tenantId', TenantId) tenantId: number, @Body(body) b: OverrideBody): Promise<SaasSubscriptionDetail> {
    return this.run(tenantId, 'force-state', b);
  }

  @Post(':tenantId/note')
  @HttpCode(200)
  @Can('subscription:override')
  note(@Param('tenantId', TenantId) tenantId: number, @Body(body) b: OverrideBody): Promise<SaasSubscriptionDetail> {
    return this.run(tenantId, 'note', b);
  }

  private run(tenantId: number, action: SubscriptionOverride, b: OverrideBody): Promise<SaasSubscriptionDetail> {
    return this.subscriptions.override(tenantId, action, b, currentUser().id);
  }
}
