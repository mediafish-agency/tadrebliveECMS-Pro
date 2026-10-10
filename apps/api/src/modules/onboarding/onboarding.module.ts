import { Module } from '@nestjs/common';
import { OnboardingController } from './onboarding.controller.js';

/** «ابدأ مركزك في خمس خطوات»: the new center's onboarding checklist (@ecms/shared onboarding.ts). */
@Module({ controllers: [OnboardingController] })
export class OnboardingModule {}
