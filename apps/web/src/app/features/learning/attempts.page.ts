import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiSegmented, TuiTextarea } from '@taiga-ui/kit';
import { ANSWER_LETTERS, LRN_TID, type AttemptStatus, type LrnAttemptDetailDto, type LrnAttemptRow, type QuestionResponse } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { PageHeader } from '../../core/ui/page-header';
import { LrnContent } from '../../shared/learning-content/lrn-content';
import { ConfirmService } from '../../shared/ui/confirm-dialog';
import { StatusBadge } from '../../shared/ui/status-badge';
import { LearningApi } from './learning-api';
import { ATTEMPT_STATUS_OPTIONS } from './learning-labels';
import { LEARNING_SCOPE } from './learning.scope';
import { LrnBackLink } from './ui/back-link';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

const FILTERS: (AttemptStatus | 'all')[] = ['all', 'in_progress', 'submitted', 'auto_submitted', 'void'];

/** «mm:ss» / «h:mm:ss» of a duration in seconds. */
export function durationText(sec: number | null): string {
  if (sec === null) return '—';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/**
 * OWNER: L-W2. /learning/quizzes/:id/attempts «المحاولات والتصحيح» (quiz:grade; docs/PHASE9-LMS-PLAN.md §8.5, §9.1): per
 * attempt the student, the attempt number, the status, the score, the time, the flags (P2: signals, never proof); an
 * attempt's detail — every item with the student's answer against the key; «إلغاء المحاولة» (a reason, audited) and
 * «إتاحة محاولة إضافية». Manual grading of P3's types and the regrade are later.
 */
@Component({
  selector: 'ecms-learning-attempts-page',
  imports: [FormsModule, TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiLabel, TuiLoader, TuiSegmented, TuiTextarea, TuiTextfield, AppDatePipe, PageHeader, LrnContent, StatusBadge, LrnBackLink],
  providers: [LEARNING_SCOPE],
  styles: [LRN_FORM_STYLES, `
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); gap: var(--ecms-space-4); align-items: start; }
    ul.rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .row { display: flex; flex-wrap: wrap; gap: 4px var(--ecms-space-3); align-items: center; inline-size: 100%; text-align: start; border: 1px solid transparent; cursor: pointer; font: inherit; color: inherit; }
    .row.on { border-color: var(--ecms-ink); }
    .row:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .row .name { flex: 1 1 160px; font-weight: 500; }
    .meta { font: var(--ecms-font-caption); color: var(--ecms-text-2); display: flex; flex-wrap: wrap; gap: 4px var(--ecms-space-3); }
    .head { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); align-items: center; }
    .head strong { flex: 1 1 160px; min-inline-size: 0; overflow-wrap: anywhere; }
    .item { padding-block: var(--ecms-space-3); border-block-end: 1px solid var(--ecms-border); }
    .q { display: flex; flex-wrap: wrap; gap: 4px var(--ecms-space-2); align-items: baseline; }
    .q > ecms-lrn-content { flex: 1 1 200px; min-inline-size: 0; }
    .q > .verdict { margin-inline-start: auto; }
    .item:last-child { border-block-end: 0; }
    .choices { list-style: none; margin: var(--ecms-space-2) 0 0; padding: 0; display: grid; gap: 4px; }
    .choices li { display: flex; gap: var(--ecms-space-2); align-items: flex-start; padding: 4px var(--ecms-space-2); border-radius: var(--ecms-radius-s); }
    .choices li.key { background: var(--ecms-ok-bg); }
    .choices li.chosen { outline: 2px solid var(--ecms-info); }
    .verdict { font: var(--ecms-font-label); }
    .verdict.ok { color: var(--ecms-ok); } .verdict.bad { color: var(--ecms-bad); }
    .danger[data-appearance='secondary-destructive'] { color: var(--ecms-bad); }
    @media (max-width: 959.98px) { .layout { grid-template-columns: minmax(0, 1fr); } }
  `],
  template: `
    <div class="page enter" [attr.data-testid]="TID.quiz.attempts">
      <ecms-lrn-back [link]="['/learning/quizzes', quizId]" [label]="'learning.attempts.back' | transloco" />
      <ecms-page-header [title]="'learning.attempts.title' | transloco" [pinnable]="false" />
      <div class="card lrn-scroll">
        <tui-segmented size="s" class="lrn-seg wide" [activeItemIndex]="filters.indexOf(filter())" (activeItemIndexChange)="filter.set(filters[$event]!)" [attr.aria-label]="'learning.bank.status' | transloco">
          @for (f of filters; track f) { <button type="button">{{ 'learning.attempts.filters.' + f | transloco }}</button> }
        </tui-segmented>
      </div>
      <div class="layout">
        <section>
          @if (rows() === null) {
            <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
          } @else if (!rows()!.length) {
            <div class="card"><p class="hint">{{ 'learning.attempts.empty' | transloco }}</p></div>
          } @else {
            <ul class="rows" [attr.aria-label]="'learning.attempts.title' | transloco">
              @for (r of rows(); track r.id) {
                <li>
                  <button type="button" class="card row" [class.on]="r.id === detail()?.id" (click)="open(r.id)" [attr.aria-pressed]="r.id === detail()?.id" [attr.data-testid]="TID.quiz.attempt">
                    <span class="name">{{ r.student.name }} <bdi dir="ltr" class="small muted">{{ r.student.code }}</bdi></span>
                    <ecms-status-badge [value]="r.status" [options]="statusOptions" />
                    <span class="meta">
                      <span>{{ 'learning.attempts.no' | transloco: { n: r.attemptNo } }}</span>
                      @if (r.score !== null) { <span><bdi dir="ltr">{{ r.score }} / {{ r.maxScore }}</bdi></span> }
                      <span>{{ duration(r.durationSec) }}</span>
                      <span>{{ (r.submittedAt ?? r.startedAt) | appDate: 'datetime' }}</span>
                      @if (flagCount(r)) { <span tuiBadge appearance="warning" size="s">{{ 'learning.attempts.flags' | transloco: { n: flagCount(r) } }}</span> }
                    </span>
                  </button>
                </li>
              }
            </ul>
          }
        </section>
        <section>
          @if (detail(); as a) {
            <div class="card stack" [attr.data-testid]="TID.quiz.attemptDetail">
              <div class="head">
                <strong>{{ a.student.name }}</strong>
                @if (a.status !== 'void') {
                  <button tuiButton type="button" size="s" appearance="secondary-destructive" class="danger" (click)="voiding.set(!voiding())" [attr.data-testid]="TID.quiz.attemptVoid">{{ 'learning.attempts.void' | transloco }}</button>
                }
                <button tuiButton type="button" size="s" appearance="secondary" [loading]="busy()" (click)="reopen(a)" [attr.data-testid]="TID.quiz.attemptReopen">{{ 'learning.attempts.reopen' | transloco }}</button>
              </div>
              @if (voiding()) {
                <div class="stack">
                  <tui-textfield>
                    <label tuiLabel for="lrn-void-reason">{{ 'learning.attempts.reason' | transloco }}</label>
                    <textarea tuiTextarea id="lrn-void-reason" [min]="2" [max]="5" maxlength="300" [ngModel]="reason()" (ngModelChange)="reason.set($event)" [attr.data-testid]="TID.quiz.attemptReason"></textarea>
                  </tui-textfield>
                  <div><button tuiButton type="button" size="s" appearance="accent" [loading]="busy()" [disabled]="reason().trim().length < 3" (click)="voidIt(a)" [attr.data-testid]="TID.quiz.attemptVoidConfirm">{{ 'learning.attempts.voidConfirm' | transloco }}</button></div>
                </div>
              }
              @for (it of a.items; track it.itemNo) {
                <div class="item">
                  <div class="q">
                    <strong>{{ it.itemNo }}.</strong>
                    <ecms-lrn-content [doc]="it.stem" [compact]="true" />
                    <span class="verdict" [class.ok]="it.correct === true" [class.bad]="it.correct === false">
                      {{ (it.correct === null ? 'learning.attempts.unanswered' : it.correct ? 'learning.attempts.right' : 'learning.attempts.wrong') | transloco }} · <bdi dir="ltr">{{ it.score }} / {{ it.points }}</bdi>
                    </span>
                  </div>
                  @if (it.type === 'true_false') {
                    <p class="meta">{{ 'learning.attempts.tf' | transloco: { answer: tfText(it.answer), response: tfResponse(it.response) } }}</p>
                  } @else {
                    <ul class="choices">
                      @for (c of it.choices; track c.id; let i = $index) {
                        <li [class.key]="isKey(it.answer, c.id)" [class.chosen]="chose(it.response, c.id)">
                          <strong>{{ letter(i) }})</strong><ecms-lrn-content [doc]="c.doc" [compact]="true" />
                          @if (chose(it.response, c.id)) { <span class="sr-only">{{ 'learning.attempts.chosen' | transloco }}</span> }
                          @if (isKey(it.answer, c.id)) { <span class="sr-only">{{ 'learning.attempts.key' | transloco }}</span> }
                        </li>
                      }
                    </ul>
                  }
                </div>
              }
            </div>
          } @else {
            <div class="card"><p class="hint">{{ 'learning.attempts.pick' | transloco }}</p></div>
          }
        </section>
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningAttemptsPage {
  protected readonly TID = LRN_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  private readonly toast = inject(Toast);
  private readonly confirm = inject(ConfirmService);
  protected readonly quizId = Number(inject(ActivatedRoute).snapshot.paramMap.get('id'));
  protected readonly filters = FILTERS;
  protected readonly statusOptions = ATTEMPT_STATUS_OPTIONS;
  protected readonly filter = signal<AttemptStatus | 'all'>('all');
  protected readonly rows = signal<LrnAttemptRow[] | null>(null);
  protected readonly detail = signal<LrnAttemptDetailDto | null>(null);
  protected readonly voiding = signal(false);
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  protected readonly duration = durationText;
  protected readonly flagCount = (r: LrnAttemptRow): number => Object.values(r.flags ?? {}).reduce((a, b) => a + b, 0);
  protected readonly selectedId = computed(() => this.detail()?.id ?? null);

  constructor() {
    effect(() => {
      const f = this.filter();
      untracked(() => void this.list(f));
    });
  }

  private async list(f: AttemptStatus | 'all'): Promise<void> {
    this.rows.set(null);
    try {
      this.rows.set(await this.api.attempts(this.quizId, { status: f === 'all' ? null : f }));
    } catch (e) {
      this.rows.set([]);
      this.toast.error(e);
    }
  }

  protected async open(id: number): Promise<void> {
    this.voiding.set(false);
    try {
      this.detail.set(await this.api.attempt(id));
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected letter(i: number): string {
    return ANSWER_LETTERS[this.i18n.lang()][i] ?? String(i + 1);
  }

  protected isKey(answer: unknown, id: string): boolean {
    return !!answer && typeof answer === 'object' && 'correct' in answer && (answer as { correct: string[] }).correct.includes(id);
  }

  protected chose(r: QuestionResponse | null, id: string): boolean {
    return !!r && (('choice' in r && r.choice === id) || ('choices' in r && r.choices.includes(id)));
  }

  protected tfText(answer: unknown): string {
    const v = (answer as { value?: boolean } | null)?.value;
    return v === undefined ? '—' : this.i18n.t(v ? 'learning.question.true' : 'learning.question.false');
  }

  protected tfResponse(r: QuestionResponse | null): string {
    return r && 'value' in r ? this.i18n.t(r.value ? 'learning.question.true' : 'learning.question.false') : this.i18n.t('learning.attempts.unanswered');
  }

  protected async voidIt(a: LrnAttemptDetailDto): Promise<void> {
    this.busy.set(true);
    try {
      this.detail.set(await this.api.voidAttempt(a.id, { reason: this.reason().trim() }));
      this.voiding.set(false);
      this.reason.set('');
      void this.list(this.filter());
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  protected async reopen(a: LrnAttemptDetailDto): Promise<void> {
    if (!(await this.confirm.ask({ title: this.i18n.t('learning.attempts.reopenTitle'), message: this.i18n.t('learning.attempts.reopenMessage', { name: a.student.name }) }))) return;
    this.busy.set(true);
    try {
      this.detail.set(await this.api.reopenAttempt(a.id));
      this.toast.success(this.i18n.t('learning.attempts.reopened'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
