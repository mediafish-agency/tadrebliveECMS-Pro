/**
 * L-A3 — authoring and files (learning/{authoring,media}/**): courses, units, lessons, publish checks, the content check, uploads (presigned single / multipart), images, «ملفات التعلّم»; provides and EXPORTS STORAGE_QUOTA and LEARNING_STORE (learning/contracts.ts). Imports LimitsModule.
 * (p9-0 created this file EMPTY; the owning work package fills it and keeps the class name. docs/CONTRACTS.md
 * «Phase 9 — step 0». LearningModule imports it: never edit learning/learning.module.ts.)
 *
 * As built (L-A3): LearningCoursesController (courses, units, lessons, outline, publish, content/check),
 * LearningMediaController (uploads, images, media), LearnLocalFilesController (`/api/public/learn-files/:token`: the
 * local store's URLs while LEARN_S3_* are unset). STORAGE_QUOTA = LearningStorageQuota (learningStorageBytes through
 * LIMITS_RESOLVER when L-A1 provides it); LEARNING_STORE = the current learn store (core/storage/learn-store.ts). R44
 * (media/retention.ts: deleted files after 7 days, abandoned uploads after 2) runs on the daily center pass.
 */
import { Module, type OnModuleInit } from '@nestjs/common';
import { LimitsModule } from '../../core/limits/limits.module.js';
import { learningStoreProxy } from '../../core/storage/learn-store.js';
import type { TenantDb, TenantRecord } from '../../db/types.js';
import { registerDailyCenterHook } from '../../modules/billing/monthly-billing.job.js';
import { LEARNING_STORE, STORAGE_QUOTA } from '../contracts.js';
import { LearnLocalFilesController } from '../media/local-files.controller.js';
import { LearningMediaController } from '../media/media.controller.js';
import { LearningMediaService } from '../media/media.service.js';
import { purgeLearningFiles } from '../media/retention.js';
import { LearningStorageQuota } from '../media/storage-quota.js';
import { LearningCoursesController } from './courses.controller.js';
import { LearningCoursesService } from './courses.service.js';

/**
 * R44 (media/retention.ts) on the daily center pass — until the integration, where it is registered with L-A1's
 * registerLearningRetentionStep(LRN_FILES_RETENTION_STEP) instead (learning/retention/retention.ts, L-A1's branch).
 */
async function learningFilesDaily(db: TenantDb, t: TenantRecord): Promise<void> {
  await purgeLearningFiles(db, t);
}

@Module({
  imports: [LimitsModule],
  controllers: [LearningCoursesController, LearningMediaController, LearnLocalFilesController],
  providers: [
    LearningCoursesService, LearningMediaService, LearningStorageQuota,
    { provide: STORAGE_QUOTA, useExisting: LearningStorageQuota },
    { provide: LEARNING_STORE, useValue: learningStoreProxy },
  ],
  exports: [STORAGE_QUOTA, LEARNING_STORE, LearningCoursesService, LearningMediaService, LearningStorageQuota],
})
export class LearningAuthoringModule implements OnModuleInit {
  onModuleInit(): void {
    registerDailyCenterHook(learningFilesDaily);
  }
}
