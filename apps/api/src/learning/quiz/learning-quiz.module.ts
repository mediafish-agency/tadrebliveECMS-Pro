/**
 * L-Q1 — the quiz engine (learning/quiz/**): banks, questions + versions, quizzes, publications, the learner's attempts (LEARN_PATHS quiz / attempts / answers / next / submit / review), the in-process sweeper, scoring, the «الاختبارات» link (a create-helper hunk in modules/marks/exams.service.ts), the Excel import writer, the print DTO. Imports LearningSettingsModule (COURSE_ACCESS).
 * (p9-0 created this file EMPTY; the owning work package fills it and keeps the class name. docs/CONTRACTS.md
 * «Phase 9 — step 0». LearningModule imports it: never edit learning/learning.module.ts.)
 *
 * As built (L-Q1): LearningBankController (banks, questions, the Excel import and template), LearningQuizzesController
 * (quizzes, publish / close, the exams link, print, the staff's attempts), LearnerQuizController (the portal's quiz
 * routes), LearningAttemptSweeper (every minute + the daily center pass). COURSE_ACCESS is L-A1's (LearningSettingsModule,
 * imported here; always injected since the integration); attempts.service.ts keeps its SQL fallback (the same rule) for a
 * graph without it. Phase 9b (Q2 + L-T): LearningRegradeService, LearningAnalysisService, LearningGradingService,
 * LearningQuizExportsService, LearningQuestionBulkService.
 */
import { Module } from '@nestjs/common';
import { LearningSettingsModule } from '../settings/learning-settings.module.js';
import { LearningAnalysisService } from './analysis.service.js';
import { LearningAttemptsService } from './attempts.service.js';
import { LearningBankController } from './bank.controller.js';
import { LearningQuestionBulkService } from './bulk.js';
import { LearningQuizExportsService } from './exports.js';
import { LearningGradingService } from './grading.js';
import { LearningQuestionImportService } from './import.js';
import { LearnerQuizController } from './learner-quiz.controller.js';
import { LearningQuestionsService } from './questions.service.js';
import { LearningQuizzesController } from './quizzes.controller.js';
import { LearningQuizzesService } from './quizzes.service.js';
import { LearningRegradeService } from './regrade.js';
import { LearningAttemptSweeper } from './sweeper.js';

@Module({
  imports: [LearningSettingsModule],
  controllers: [LearningBankController, LearningQuizzesController, LearnerQuizController],
  providers: [
    LearningQuestionsService, LearningQuestionImportService, LearningQuizzesService, LearningAttemptsService, LearningAttemptSweeper,
    LearningRegradeService, LearningAnalysisService, LearningGradingService, LearningQuizExportsService, LearningQuestionBulkService,
  ],
  exports: [LearningQuestionsService, LearningQuizzesService, LearningAttemptsService],
})
export class LearningQuizModule {}
