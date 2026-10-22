/**
 * POST LEARNING_PATHS.questionsBulk (learning:teach; @ecms/shared LrnQuestionBulkRequest / LrnQuestionBulkResponse) — the
 * Word import's server half (Q2; docs/PHASE9-LMS-PLAN.md §8.8). The .docx is parsed IN THE BROWSER
 * (shared/learning-editor/word-import: the file never reaches the server; its images went through POST
 * LEARNING_PATHS.images first, so the questions name live image ids); this route receives the questions as writes:
 *   - `commit: false` — the review screen's check: every question validated exactly as a save validates it (the strict
 *     write schema, then checkQuestion: the type rules, the content check with KaTeX and the images), its issues as the
 *     Excel import's codes (import.ts questionIssues: content_invalid:<field> · latex_invalid:<field> · answer_invalid ·
 *     choices_required; plus `invalid` for a malformed write and duplicate_in_file); `duplicateOf` = an active look-alike
 *     already in the bank. Nothing is written.
 *   - `commit: true` — the same check, then the valid questions that are not duplicates (of the bank or of an earlier
 *     question of the request) are created in ONE transaction (a question + its version 1 each); `created` counts them.
 * The bank must be writable by the user (own, or the center's with learning:manage); every question goes to it (a
 * question's own `bankId` is ignored). ≤ 200 questions a request (the JSON body's 1 MB is the other bound: the client
 * sends batches).
 */
import { Injectable } from '@nestjs/common';
import type { LrnQuestionBulkResponse, LrnQuestionWrite } from '@ecms/shared';
import { runInTx } from '../../core/tenancy/tenant-context.js';
import { authorScope } from '../authoring/scope.js';
import { questionIssues } from './import.js';
import { checkQuestion, LearningQuestionsService } from './questions.service.js';
import { QuestionWriteSchema, type QuestionBulkBody, type QuestionWriteBody } from './schemas.js';

@Injectable()
export class LearningQuestionBulkService {
  constructor(private readonly questions: LearningQuestionsService) {}

  async bulk(b: QuestionBulkBody): Promise<LrnQuestionBulkResponse> {
    const s = authorScope();
    return runInTx(async (tx) => {
      const bank = await this.questions.writableBank(tx, s, b.bankId);
      const seen = new Set<string>();
      const out: LrnQuestionBulkResponse['rows'] = [];
      const ok: { index: number; write: QuestionWriteBody }[] = [];
      for (const [index, raw] of b.questions.entries()) {
        const parsed = QuestionWriteSchema.safeParse({ ...(raw && typeof raw === 'object' ? raw : {}), bankId: bank.id });
        if (!parsed.success) {
          out.push({ index, issues: ['invalid'], duplicateOf: null });
          continue;
        }
        const write = parsed.data;
        const issues = await questionIssues(tx, write as unknown as LrnQuestionWrite);
        let duplicateOf: number | null = null;
        if (!issues.length) {
          const c = await checkQuestion(tx, write);
          if (seen.has(c.searchText)) issues.push('duplicate_in_file');
          else seen.add(c.searchText);
          duplicateOf = await this.questions.duplicateOf(tx, bank.id, c.searchText);
          if (!issues.length && duplicateOf === null) ok.push({ index, write });
        }
        out.push({ index, issues, duplicateOf });
      }
      let created = 0;
      if (b.commit) {
        for (const x of ok) {
          await this.questions.insertQuestion(tx, s, bank, x.write, await checkQuestion(tx, x.write));
          created++;
        }
      }
      const valid = out.filter((r) => !r.issues.length).length;
      return { rows: out, valid, invalid: out.length - valid, created };
    });
  }
}
