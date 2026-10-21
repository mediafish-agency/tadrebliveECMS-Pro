/**
 * «التعلّم», the native LMS (Phase 9; docs/PHASE9-LMS-PLAN.md; docs/CONTRACTS.md «Phase 9 — step 0»). p9-0's frame:
 * one module per work package, each created empty at step 0 and filled by its owner (never edit this file):
 *   LimitsModule (A1, core/limits) · LearningSettingsModule (A1) · LearningCredentialsModule (A2) ·
 *   LearningAuthoringModule (A3) · LearningLearnerModule (A4) · LearningQuizModule (Q1) · LearningPlatformModule (C1) ·
 *   LearningVideoModule (V1, P2 — empty in P1).
 * The gates (auth/decorators.ts LearningStaff / LearningLearner / PortalPlay / WorkerApi) are enforced by the global
 * LearningGateGuard, PortalAuthGuard and WorkerAuthGuard (AuthModule). Everything ships OFF: the platform setting
 * `learning` lists no center, so every learning route answers 404 learn_disabled and the boot carries no `learning`.
 */
import { Module } from '@nestjs/common';
import { LimitsModule } from '../core/limits/limits.module.js';
import { LearningPlatformModule } from '../platform/limits/learning-platform.module.js';
import { LearningAuthoringModule } from './authoring/learning-authoring.module.js';
import { LearningCredentialsModule } from './credentials/learning-credentials.module.js';
import { LearningLearnerModule } from './learner/learning-learner.module.js';
import { LearningQuizModule } from './quiz/learning-quiz.module.js';
import { LearningSettingsModule } from './settings/learning-settings.module.js';
import { LearningVideoModule } from './video/learning-video.module.js';

@Module({
  imports: [
    LimitsModule, LearningSettingsModule, LearningCredentialsModule, LearningAuthoringModule, LearningLearnerModule, LearningQuizModule,
    LearningPlatformModule, LearningVideoModule,
  ],
})
export class LearningModule {}
