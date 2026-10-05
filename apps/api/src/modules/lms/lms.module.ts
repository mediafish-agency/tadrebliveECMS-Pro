import { Module } from '@nestjs/common';
import { LmsController } from './lms.controller.js';

/**
 * LMS integration (docs/LMS.md): a settled monthly installment subscribes the student to the LMS course mapped to
 * (grade, month[, subject]); an unsettled one takes it back. REST in lms.controller.ts.
 */
@Module({ controllers: [LmsController] })
export class LmsModule {}
