/**
 * «ابدأ مركزك في خمس خطوات» (onboarding.service.ts; center hosts):
 *  - GET  API.onboarding.state         the owner only (`users.is_owner`; 403 owner_only otherwise): OnboardingState;
 *  - POST API.onboarding.dismiss       «إخفاء القائمة», the owner only: the state after it (hidden, for good);
 *  - POST API.onboarding.cardsPrinted  the cards page's «طباعة» (student:read, like the cards themselves): 204.
 * Both POSTs only record the checklist's own state (a flag in center_settings.extra), never the center's data: they stay
 * open in read_only («اشتراك المركز», §4.3) — printing cards is a read, hiding the list a preference.
 */
import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import type { OnboardingState } from '@ecms/shared';
import { AllowReadOnly, Can } from '../../auth/decorators.js';
import { apiError } from '../../core/http/errors.js';
import { currentTenant, currentUser, pconn, tdb } from '../../core/tenancy/tenant-context.js';
import { dismissOnboarding, markCardsPrinted, onboardingState } from './onboarding.service.js';

const ownerOnly = () => apiError(403, 'owner_only', { ar: 'هذه القائمة متاحة لمالك المركز فقط', en: 'Only the center owner can see this list' });

@Controller('api/onboarding')
export class OnboardingController {
  @Get()
  async state(): Promise<OnboardingState> {
    if (!currentUser().isOwner) throw ownerOnly();
    return onboardingState(tdb(), currentTenant(), pconn());
  }

  @Post('dismiss')
  @HttpCode(200)
  @AllowReadOnly()
  async dismiss(): Promise<OnboardingState> {
    const user = currentUser();
    if (!user.isOwner) throw ownerOnly();
    await dismissOnboarding(tdb(), user.id);
    return onboardingState(tdb(), currentTenant(), pconn());
  }

  @Post('cards-printed')
  @HttpCode(204)
  @AllowReadOnly()
  @Can('student', 'read')
  async cardsPrinted(): Promise<void> {
    await markCardsPrinted(tdb());
  }
}
