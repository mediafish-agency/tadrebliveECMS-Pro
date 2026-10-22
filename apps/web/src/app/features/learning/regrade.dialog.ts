import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { QUESTION_TYPE_LABELS, type LrnItemAnalysisDto, type LrnRegradeResponse } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { LearningQuizApi } from './quiz-api';
import { LRN_Q2_TID } from './quiz2-tids';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

export interface RegradeData {
  quizId: number;
}

/**
 * OWNER: L-Q2 (Phase 9b quiz2). «إعادة التصحيح» (docs/PHASE9-LMS-PLAN.md §8.5): after the teacher fixed a wrong key in
 * the question editor (a new version), the grader picks the question (every question the quiz's attempts drew: the
 * analysis lists them), runs «معاينة التغييرات» — the API's dry run, which runs the very writes of the apply and rolls
 * them back — sees each changed attempt (before → after, whether «الاختبارات» follows) and the unchanged count, then
 * «تطبيق إعادة التصحيح». A grader's own scores are kept. Closes with the number of changed attempts.
 */
@Component({
  selector: 'ecms-learning-regrade',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon],
  styles: [LRN_FORM_STYLES, `
    .sel { inline-size: 100%; min-block-size: 40px; padding-inline: var(--ecms-space-3); font: inherit; color: var(--ecms-text); background: var(--ecms-surface);
      border: 1px solid var(--ecms-border-strong); border-radius: var(--ecms-radius-m); }
    .sel:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    table { inline-size: 100%; border-collapse: collapse; font: var(--ecms-font-label); }
    th, td { padding: var(--ecms-space-2); border-block-end: 1px solid var(--ecms-border); text-align: start; }
    th { color: var(--ecms-text-2); font-weight: 600; }
    .wrap { max-block-size: 45vh; overflow: auto; }
    .up { color: var(--ecms-ok); } .down { color: var(--ecms-bad); }
  `],
  template: `
    <div class="dialog-form" [attr.data-testid]="Q2.attempts.regradeDialog">
      <p class="hint">{{ 'learning.regrade.hint' | transloco }}</p>
      @if (questions() === null) {
        <p class="hint" role="status">{{ 'common.loading' | transloco }}</p>
      } @else if (!questions()!.length) {
        <p class="hint">{{ 'learning.regrade.none' | transloco }}</p>
      } @else {
        <label class="field-label" for="lrn-regrade-q">{{ 'learning.regrade.question' | transloco }}</label>
        <select id="lrn-regrade-q" class="sel" [ngModel]="questionId()" (ngModelChange)="pick($event)" [attr.data-testid]="Q2.attempts.regradeQuestion">
          <option [ngValue]="null">{{ 'learning.regrade.pick' | transloco }}</option>
          @for (q of questions(); track q.questionId) {
            <option [ngValue]="q.questionId">{{ q.stem }} — {{ i18n.l(typeLabels[q.type]) }}</option>
          }
        </select>
        @if (result(); as r) {
          <p class="hint" role="status" [attr.data-testid]="Q2.attempts.regradeSummary">
            {{ 'learning.regrade.summary' | transloco: { changed: r.changes.length, unchanged: r.unchanged, from: r.fromVersionNos.join('، '), to: r.toVersionNo } }}
          </p>
          @if (r.changes.length) {
            <div class="wrap">
              <table>
                <thead><tr><th scope="col">{{ 'learning.regrade.student' | transloco }}</th><th scope="col">{{ 'learning.regrade.before' | transloco }}</th>
                  <th scope="col">{{ 'learning.regrade.after' | transloco }}</th><th scope="col">{{ 'learning.regrade.exam' | transloco }}</th></tr></thead>
                <tbody>
                  @for (c of r.changes; track c.attemptId) {
                    <tr [attr.data-testid]="Q2.attempts.regradeRow">
                      <td>{{ c.student.name }} <bdi dir="ltr" class="hint">{{ c.student.code }}</bdi></td>
                      <td><bdi dir="ltr">{{ c.before }}</bdi></td>
                      <td [class.up]="c.after > c.before" [class.down]="c.after < c.before"><bdi dir="ltr">{{ c.after }}</bdi></td>
                      <td>{{ (c.examUpdated ? 'learning.regrade.examYes' : 'learning.regrade.examNo') | transloco }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        }
      }
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" appearance="secondary" [loading]="busy() && !applying()" [disabled]="!questionId() || busy()" (click)="run(false)" [attr.data-testid]="Q2.attempts.regradeRun">
          {{ 'learning.regrade.preview' | transloco }}</button>
        <button tuiButton type="button" appearance="accent" [loading]="applying()" [disabled]="!canApply()" (click)="run(true)" [attr.data-testid]="Q2.attempts.regradeApply">
          {{ 'learning.regrade.apply' | transloco }}</button>
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RegradeDialog {
  protected readonly ctx = dialogContext<RegradeData, number>();
  protected readonly Q2 = LRN_Q2_TID;
  protected readonly i18n = inject(I18nService);
  protected readonly typeLabels = QUESTION_TYPE_LABELS;
  private readonly api = inject(LearningQuizApi);
  private readonly toast = inject(Toast);
  protected readonly questions = signal<{ questionId: number; stem: string; type: LrnItemAnalysisDto['items'][number]['type'] }[] | null>(null);
  protected readonly questionId = signal<number | null>(null);
  protected readonly result = signal<LrnRegradeResponse | null>(null);
  protected readonly busy = signal(false);
  protected readonly applying = signal(false);
  protected readonly canApply = computed(() => !!this.result() && this.result()!.questionId === this.questionId() && !this.busy());

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      const a = await this.api.analysis(this.ctx.data.quizId);
      const seen = new Map<number, { questionId: number; stem: string; type: LrnItemAnalysisDto['items'][number]['type'] }>();
      for (const it of a.items) if (!seen.has(it.questionId) && it.type !== 'essay') seen.set(it.questionId, { questionId: it.questionId, stem: it.stemPreview.slice(0, 80), type: it.type });
      this.questions.set([...seen.values()]);
    } catch (e) {
      this.questions.set([]);
      this.toast.error(e);
    }
  }

  protected pick(id: number | null): void {
    this.questionId.set(id);
    this.result.set(null);
  }

  protected async run(apply: boolean): Promise<void> {
    const questionId = this.questionId();
    if (!questionId) return;
    this.busy.set(true);
    this.applying.set(apply);
    this.ctx.busy(true);
    try {
      const r = await this.api.regrade(this.ctx.data.quizId, { questionId, apply });
      this.result.set(r);
      if (apply) {
        this.toast.success(this.i18n.t('learning.regrade.done', { n: r.changes.length }));
        this.ctx.close(r.changes.length);
      }
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.applying.set(false);
      this.ctx.busy(false);
    }
  }
}
