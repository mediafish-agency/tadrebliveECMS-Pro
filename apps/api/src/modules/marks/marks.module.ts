import { Module } from '@nestjs/common';
import { MarksController } from './marks.controller.js';
import { PublicResultsController } from './public-results.controller.js';

/**
 * Marks «الدرجات» (@ecms/shared marks.ts): the students' results (public page /s/:token and the student page's tab)
 * and their private links. Session marks are saved by the attendance sheet (modules/attendance); the WhatsApp log is
 * modules/reminders.
 */
@Module({ controllers: [MarksController, PublicResultsController] })
export class MarksModule {}
