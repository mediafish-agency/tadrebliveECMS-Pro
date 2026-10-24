/**
 * «اشتراك المركز» endpoints:
 *  - GET API.saas.subscription (center host): the owner's view (CenterSubscriptionView + B3's billing state:
 *    currentPeriodStart, nextPeriod, cancellable); 403 owner_only for anyone else (decision 19: billing access is
 *    `users.is_owner`, no tenant permission). With billing ON, a view while a checkout is possible offers a way to pay
 *    (a trial's pay_offered_at, RESTRICT_OK);
 *  - POST API.saas.subscriptionBilling.cancel (center host, the owner; @BillingAccess): `{cancel: true}` cancels at the
 *    end of the paid period (the open renewal is voided), `{cancel: false}` keeps the subscription (the renewal is issued
 *    again); answers the view. 409 subscription_override_invalid when there is no running paid period (or it already
 *    ended);
 *  - PUT API.saas.subscriptionBilling.renewal (Phase 10; the owner, @BillingAccess): the next renewal's plan, period and
 *    packs (SaasRenewalChoiceRequest); answers the view. 409 renewal_choice_blocked {why} / the plan errors;
 *  - GET API.platform.subscriptions.get(tenantId) (`saas-subscription:read`) and the overrides
 *    POST API.platform.subscriptions.action(tenantId, …): `extend-trial` needs `subscription:extend_trial`, the others
 *    `subscription:override` (platform-perms.ts; §4.6 reserves them to accounting and the owner). Every override needs
 *    a reason and is audited (platform_audit + subscription_events). Review 2: support (no TOTP role) extends a running
 *    trial only, up to SUPPORT_TRIAL_MAX_DAYS in all (`trial_cap` otherwise).
 */
import { Body, Controller, Get, HttpCode, Param, ParseIntPipe, Post, Put } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  SAAS_ADDON_CODE_RE, SAAS_PERIODS, SAAS_PLAN_CODE_RE, SUBSCRIPTION_STATES, TOTP_REQUIRED_ROLES,
  type CenterSubscriptionView, type SaasCancelSubscriptionRequest, type SaasRenewalChoiceRequest, type SaasSubscriptionDetail, type SubscriptionOverride,
} from '@ecms/shared';
import { z } from 'zod';
import { BillingAccess, Can, PlatformApi } from '../../auth/decorators.js';
import { ZodPipe } from '../../core/http/zod.pipe.js';
import { currentTenant, currentUser } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import { saasError } from '../common/messages.js';
import { LifecycleKicks } from '../lifecycle/kicks.js';
import { SubscriptionBilling } from '../lifecycle/subscription-billing.js';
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
  // Phase 10 (`learning-grace`): the last day «التعلّم» stays (null ends the grace)
  learningGraceUntil: z.iso.date().nullable().optional(),
});
type OverrideBody = z.infer<typeof SubscriptionOverrideSchema>;
const body = new ZodPipe(SubscriptionOverrideSchema);

/** POST API.saas.subscriptionBilling.cancel (SaasCancelSubscriptionRequest). */
export const CancelSubscriptionSchema = z.object({
  cancel: z.boolean(),
  reason: z.string().trim().max(500).nullable().optional(),
}) satisfies z.ZodType<SaasCancelSubscriptionRequest>;
const cancelBody = new ZodPipe(CancelSubscriptionSchema);

/** PUT API.saas.subscriptionBilling.renewal (SaasRenewalChoiceRequest; Phase 10). */
export const RenewalChoiceSchema = z.object({
  planCode: z.string().regex(SAAS_PLAN_CODE_RE).optional(),
  period: z.enum(SAAS_PERIODS).optional(),
  addons: z.record(z.string().regex(SAAS_ADDON_CODE_RE), z.number().int().min(0).max(100)).refine((o) => Object.keys(o).length <= 10, { error: 'too_many' }).optional(),
}).strict() satisfies z.ZodType<SaasRenewalChoiceRequest>;
const renewalBody = new ZodPipe(RenewalChoiceSchema);
const TenantId = new ParseIntPipe({ errorHttpStatusCode: 404 });

/** The center's own subscription (center host, the owner only). */
@Controller('api/subscription')
export class CenterSubscriptionController {
  constructor(
    private readonly subscriptions: SubscriptionsService,
    private readonly billing: SubscriptionBilling,
    private readonly kicks: LifecycleKicks,
  ) {}

  /** the paywall's own page: open in every access mode (Phase 2 tag, p2-0) */
  @BillingAccess()
  @Get()
  view(): Promise<CenterSubscriptionView> {
    if (!currentUser().isOwner) throw saasError('owner_only');
    return this.ownerView();
  }

  /** «إلغاء الاشتراك» at the period end / «الإبقاء على الاشتراك»: the owner, in every access mode */
  @BillingAccess()
  @Post('cancel')
  @HttpCode(200)
  async cancel(@Body(cancelBody) b: SaasCancelSubscriptionRequest): Promise<CenterSubscriptionView> {
    const user = currentUser();
    if (!user.isOwner) throw saasError('owner_only');
    const tenantId = currentTenant().id;
    await this.subscriptions.setCancelAtPeriodEnd(tenantId, user.id, b, this.billing.cancelHooks());
    if (!b.cancel) {
      const s = await this.subscriptions.byTenant(tenantId);
      if (s) this.kicks.renew(s.id);
    }
    return this.ownerView();
  }

  /** Phase 10: the next renewal's plan, period and packs (a downgrade, removing packs, monthly ↔ yearly) */
  @BillingAccess()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Put('renewal')
  async renewal(@Body(renewalBody) b: SaasRenewalChoiceRequest): Promise<CenterSubscriptionView> {
    const user = currentUser();
    if (!user.isOwner) throw saasError('owner_only');
    await this.subscriptions.renewalChoice(currentTenant().id, user.id, b, await this.billing.renewalHooks());
    return this.ownerView();
  }

  private ownerView(): Promise<CenterSubscriptionView> {
    return this.subscriptions.centerView(currentTenant().id, {
      offerCheckout: (s) => this.billing.checkoutPossible(platformDb(), s),
      change: (s) => this.billing.changeState(platformDb(), s),
    });
  }
}

@PlatformApi()
@Controller('api/platform/subscriptions')
export class PlatformSubscriptionsController {
  constructor(private readonly subscriptions: SubscriptionsService, private readonly billing: SubscriptionBilling) {}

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

  /** Phase 10: «يستمر التعلّم حتى …» — set / clear subscriptions.learning_grace_until (a reason required; audited) */
  @Post(':tenantId/learning-grace')
  @HttpCode(200)
  @Can('subscription:override')
  learningGrace(@Param('tenantId', TenantId) tenantId: number, @Body(body) b: OverrideBody): Promise<SaasSubscriptionDetail> {
    return this.run(tenantId, 'learning-grace', b);
  }

  private run(tenantId: number, action: SubscriptionOverride, b: OverrideBody): Promise<SaasSubscriptionDetail> {
    const hooks = this.billing.overrideHooks((why) => saasError('subscription_override_invalid', { action, why }));
    const user = currentUser();
    // review 2: a member without a TOTP role (support) extends trials within SUPPORT_TRIAL_MAX_DAYS only
    const trialCap = !user.roles.some((r) => (TOTP_REQUIRED_ROLES as readonly string[]).includes(r));
    return this.subscriptions.override(tenantId, action, b, user.id, hooks, { trialCap });
  }
}
