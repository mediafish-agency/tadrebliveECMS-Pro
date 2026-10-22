import { ChangeDetectionStrategy, Component, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiSegmented, TuiTextarea } from '@taiga-ui/kit';
import {
  FINAL_ATTEMPT_STATUSES, LRN_ATTEMPT_FLAG_LABELS, LRN_TID,
  type AttemptStatus, type LrnAttemptDetailDto, type LrnAttemptFlagKind, type LrnAttemptRow,
} from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { PageHeader } from '../../core/ui/page-header';
import { ConfirmService } from '../../shared/ui/confirm-dialog';
import { StatusBadge } from '../../shared/ui/status-badge';
import { LrnAttemptItemView, type ItemGrade } from './attempt-item';
import { LearningApi } from './learning-api';
import { ATTEMPT_STATUS_OPTIONS } from './learning-labels';
import { LEARNING_SCOPE } from './learning.scope';
import { LearningQuizApi, saveBlob } from './quiz-api';
import { LRN_Q2_TID } from './quiz2-tids';
import { RegradeDialog, type RegradeData } from './regrade.dialog';
import { LrnBackLink } from './ui/back-link';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

type Filter = AttemptStatus | 'all' | 'needs_grading' | 'flagged';
const FILTERS: Filter[] = ['all', 'needs_grading', 'flagged', 'in_progress', 'submitted', 'auto_submitted', 'graded', 'void'];
const FINAL = new Set<string>(FINAL_ATTEMPT_STATUSES);

/** «mm:ss» / «h:mm:ss» of a duration in seconds. */
export function durationText(sec: number | null): string {
  if (sec === null) return '—';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

/** The anti-cheat flags of a row in words (`same_pattern` names the other attempt's student when listed). */
export function flagTexts(flags: Record<string, number>, lang: 'ar' | 'en', rows: readonly LrnAttemptRow[] = []): string[] {
  const out: string[] = [];
  for (const [k, n] of Object.entries(flags ?? {})) {
    if (!(k in LRN_ATTEMPT_FLAG_LABELS)) continue;
    let text = LRN_ATTEMPT_FLAG_LABELS[k as LrnAttemptFlagKind][lang].replace('{{n}}', String(n));
    if (k === 'hidden' && flags['hidden_ms']) text += lang === 'ar' ? ` (${Math.round(flags['hidden_ms'] / 1000)} ث)` : ` (${Math.round(flags['hidden_ms'] / 1000)} s)`;
    if (k === 'same_pattern') {
      const other = rows.find((r) => r.id === n);
      if (other) text += ` — ${other.student.name}`;
    }
    out.push(text);
  }
  return out;
}

/**
 * OWNER: L-W2 (P1) · L-T / Q2 (Phase 9b quiz2). /learning/quizzes/:id/attempts «المحاولات والتصحيح» (quiz:grade;
 * docs/PHASE9-LMS-PLAN.md §8.5, §8.6, §9.1): per attempt the student, the attempt number, the status, the score, the
 * time, «بانتظار التصحيح», the anti-cheat flags (signals for a teacher to look at, never proof and never a fail); the
 * filters (needing a grader, flagged); an attempt's detail — every item against the key whatever its type, the grade
 * form per item (an essay always, any other item on request: the attempt's score follows, «الاختبارات» too); «إلغاء
 * المحاولة» (a reason, audited), «إتاحة محاولة إضافية», «إعادة التصحيح» (a dry run, then apply) and the Excel export.
 * `?attempt=<id>` opens one (the grading queue's link).
 */
@Component({
  selector: 'ecms-learning-attempts-page',
  imports: [
    FormsModule, RouterLink, TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiIcon, TuiLabel, TuiLoader, TuiSegmented, TuiTextarea, TuiTextfield, AppDatePipe,
    PageHeader, StatusBadge, LrnBackLink, LrnAttemptItemView,
  ],
  providers: [LEARNING_SCOPE],
  styles: [LRN_FORM_STYLES, `
    .layout { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); gap: var(--ecms-space-4); align-items: start; }
    .tools { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); align-items: center; }
    .tools .grow { flex: 1; }
    ul.rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .row { display: flex; flex-wrap: wrap; gap: 4px var(--ecms-space-3); align-items: center; inline-size: 100%; text-align: start; border: 1px solid transparent; cursor: pointer; font: inherit; color: inherit; }
    .row.on { border-color: var(--ecms-ink); }
    .row:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .row .name { flex: 1 1 160px; font-weight: 500; }
    .meta { font: var(--ecms-font-caption); color: var(--ecms-text-2); display: flex; flex-wrap: wrap; gap: 4px var(--ecms-space-3); }
    .head { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); align-items: center; }
    .head strong { flex: 1 1 160px; min-inline-size: 0; overflow-wrap: anywhere; }
    .flags { margin: 0; padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m); background: var(--ecms-warn-bg); font: var(--ecms-font-label); }
    .flags ul { margin: var(--ecms-space-1) 0 0; padding-inline-start: 1.2em; }
    .danger[data-appearance='secondary-destructive'] { color: var(--ecms-bad); }
    @media (max-width: 959.98px) { .layout { grid-template-columns: minmax(0, 1fr); } }
  `],
  template: `
    <div class="page enter" [attr.data-testid]="TID.quiz.attempts">
      <ecms-lrn-back [link]="['/learning/quizzes', quizId]" [label]="'learning.attempts.back' | transloco" />
      <ecms-page-header [title]="'learning.attempts.title' | transloco" [pinnable]="false" />
      <div class="card tools">
        <div class="lrn-scroll grow">
          <tui-segmented size="s" class="lrn-seg wide" [activeItemIndex]="filters.indexOf(filter())" (activeItemIndexChange)="filter.set(filters[$event]!)" [attr.aria-label]="'learning.bank.status' | transloco">
            @for (f of filters; track f) { <button type="button" [attr.data-testid]="f === 'needs_grading' ? Q2.attempts.needsGrading : null">{{ 'learning.attempts.filters.' + f | transloco }}</button> }
          </tui-segmented>
        </div>
        <a tuiButton size="s" appearance="flat" iconStart="@tui.chart-column" [routerLink]="['/learning/quizzes', quizId, 'analysis']">{{ 'learning.analysis.link' | transloco }}</a>
        <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.refresh-ccw" (click)="regrade()" [attr.data-testid]="Q2.attempts.regrade">{{ 'learning.regrade.button' | transloco }}</button>
        <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.download" [loading]="exporting()" (click)="export()" [attr.data-testid]="Q2.attempts.export">{{ 'learning.attempts.export' | transloco }}</button>
      </div>
      <p class="hint" [attr.data-testid]="Q2.attempts.flagsNote">{{ 'learning.attempts.flagsNote' | transloco }}</p>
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
                      @if (r.needsGrading) { <span tuiBadge appearance="info" size="s" [attr.data-testid]="Q2.attempts.pending">{{ 'learning.attempts.pending' | transloco }}</span> }
                      @if (flagCount(r)) { <span tuiBadge appearance="warning" size="s" [attr.data-testid]="Q2.attempts.flags">{{ 'learning.attempts.flags' | transloco: { n: flagCount(r) } }}</span> }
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
                @if (a.score !== null) { <span><bdi dir="ltr">{{ a.score }} / {{ a.maxScore }}</bdi></span> }
                @if (a.status !== 'void') {
                  <button tuiButton type="button" size="s" appearance="secondary-destructive" class="danger" (click)="voiding.set(!voiding())" [attr.data-testid]="TID.quiz.attemptVoid">{{ 'learning.attempts.void' | transloco }}</button>
                }
                <button tuiButton type="button" size="s" appearance="secondary" [loading]="busy()" (click)="reopen(a)" [attr.data-testid]="TID.quiz.attemptReopen">{{ 'learning.attempts.reopen' | transloco }}</button>
              </div>
              @if (flagList(a).length) {
                <div class="flags" role="note">
                  <strong>{{ 'learning.attempts.flagsTitle' | transloco }}</strong>
                  <ul>@for (f of flagList(a); track f) { <li>{{ f }}</li> }</ul>
                </div>
              }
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
                <ecms-lrn-attempt-item [item]="it" [canGrade]="final(a)" [busy]="busy()" (graded)="grade(a, $event)" />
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
  protected readonly Q2 = LRN_Q2_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  private readonly quizApi = inject(LearningQuizApi);
  private readonly toast = inject(Toast);
  private readonly confirm = inject(ConfirmService);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly injector = inject(Injector);
  private readonly route = inject(ActivatedRoute);
  protected readonly quizId = Number(this.route.snapshot.paramMap.get('id'));
  protected readonly filters = FILTERS;
  protected readonly statusOptions = ATTEMPT_STATUS_OPTIONS;
  protected readonly filter = signal<Filter>('all');
  protected readonly rows = signal<LrnAttemptRow[] | null>(null);
  protected readonly detail = signal<LrnAttemptDetailDto | null>(null);
  protected readonly voiding = signal(false);
  protected readonly reason = signal('');
  protected readonly busy = signal(false);
  protected readonly exporting = signal(false);
  protected readonly duration = durationText;
  protected readonly flagCount = (r: LrnAttemptRow): number => Object.keys(r.flags ?? {}).filter((k) => k in LRN_ATTEMPT_FLAG_LABELS).length;
  protected readonly selectedId = computed(() => this.detail()?.id ?? null);
  protected readonly final = (a: LrnAttemptDetailDto): boolean => FINAL.has(a.status);
  protected readonly flagList = (a: LrnAttemptDetailDto): string[] => flagTexts(a.flags, this.i18n.lang(), this.rows() ?? []);

  constructor() {
    effect(() => {
      const f = this.filter();
      untracked(() => void this.list(f));
    });
    const first = Number(this.route.snapshot.queryParamMap.get('attempt'));
    if (first) void this.open(first);
  }

  private async list(f: Filter): Promise<void> {
    this.rows.set(null);
    try {
      const all = await this.api.attempts(this.quizId, { status: f === 'all' || f === 'needs_grading' || f === 'flagged' ? null : f });
      this.rows.set(f === 'needs_grading' ? all.filter((r) => r.needsGrading) : f === 'flagged' ? all.filter((r) => this.flagCount(r) > 0) : all);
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

  /** One item's grade (the attempt's score, status and «الاختبارات» follow on the server). */
  protected async grade(a: LrnAttemptDetailDto, g: ItemGrade): Promise<void> {
    this.busy.set(true);
    try {
      this.detail.set(await this.quizApi.grade(a.id, { items: [g] }));
      this.toast.success(this.i18n.t('learning.attempts.p3.gradeSaved'));
      void this.list(this.filter());
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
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

  protected async regrade(): Promise<void> {
    const changed = await this.dialogs.open<number, RegradeData>(RegradeDialog, { data: { quizId: this.quizId }, label: this.i18n.t('learning.regrade.title'), size: 'l', injector: this.injector });
    if (changed !== undefined && changed !== null) {
      void this.list(this.filter());
      const d = this.detail();
      if (d) void this.open(d.id);
    }
  }

  protected async export(): Promise<void> {
    this.exporting.set(true);
    try {
      const f = this.filter();
      saveBlob(await this.quizApi.attemptsExport(this.quizId, { status: f === 'all' || f === 'needs_grading' || f === 'flagged' ? null : f, needsGrading: f === 'needs_grading' }), 'attempts.xlsx');
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.exporting.set(false);
    }
  }
}
