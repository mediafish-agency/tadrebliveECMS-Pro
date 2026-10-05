import { Module } from '@nestjs/common';
import { LmsSyncJob } from './lms-sync.job.js';
import { LmsController } from './lms.controller.js';

/**
 * LMS integration (docs/LMS.md): a settled monthly installment subscribes the student to the LMS course mapped to
 * (grade, month[, subject]); an unsettled one takes it back. REST in lms.controller.ts; the worker (lms-worker.ts) runs
 * from the 30 s sweep (lms-sync.job.ts), the after-commit wake-ups (lms-wake.ts) and the daily pass (lms-daily.ts,
 * a hook of the monthly-billing job).
 */
@Module({ controllers: [LmsController], providers: [LmsSyncJob] })
export class LmsModule {}
