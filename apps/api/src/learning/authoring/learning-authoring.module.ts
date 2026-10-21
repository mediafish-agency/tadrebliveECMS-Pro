/**
 * L-A3 — authoring and files (learning/{authoring,media}/**): courses, units, lessons, publish checks, the content check, uploads (presigned single / multipart), images, «ملفات التعلّم»; provides and EXPORTS STORAGE_QUOTA and LEARNING_STORE (learning/contracts.ts). Imports LimitsModule.
 * (p9-0 created this file EMPTY; the owning work package fills it and keeps the class name. docs/CONTRACTS.md
 * «Phase 9 — step 0». LearningModule imports it: never edit learning/learning.module.ts.)
 *
 * As built (L-A3): LearningCoursesController (courses, units, lessons, outline, publish, content/check),
 * LearningMediaController (uploads, images, media), LearnLocalFilesController (`/api/public/learn-files/:token`: the
 * local store's URLs while LEARN_S3_* are unset). STORAGE_QUOTA = LearningStorageQuota (learningStorageBytes through
 * LIMITS_RESOLVER when L-A1 provides it); LEARNING_STORE = the current learn store (core/storage/learn-store.ts). The
 * daily center pass removes uploads left unfinished for 24 h.
 */
import { Module, type OnModuleInit } from '@nestjs/common';
import { LimitsModule } from '../../core/limits/limits.module.js';
import { learningStoreProxy } from '../../core/storage/learn-store.js';
import { runWithContext, type ReqCtx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import type { TenantDb, TenantRecord } from '../../db/types.js';
import { registerDailyCenterHook } from '../../modules/billing/monthly-billing.job.js';
import { LEARNING_STORE, STORAGE_QUOTA } from '../contracts.js';
import { LearnLocalFilesController } from '../media/local-files.controller.js';
import { LearningMediaController } from '../media/media.controller.js';
import { LearningMediaService } from '../media/media.service.js';
import { LearningStorageQuota } from '../media/storage-quota.js';
import { LearningCoursesController } from './courses.controller.js';
import { LearningCoursesService } from './courses.service.js';

let dailyMedia: LearningMediaService | null = null;
/** The daily center pass (registered once per process): abandoned uploads go. */
async function expireUploadsDaily(db: TenantDb, t: TenantRecord): Promise<void> {
  const media = dailyMedia;
  if (!media) return;
  const c: ReqCtx = { kind: 'tenant', tenant: t, db, platformDb: platformDb(), lang: 'ar', host: '' };
  await runWithContext(c, () => media.expireUploads(db));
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
  constructor(private readonly media: LearningMediaService) {}

  onModuleInit(): void {
    dailyMedia = this.media;
    registerDailyCenterHook(expireUploadsDaily);
  }
}
