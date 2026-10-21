/**
 * L-A1 — settings, access and retention (learning/{settings,access,retention}/**): GET/PUT LEARNING_PATHS.settings + accept-notice + usage, the access rules / learners / analytics / grants / student-tab controllers, provides and EXPORTS COURSE_ACCESS (learning/contracts.ts), registers the learning retention (R40–R45) on registerDailyCenterHook. Imports LimitsModule.
 * (p9-0 created this file EMPTY; the owning work package fills it and keeps the class name. docs/CONTRACTS.md
 * «Phase 9 — step 0». LearningModule imports it: never edit learning/learning.module.ts.)
 */
import { Module, type OnModuleInit } from '@nestjs/common';
import { LimitsModule } from '../../core/limits/limits.module.js';
import { registerDailyCenterHook, type DailyCenterHook } from '../../modules/billing/monthly-billing.job.js';
import { LearningAccessController } from '../access/access.controller.js';
import { CourseAccessService } from '../access/course-access.service.js';
import { COURSE_ACCESS } from '../contracts.js';
import { purgeLearningData } from '../retention/retention.js';
import { LearningSettingsController } from './settings.controller.js';

/** The daily center pass (monthly-billing.job.ts): «التعلّم»'s retention (retention.ts). */
const learningRetention: DailyCenterHook = async (db, t) => {
  await purgeLearningData(db, t);
};

@Module({
  imports: [LimitsModule],
  controllers: [LearningSettingsController, LearningAccessController],
  providers: [{ provide: COURSE_ACCESS, useClass: CourseAccessService }],
  exports: [COURSE_ACCESS, LimitsModule],
})
export class LearningSettingsModule implements OnModuleInit {
  onModuleInit(): void {
    registerDailyCenterHook(learningRetention);
  }
}
