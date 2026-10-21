/**
 * L-A4 — the learner API (learning/learner/**): LEARN_PATHS me / notice / courses / course / lesson / pdf / progress / summary, the coalesced progress buffer + its flush (and drain.ts at shutdown). Imports LearningSettingsModule (COURSE_ACCESS) and LearningAuthoringModule (LEARNING_STORE).
 * (p9-0 created this file EMPTY; the owning work package fills it and keeps the class name. docs/CONTRACTS.md
 * «Phase 9 — step 0». LearningModule imports it: never edit learning/learning.module.ts.)
 * LEARNING_STORE is optional here (L-A3 exports it from LearningAuthoringModule): without it a PDF link is 409
 * learn_media_not_ready.
 */
import { Module } from '@nestjs/common';
import { LearningAuthoringModule } from '../authoring/learning-authoring.module.js';
import { LearningSettingsModule } from '../settings/learning-settings.module.js';
import { LearningProgressDrain } from './drain.js';
import { LearningLearnerController } from './learner.controller.js';

@Module({
  imports: [LearningSettingsModule, LearningAuthoringModule],
  controllers: [LearningLearnerController],
  providers: [LearningProgressDrain],
})
export class LearningLearnerModule {}
