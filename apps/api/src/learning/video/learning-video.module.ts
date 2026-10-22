/**
 * L-V1 (P2) — protected video (learning/video/**; docs/PHASE9-LMS-PLAN.md §4.5–§4.7, §5, §6; docs/CONTRACTS.md «Phase 9b»):
 *   - the transcoding queue and the worker's protocol v1 (worker.controller.ts / worker.service.ts, @WorkerApi on the
 *     console host), the queue's upkeep (video-jobs.ts: the lease and repair sweeps, R44's video step);
 *   - the content keys (content-keys.ts: sealed with the KEK, opened in an LRU), the playlist tickets (tickets.ts), the
 *     per-session playlists (playlists.ts);
 *   - the console's «معالجة الفيديو» / «استهلاك التعلّم» (platform/learning/**, LearningConsoleModule, imported here:
 *     learning/learning.module.ts is the lead's).
 * (p9-0 created this file EMPTY; L-V1 fills it and keeps the class name. LearningModule imports it.)
 */
import { Module, type OnModuleInit } from '@nestjs/common';
import { LearningAuthoringModule } from '../authoring/learning-authoring.module.js';
import { VideoStaffController } from './video-staff.controller.js';
import { WorkerController } from './worker.controller.js';
import { WorkerService } from './worker.service.js';
import { VideoJobs } from './video-jobs.js';
import { OpenedKeys } from './content-keys.js';

@Module({
  imports: [LearningAuthoringModule],
  controllers: [WorkerController, VideoStaffController],
  providers: [WorkerService, VideoJobs, { provide: OpenedKeys, useValue: new OpenedKeys() }],
  exports: [WorkerService, VideoJobs, OpenedKeys],
})
export class LearningVideoModule implements OnModuleInit {
  constructor(private readonly worker: WorkerService, private readonly keys: OpenedKeys) {}

  onModuleInit(): void {
    this.worker.keys = this.keys;
  }
}
