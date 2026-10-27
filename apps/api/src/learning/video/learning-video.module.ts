/**
 * L-V1 (P2) — protected video (learning/video/**; docs/PHASE9-LMS-PLAN.md §4.5–§4.7, §5, §6; docs/CONTRACTS.md «Phase 9b»):
 *   - the transcoding queue and the worker's protocol v1 (worker.controller.ts / worker.service.ts, @WorkerApi on the
 *     console host), the queue's upkeep (video-jobs.ts: the lease and repair sweeps, R44's video step);
 *   - the content keys (content-keys.ts: sealed with the KEK, opened in an LRU), the playlist tickets (tickets.ts), the
 *     per-session playlists (playlists.ts), the sessions in memory and their mirror (play-sessions.ts), devices, the
 *     protection events and their daily digest (security-events.ts), the play service (start, playlists, keys, beats,
 *     the staff preview) and PORTAL_PLAY_VERIFIER (play-verifier.ts: PortalAuthGuard finds it lazily);
 *   - the staff routes (video-staff.controller.ts) and the learner's (play.controller.ts);
 *   - the console's «معالجة الفيديو» / «استهلاك التعلّم» (platform/learning/**, LearningConsoleModule, imported here:
 *     learning/learning.module.ts is the lead's).
 * (p9-0 created this file EMPTY; L-V1 fills it and keeps the class name. LearningModule imports it.)
 */
import { Module, type OnModuleInit } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module.js';
import { registerDailyCenterHook } from '../../modules/billing/monthly-billing.job.js';
import { PORTAL_PLAY_VERIFIER } from '../../portal/contracts.js';
import { LearningAuthoringModule } from '../authoring/learning-authoring.module.js';
import { LearningSettingsModule } from '../settings/learning-settings.module.js';
import { OpenedKeys } from './content-keys.js';
import { onTenantWiped } from '../../core/tenancy/tenant-wiped.js';
import { LearnPlayController } from './play.controller.js';
import { PlaySessions } from './play-sessions.js';
import { PlayService } from './play.service.js';
import { PlayVerifier } from './play-verifier.js';
import { securityDigest } from './security-events.js';
import { storageSnapshot, VideoJobs } from './video-jobs.js';
import { VideoStaffController } from './video-staff.controller.js';
import { WorkerController } from './worker.controller.js';
import { WorkerService } from './worker.service.js';
import { LearningConsoleController } from '../../platform/learning/learning-console.controller.js';
import { LearningConsoleService } from '../../platform/learning/learning-console.service.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';

/** The daily center pass (best effort): the digest of «تنبيهات الحماية» and the storage snapshot of the usage table. */
const lrnVideoDaily = async (db: unknown, t: TenantRecord): Promise<void> => {
  await securityDigest(db as TenantConn).catch(() => undefined);
  await storageSnapshot(db as TenantConn, t.id).catch(() => undefined);
};

@Module({
  imports: [AuthModule, LearningAuthoringModule, LearningSettingsModule],
  controllers: [WorkerController, VideoStaffController, LearnPlayController, LearningConsoleController],
  providers: [
    WorkerService, VideoJobs, PlaySessions, PlayService, PlayVerifier, LearningConsoleService,
    { provide: OpenedKeys, useValue: new OpenedKeys() },
    { provide: PORTAL_PLAY_VERIFIER, useExisting: PlayVerifier },
  ],
  exports: [WorkerService, VideoJobs, OpenedKeys, PlaySessions, PlayService, PORTAL_PLAY_VERIFIER],
})
export class LearningVideoModule implements OnModuleInit {
  constructor(private readonly worker: WorkerService, private readonly play: PlayService, private readonly keys: OpenedKeys) {}

  onModuleInit(): void {
    this.worker.keys = this.keys;
    this.play.keys = this.keys;
    registerDailyCenterHook(lrnVideoDaily);
    // a wiped center's opened content keys go with its database (center-wipe.ts)
    onTenantWiped('video-opened-keys', (t) => this.keys.forgetDb(t.dbName));
  }
}
