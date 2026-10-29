import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiIcon, TuiLoader } from '@taiga-ui/core';
import { TuiBadge } from '@taiga-ui/kit';
import { QUESTION_TYPE_LABELS, QUIZ_LIMITS, type LrnItemAnalysisDto } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { PageHeader } from '../../core/ui/page-header';
import { LEARNING_SCOPE } from './learning.scope';
import { LearningQuizApi } from './quiz-api';
import { LRN_Q2_TID } from './quiz2-tids';
import { LrnBackLink } from './ui/back-link';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

/** A share as a whole percent («75 ٪»), or «—». */
const pct = (n: number | null): string => (n === null ? '—' : `${Math.round(n * 100)}%`);
/** A coefficient with two decimals, or «—». */
const coef = (n: number | null): string => (n === null ? '—' : n.toFixed(2));

/**
 * OWNER: L-Q2 (Phase 9b quiz2). /learning/quizzes/:id/analysis «تحليل الأسئلة» (quiz:grade; docs/PHASE9-LMS-PLAN.md §8.7):
 * the quiz's figures (finalized attempts, the mean and the spread, KR-20 with «ثبات منخفض» below 0.6), «النتائج تقريبية
 * لقلة عدد المحاولات» below 30 attempts; then each question version: how many drew it, the difficulty (p), the
 * discrimination (D), the corrected point-biserial, the flags in words, and for choice questions a bar per choice (all /
 * the upper group / the lower group, the key marked). Each links to its question. A phone shows cards, never a wide table.
 */
@Component({
  selector: 'ecms-learning-analysis-page',
  imports: [RouterLink, TranslocoPipe, TuiBadge, TuiIcon, TuiLoader, AppDatePipe, PageHeader, LrnBackLink],
  providers: [LEARNING_SCOPE],
  styles: [LRN_FORM_STYLES, `
    .figs { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--ecms-space-3); }
    .fig { display: flex; flex-direction: column; gap: 2px; padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .fig .v { font: var(--ecms-font-title); }
    .fig .k { font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .fig.low .v { color: var(--ecms-bad); }
    .items { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .item { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .ihead { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); align-items: baseline; }
    .ihead a { flex: 1 1 240px; min-inline-size: 0; overflow-wrap: anywhere; color: var(--ecms-text); font-weight: 600; }
    .stats { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2) var(--ecms-space-4); font: var(--ecms-font-label); }
    .stats b { font-weight: 700; }
    .flags { display: flex; flex-wrap: wrap; gap: var(--ecms-space-1); }
    .dist { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 4px var(--ecms-space-2); align-items: center; font: var(--ecms-font-caption); }
    .bar { block-size: 10px; border-radius: 999px; background: var(--ecms-surface-2); overflow: hidden; }
    .bar > span { display: block; block-size: 100%; background: var(--ecms-info); }
    .bar.key > span { background: var(--ecms-ok); }
    .legend { margin: 0; padding-inline-start: 1.2em; font: var(--ecms-font-label); color: var(--ecms-text-2); display: flex; flex-direction: column; gap: 4px; }
    @media (max-width: 719.98px) { .figs { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  `],
  template: `
    <div class="page enter" [attr.data-testid]="Q2.analysis.page">
      <ecms-lrn-back [link]="['/learning/quizzes', quizId]" [label]="'learning.attempts.back' | transloco" />
      <ecms-page-header [title]="'learning.analysis.title' | transloco" [pinnable]="false" />
      @if (failed()) {
        <div class="notice bad" role="alert"><tui-icon icon="@tui.cloud-off" /><span>{{ 'learning.loadFailed' | transloco }}</span></div>
      } @else if (!dto()) {
        <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
      } @else if (!dto()!.attempts) {
        <div class="card" [attr.data-testid]="Q2.analysis.empty"><p class="hint">{{ 'learning.analysis.empty' | transloco }}</p></div>
      } @else {
        @let d = dto()!;
        @if (d.approximate) {
          <div class="notice warn" role="note" [attr.data-testid]="Q2.analysis.approximate"><tui-icon icon="@tui.info" /><span>{{ 'learning.analysis.approximate' | transloco: { n: min } }}</span></div>
        }
        <section class="card stack" [attr.aria-label]="'learning.analysis.quiz' | transloco" [attr.data-testid]="Q2.analysis.figures">
          <div class="figs">
            <div class="fig"><span class="v"><bdi dir="ltr">{{ d.attempts }}</bdi></span><span class="k">{{ 'learning.analysis.attempts' | transloco }}</span></div>
            <div class="fig"><span class="v"><bdi dir="ltr">{{ d.mean ?? '—' }}</bdi></span><span class="k">{{ 'learning.analysis.mean' | transloco }}</span></div>
            <div class="fig"><span class="v"><bdi dir="ltr">{{ d.sd ?? '—' }}</bdi></span><span class="k">{{ 'learning.analysis.sd' | transloco }}</span></div>
            <div class="fig" [class.low]="lowKr()" [attr.data-testid]="Q2.analysis.kr20"><span class="v"><bdi dir="ltr">{{ kr() }}</bdi></span>
              <span class="k">{{ 'learning.analysis.kr20' | transloco }}@if (lowKr()) { · {{ 'learning.analysis.lowReliability' | transloco }} }</span></div>
          </div>
          <p class="hint">{{ 'learning.analysis.computedAt' | transloco }} {{ d.computedAt | appDate: 'datetime' }}</p>
        </section>
        <ol class="items">
          @for (it of d.items; track it.qv; let i = $index) {
            <li class="card item" [attr.data-testid]="Q2.analysis.item" [attr.data-flags]="it.flags.join(' ')">
              <div class="ihead">
                <span class="hint">{{ i + 1 }}.</span>
                <a [routerLink]="['/learning/bank/questions', it.questionId]" dir="auto">{{ it.stemPreview || ('learning.analysis.noText' | transloco) }}</a>
                <span class="hint">{{ i18n.l(typeLabels[it.type]) }} · {{ 'learning.question.version' | transloco: { n: it.versionNo } }}</span>
              </div>
              <div class="stats">
                <span>{{ 'learning.analysis.n' | transloco }}: <b><bdi dir="ltr">{{ it.n }}</bdi></b></span>
                <span>{{ 'learning.analysis.p' | transloco }}: <b><bdi dir="ltr">{{ pct(it.p) }}</bdi></b></span>
                <span>{{ 'learning.analysis.d' | transloco }}: <b><bdi dir="ltr">{{ coef(it.d) }}</bdi></b></span>
                <span>{{ 'learning.analysis.rpb' | transloco }}: <b><bdi dir="ltr">{{ coef(it.rpb) }}</bdi></b></span>
              </div>
              @if (it.flags.length) {
                <div class="flags">@for (f of it.flags; track f) { <span tuiBadge size="s" appearance="warning">{{ 'learning.analysis.flags.' + f | transloco }}</span> }</div>
              }
              @if (it.distractors.length) {
                <div class="dist" role="group" [attr.aria-label]="'learning.analysis.distractors' | transloco">
                  @for (c of it.distractors; track c.choiceId) {
                    <span><b>{{ c.letter }}</b>@if (c.isKey) { <span class="sr-only">{{ 'learning.attempts.key' | transloco }}</span> }</span>
                    <span class="bar" [class.key]="c.isKey" aria-hidden="true"><span [style.inline-size.%]="share(c.all, it.n)"></span></span>
                    <span>{{ 'learning.analysis.chosen' | transloco: { all: c.all, upper: c.upper, lower: c.lower } }}@if (c.isKey) { · {{ 'learning.attempts.key' | transloco }} }</span>
                  }
                </div>
              }
            </li>
          }
        </ol>
        <section class="card stack" [attr.data-testid]="Q2.analysis.legend">
          <h2 class="lrn-title">{{ 'learning.analysis.legendTitle' | transloco }}</h2>
          <ul class="legend">
            <li>{{ 'learning.analysis.legend.p' | transloco }}</li>
            <li>{{ 'learning.analysis.legend.d' | transloco }}</li>
            <li>{{ 'learning.analysis.legend.rpb' | transloco }}</li>
            <li>{{ 'learning.analysis.legend.kr20' | transloco }}</li>
          </ul>
        </section>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningAnalysisPage {
  protected readonly Q2 = LRN_Q2_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningQuizApi);
  protected readonly quizId = Number(inject(ActivatedRoute).snapshot.paramMap.get('id'));
  protected readonly typeLabels = QUESTION_TYPE_LABELS;
  protected readonly min = QUIZ_LIMITS.analysisMinAttempts;
  protected readonly dto = signal<LrnItemAnalysisDto | null>(null);
  protected readonly failed = signal(false);
  protected readonly pct = pct;
  protected readonly coef = coef;
  protected readonly kr = computed(() => coef(this.dto()?.kr20 ?? null));
  protected readonly lowKr = computed(() => (this.dto()?.kr20 ?? 1) < 0.6);
  protected readonly share = (n: number, of: number): number => (of ? Math.round((n / of) * 100) : 0);

  constructor() {
    this.api.analysis(this.quizId).then((d) => this.dto.set(d), () => this.failed.set(true));
  }
}
