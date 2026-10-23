/**
 * The learning gate (p9-0, the lead's; global, registered in AuthModule right after WaGateGuard). It acts only on routes
 * carrying LEARNING_GATE (auth/decorators.ts) and leaves every other route exactly as before:
 *   staff   (@LearningStaff, /api/learning/*)  the platform made learning AVAILABLE to the center (platform setting
 *           `learning`), else 404 `learn_disabled`. The staff token (JwtAuthGuard, before it), the access mode
 *           (SubscriptionAccessGuard: staff writes are untagged → 402 in read_only) and @Can (PermissionsGuard, after it)
 *           apply as on every staff route; handlers add canTeach / canManageLearning / canGradeQuiz and teacherScope().
 *   learner (@LearningLearner, with @PortalApi(): /api/portal/learn/* and /api/portal/student/:id/learn/*)  learning
 *           OPEN (available + lrn_settings.enabled + the portal open), else 404 `learn_disabled`; then — unless
 *           @LearningLearner({notice: false}) — the identity accepted the current LEARNING_PRIVACY_NOTICE, else 403
 *           `learn_notice_required`. PortalAuthGuard ran first (the portal session, the portal's own notice), so
 *           ctx().portal is set; the study / follow scope (learnerIds / studentIds) is each handler's check.
 * Both set ctx().learning (the state read here) for the handlers.
 * Phase 10 (B2): «available» is THE availability rule (learning-state.ts availabilityOf, via learningState): with the
 * platform setting's `byPlan` on, a center whose plan (or grace, or pending paid plan from its day) does not include
 * «التعلّم» answers 404 learn_disabled here like an unlisted one — its data kept; with `byPlan` off nothing changes.
 * Fail-closed as before: entitlements that cannot be read are none (a listed center keeps «التعلّم»).
 */
import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { LEARNING_PRIVACY_NOTICE } from '@ecms/shared';
import { LEARNING_GATE, LEARNING_NOTICE, type LearningGate } from '../auth/decorators.js';
import { ctx } from '../core/tenancy/tenant-context.js';
import { learnError } from './learning-http.js';
import { learningState } from './learning-state.js';

@Injectable()
export class LearningGateGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const targets = [context.getHandler(), context.getClass()];
    const gate = this.reflector.getAllAndOverride<LearningGate | undefined>(LEARNING_GATE, targets);
    if (!gate) return true;
    const c = ctx();
    const db = c.tx ?? c.db;
    if (c.kind !== 'tenant' || !c.tenant || !db) throw learnError('learn_disabled');
    // one platform read first (an unlisted center costs nothing more); fail-closed: any read error is "not available"
    const state = await learningState(db, c.tenant);
    if (gate === 'staff') {
      if (!state.available) throw learnError('learn_disabled');
      c.learning = state;
      return true;
    }
    if (!state.open) throw learnError('learn_disabled');
    const noticeExempt = this.reflector.getAllAndOverride<boolean | undefined>(LEARNING_NOTICE, targets) === false;
    if (!noticeExempt && c.portal?.learningNoticeVersion !== LEARNING_PRIVACY_NOTICE.version) throw learnError('learn_notice_required');
    c.learning = state;
    return true;
  }
}
