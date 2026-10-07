import { Module, type OnModuleInit } from '@nestjs/common';
import { ExamsController } from './exams.controller.js';
import { registerExamHooks } from './exams.hooks.js';

/** Exams «الاختبارات» (marks.ts): create in equivalent groups, the exam sheet, results, publishing, the engine hooks. */
@Module({ controllers: [ExamsController] })
export class ExamsModule implements OnModuleInit {
  onModuleInit(): void {
    registerExamHooks();
  }
}
