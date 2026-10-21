import { ChangeDetectionStrategy, Component, Injector, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDropdown, TuiIcon, TuiLabel, TuiLoader, TuiRadio, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiInputDate, TuiInputNumber, TuiSegmented, TuiSwitch } from '@taiga-ui/kit';
import {
  DEFAULT_QUIZ_SETTINGS, LRN_TID, QUESTION_TYPE_LABELS, REVIEW_MODES, SCORE_POLICIES, type L, type LrnBankDto, type LrnDoc, type LrnQuizDto, type LrnQuizItemDto, type LrnQuizPool,
} from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { PageHeader } from '../../core/ui/page-header';
import { LrnEditor } from '../../shared/learning-editor/lrn-editor';
import { LrnEditorMedia } from '../../shared/learning-editor/lrn-editor-media';
import { BilingualText } from '../../shared/site-editor/bilingual-text';
import { ConfirmService } from '../../shared/ui/confirm-dialog';
import { M2oAutocomplete } from '../../shared/ui/m2o-autocomplete';
import { StatusBadge } from '../../shared/ui/status-badge';
import { TimeInput } from '../../shared/ui/time-input';
import { AuthService } from '../../core/auth/auth.service';
import { LearningApi } from './learning-api';
import { learningAccess, type LeavableLearningPage } from './learning-access';
import { QUIZ_STATUS_OPTIONS } from './learning-labels';
import { LEARNING_EDIT_SCOPES } from './learning.scope';
import { PickQuestionsDialog, PoolDialog, type PickQuestionsData, type PoolData } from './quiz-items.dialogs';
import { itemCount, itemsInput, poolShort, settingsForm, settingsProblem, settingsWrite, type SettingsForm } from './quiz-model';
import { LrnBackLink } from './ui/back-link';

interface Draft {
  title: L;
  instructions: LrnDoc | null;
  items: LrnQuizItemDto[];
  settings: SettingsForm;
}

/**
 * OWNER: L-W2. /learning/quizzes/:id — the quiz builder (docs/PHASE9-LMS-PLAN.md §8.3, §9.1): the title and the
 * instructions; the items — questions picked from the bank (pinned to their version at publish) or random pools
 * («اختر {{count}} أسئلة من …», a short pool flagged) — each with its points (blank = the question's own); the settings
 * of §8.3 with plain hints; «تسجيل الدرجة في الاختبارات» (groups and the scale); save, «نشر» (freezes a publication;
 * running attempts keep theirs), «إغلاق», «طباعة», «المحاولات».
 */
@Component({
  selector: 'ecms-learning-quiz-page',
  imports: [
    FormsModule, RouterLink, TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiCalendar, TuiDropdown, TuiIcon, TuiInputDate, TuiInputNumber, TuiLabel,
    TuiLoader, TuiRadio, TuiSegmented, TuiSwitch, TuiTextfield, AppDatePipe, PageHeader, LrnEditor, BilingualText, M2oAutocomplete, StatusBadge, TimeInput, LrnBackLink,
  ],
  providers: [LEARNING_EDIT_SCOPES, LrnEditorMedia],
  styles: `
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .bar .meta { margin-inline-end: auto; display: flex; flex-wrap: wrap; align-items: center; gap: 4px var(--ecms-space-3); color: var(--ecms-text-2); font: var(--ecms-font-label); }
    .items { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .item { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-3); padding: var(--ecms-space-2) var(--ecms-space-3); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .item .no { font-weight: 700; color: var(--ecms-text-2); }
    .item .text { flex: 1 1 220px; min-inline-size: 0; overflow-wrap: anywhere; }
    .item .pts { inline-size: 120px; }
    .short { color: var(--ecms-bad); font: var(--ecms-font-caption); }
    .opt { display: flex; align-items: flex-start; gap: var(--ecms-space-2); }
    .opt small { display: block; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    fieldset { border: 0; padding: 0; margin: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    legend { padding: 0; }
    .pair { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 160px); gap: var(--ecms-space-2); }
    .links { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
    .danger[data-appearance='secondary-destructive'] { color: var(--ecms-bad); }
    fieldset.ro-set { border: 0; margin: 0; min-inline-size: 0; }
  `,
  template: `
    <div class="page enter" [attr.data-testid]="TID.quiz.page">
      <ecms-lrn-back link="/learning/quizzes" [label]="'learning.quiz.back' | transloco" />
      @if (load() === 'loading') {
        <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
      } @else if (load() === 'failed') {
        <div class="notice bad" role="alert"><tui-icon icon="@tui.cloud-off" /><span>{{ 'learning.loadFailed' | transloco }}</span></div>
      } @else if (quiz(); as qz) {
        <ecms-page-header [title]="i18n.l(d().title) || ('learning.quizzes.untitled' | transloco)" [pinnable]="false" />
        <div class="card bar">
          <span class="meta">
            <ecms-status-badge [value]="qz.status" [options]="statusOptions" [attr.data-testid]="TID.quiz.status" />
            @if (qz.publication) { <span>{{ 'learning.quiz.publication' | transloco: { n: qz.publication.versionNo, points: qz.publication.totalPoints } }}</span> }
            <span>{{ 'learning.quizzes.attempts' | transloco: { n: qz.attempts } }}</span>
            @if (dirty()) { <span role="status">{{ 'learning.access.unsaved' | transloco }}</span> }
          </span>
          <a tuiButton size="s" appearance="flat" iconStart="@tui.users" [routerLink]="['/learning/quizzes', qz.id, 'attempts']">{{ 'learning.quizzes.attemptsLink' | transloco }}</a>
          @if (canEdit()) {
            <a tuiButton size="s" appearance="secondary" iconStart="@tui.printer" [routerLink]="['/print/learning/quiz', qz.id]" [attr.data-testid]="TID.quiz.print">{{ 'common.print' | transloco }}</a>
            <button tuiButton type="button" size="s" appearance="secondary" [loading]="busy()" [disabled]="!dirty() || !!problem()" (click)="save()" [attr.data-testid]="TID.quiz.save">{{ 'common.save' | transloco }}</button>
            @if (qz.status === 'published') {
              <button tuiButton type="button" size="s" appearance="secondary-destructive" class="danger" (click)="close()" [attr.data-testid]="TID.quiz.close">{{ 'learning.quiz.close' | transloco }}</button>
            }
            <button tuiButton type="button" size="s" appearance="accent" iconStart="@tui.send" [loading]="publishing()" [disabled]="!d().items.length" (click)="publish()" [attr.data-testid]="TID.quiz.publish">
              {{ (qz.status === 'published' ? 'learning.quiz.republish' : 'learning.quiz.publish') | transloco }}
            </button>
          }
        </div>

        <section class="card stack">
          <ecms-bilingual-text [label]="'learning.quiz.title' | transloco" [value]="d().title" [max]="200" [required]="true" path="quiz.title" [readonly]="!canEdit()"
                               [missing]="{ ar: !d().title.ar.trim(), en: false }" [testId]="TID.quiz.title" (valueChange)="patch({ title: $event })" />
          <span class="field-label">{{ 'learning.quiz.instructions' | transloco }}</span>
          <ecms-lrn-editor kind="instructions" [readonly]="!canEdit()" [value]="d().instructions" (valueChange)="patch({ instructions: $event })" [docMedia]="qz.docMedia"
                           [label]="'learning.quiz.instructions' | transloco" [placeholder]="'learning.quiz.instructionsHint' | transloco" />
        </section>

        <section class="card stack" [attr.aria-labelledby]="'lrn-quiz-items'">
          <h2 class="field-label" id="lrn-quiz-items">{{ 'learning.quiz.items' | transloco: { n: count() } }}</h2>
          <ol class="items">
            @for (it of d().items; track $index; let i = $index; let first = $first; let last = $last) {
              <li class="item" [attr.data-testid]="TID.quiz.item">
                <span class="no">{{ i + 1 }}.</span>
                @if (it.kind === 'question') {
                  <span class="text"><span dir="auto">{{ it.stemPreview }}</span> <small class="hint">{{ i18n.l(typeLabels[it.type]) }}</small>
                    @if (it.status !== 'active') { <span tuiBadge appearance="warning" size="s">{{ 'learning.quiz.notActive' | transloco }}</span> }</span>
                } @else {
                  <span class="text">{{ 'learning.quiz.poolText' | transloco: { n: it.pool.count, banks: bankNames(it.pool) } }}
                    <small class="hint">{{ 'learning.quiz.candidates' | transloco: { n: it.candidates } }}</small>
                    @if (short(it)) { <span class="short" style="display: block">{{ 'learning.quiz.poolShort' | transloco }}</span> }</span>
                }
                <tui-textfield class="pts" [class.ro]="!canEdit()">
                  <label tuiLabel [for]="'lrn-item-pts-' + i">{{ 'learning.question.points' | transloco }}</label>
                  <input tuiInputNumber [id]="'lrn-item-pts-' + i" [min]="0" [max]="100" [readOnly]="!canEdit()" [ngModel]="it.points" (ngModelChange)="setPoints(i, $event)" />
                </tui-textfield>
                @if (canEdit()) {
                  <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.arrow-up" [disabled]="first" (click)="move(i, -1)">{{ 'learning.outline.up' | transloco }}</button>
                  <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.arrow-down" [disabled]="last" (click)="move(i, 1)">{{ 'learning.outline.down' | transloco }}</button>
                  <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.trash-2" (click)="removeItem(i)">{{ 'common.remove' | transloco }}</button>
                }
              </li>
            } @empty { <li class="hint">{{ 'learning.quiz.noItems' | transloco }}</li> }
          </ol>
          <div class="bar" [hidden]="!canEdit()">
            <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.plus" (click)="addQuestions()" [attr.data-testid]="TID.quiz.addQuestions">{{ 'learning.quiz.addQuestions' | transloco }}</button>
            <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.shuffle" (click)="addPool()" [attr.data-testid]="TID.quiz.addPool">{{ 'learning.quiz.addPool' | transloco }}</button>
          </div>
        </section>

        <fieldset class="card stack ro-set" [disabled]="!canEdit()" [attr.aria-labelledby]="'lrn-quiz-settings'" [attr.data-testid]="TID.quiz.settings">
          <h2 class="field-label" id="lrn-quiz-settings">{{ 'learning.quiz.settings' | transloco }}</h2>
          <div class="form-grid">
            <div class="field">
              <tui-textfield>
                <label tuiLabel for="lrn-quiz-time">{{ 'learning.quiz.timeMin' | transloco }}</label>
                <input tuiInputNumber id="lrn-quiz-time" [min]="0" [max]="240" [ngModel]="s().timeMin" (ngModelChange)="setS({ timeMin: $event === null ? null : +$event })" [attr.data-testid]="TID.quiz.time" />
              </tui-textfield>
              <small class="field-hint">{{ 'learning.quiz.timeHint' | transloco }}</small>
            </div>
            <div class="field">
              <tui-textfield>
                <label tuiLabel for="lrn-quiz-attempts">{{ 'learning.quiz.attempts' | transloco }}</label>
                <input tuiInputNumber id="lrn-quiz-attempts" [min]="1" [max]="10" [ngModel]="s().attempts" (ngModelChange)="setS({ attempts: +$event || 1 })" />
              </tui-textfield>
            </div>
            <div class="field span-2">
              <span class="field-label">{{ 'learning.quiz.from' | transloco }}</span>
              <div class="pair">
                <tui-textfield>
                  <label tuiLabel for="lrn-quiz-from">{{ 'learning.quiz.date' | transloco }}</label>
                  <input tuiInputDate id="lrn-quiz-from" [ngModel]="s().fromDate" (ngModelChange)="setS({ fromDate: $event })" />
                  <tui-calendar *tuiDropdown />
                </tui-textfield>
                <ecms-time-input [ngModel]="s().fromTime" (ngModelChange)="setS({ fromTime: $event ?? '00:00' })" [label]="'learning.quiz.time' | transloco" />
              </div>
            </div>
            <div class="field span-2">
              <span class="field-label">{{ 'learning.quiz.until' | transloco }}</span>
              <div class="pair">
                <tui-textfield>
                  <label tuiLabel for="lrn-quiz-until">{{ 'learning.quiz.date' | transloco }}</label>
                  <input tuiInputDate id="lrn-quiz-until" [ngModel]="s().untilDate" (ngModelChange)="setS({ untilDate: $event })" />
                  <tui-calendar *tuiDropdown />
                </tui-textfield>
                <ecms-time-input [ngModel]="s().untilTime" (ngModelChange)="setS({ untilTime: $event ?? '23:59' })" [label]="'learning.quiz.time' | transloco" />
              </div>
              @if (problem()) { <small class="short">{{ 'learning.quiz.windowOrder' | transloco }}</small> }
            </div>
          </div>
          <div class="field">
            <span class="field-label" id="lrn-quiz-policy">{{ 'learning.quiz.scorePolicy' | transloco }}</span>
            <tui-segmented size="s" aria-labelledby="lrn-quiz-policy" [activeItemIndex]="policies.indexOf(s().scorePolicy)" (activeItemIndexChange)="setS({ scorePolicy: policies[$event]! })">
              @for (p of policies; track p) { <button type="button">{{ 'learning.quiz.policies.' + p | transloco }}</button> }
            </tui-segmented>
          </div>
          <label class="opt"><input tuiSwitch type="checkbox" [ngModel]="s().shuffleItems" (ngModelChange)="setS({ shuffleItems: !!$event })" /><span>{{ 'learning.quiz.shuffleItems' | transloco }}</span></label>
          <label class="opt"><input tuiSwitch type="checkbox" [ngModel]="s().shuffleChoices" (ngModelChange)="setS({ shuffleChoices: !!$event })" /><span>{{ 'learning.quiz.shuffleChoices' | transloco }}<small>{{ 'learning.quiz.shuffleChoicesHint' | transloco }}</small></span></label>
          <label class="opt"><input tuiSwitch type="checkbox" [ngModel]="s().onePerPage" (ngModelChange)="setS({ onePerPage: !!$event })" /><span>{{ 'learning.quiz.onePerPage' | transloco }}</span></label>
          @if (s().onePerPage) {
            <label class="opt"><input tuiSwitch type="checkbox" [ngModel]="s().allowBack" (ngModelChange)="setS({ allowBack: !!$event })" /><span>{{ 'learning.quiz.allowBack' | transloco }}<small>{{ 'learning.quiz.allowBackHint' | transloco }}</small></span></label>
          }
          <fieldset>
            <legend class="field-label">{{ 'learning.quiz.review' | transloco }}</legend>
            @for (r of reviews; track r) {
              <label class="opt"><input tuiRadio type="radio" name="review" [value]="r" [ngModel]="s().review" (ngModelChange)="setS({ review: $event })" [attr.data-testid]="TID.quiz.review + '-' + r" />
                <span>{{ 'learning.quiz.reviews.' + r | transloco }}<small>{{ 'learning.quiz.reviewHints.' + r | transloco }}</small></span></label>
            }
          </fieldset>
          @if (s().review === 'full_after_close') {
            <label class="opt"><input tuiSwitch type="checkbox" [ngModel]="s().showExplanations" (ngModelChange)="setS({ showExplanations: !!$event })" /><span>{{ 'learning.quiz.showExplanations' | transloco }}</span></label>
          }
          <div class="form-grid">
            <tui-textfield>
              <label tuiLabel for="lrn-quiz-pass">{{ 'learning.quiz.passPct' | transloco }}</label>
              <input tuiInputNumber id="lrn-quiz-pass" [min]="0" [max]="100" postfix=" %" [ngModel]="s().passPct" (ngModelChange)="setS({ passPct: $event === null ? null : +$event })" />
            </tui-textfield>
            <div class="field">
              <tui-textfield>
                <label tuiLabel for="lrn-quiz-grace">{{ 'learning.quiz.grace' | transloco }}</label>
                <input tuiInputNumber id="lrn-quiz-grace" [min]="0" [max]="300" [ngModel]="s().graceSec" (ngModelChange)="setS({ graceSec: +$event || 0 })" />
              </tui-textfield>
              <small class="field-hint">{{ 'learning.quiz.graceHint' | transloco }}</small>
            </div>
          </div>
        </fieldset>

        @if (canEdit()) {
        <section class="card stack" [attr.aria-labelledby]="'lrn-quiz-exams'">
          <h2 class="field-label" id="lrn-quiz-exams">{{ 'learning.quiz.exams' | transloco }}</h2>
          <p class="hint">{{ 'learning.quiz.examsHint' | transloco }}</p>
          <ul class="links">
            @for (x of qz.examLinks; track x.examId) { <li>{{ x.groupName }}@if (x.scaleTo) { · {{ 'learning.quiz.scaleTo' | transloco: { n: x.scaleTo } }} }</li> }
          </ul>
          <div class="form-grid">
            <ecms-m2o-autocomplete model="group" [label]="'learning.quiz.examGroup' | transloco" [ngModel]="examGroup()" (ngModelChange)="examGroup.set($event)" />
            <tui-textfield>
              <label tuiLabel for="lrn-quiz-scale">{{ 'learning.quiz.scale' | transloco }}</label>
              <input tuiInputNumber id="lrn-quiz-scale" [min]="1" [max]="1000" [ngModel]="scaleTo()" (ngModelChange)="scaleTo.set($event === null ? null : +$event)" />
            </tui-textfield>
          </div>
          <div><button tuiButton type="button" size="s" appearance="secondary" [disabled]="!examGroup()" (click)="linkExam()">{{ 'learning.quiz.examLink' | transloco }}</button></div>
        </section>
        }
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningQuizPage implements LeavableLearningPage {
  protected readonly TID = LRN_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  private readonly toast = inject(Toast);
  private readonly confirm = inject(ConfirmService);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly injector = inject(Injector);
  private readonly id = Number(inject(ActivatedRoute).snapshot.paramMap.get('id'));
  private readonly auth = inject(AuthService);
  /** authors edit; a grader (quiz:grade only) reads the quiz and goes on to its attempts */
  protected readonly canEdit = computed(() => learningAccess(this.auth.user()).teach);
  protected readonly typeLabels = QUESTION_TYPE_LABELS;
  protected readonly statusOptions = QUIZ_STATUS_OPTIONS;
  protected readonly policies = SCORE_POLICIES;
  protected readonly reviews = REVIEW_MODES;

  protected readonly load = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly quiz = signal<LrnQuizDto | null>(null);
  private readonly banks = signal<LrnBankDto[]>([]);
  private readonly saved = signal('');
  protected readonly d = signal<Draft>({ title: { ar: '', en: '' }, instructions: null, items: [], settings: settingsForm(DEFAULT_QUIZ_SETTINGS) });
  protected readonly s = computed(() => this.d().settings);
  protected readonly busy = signal(false);
  protected readonly publishing = signal(false);
  protected readonly examGroup = signal<number | null>(null);
  protected readonly scaleTo = signal<number | null>(null);
  protected readonly count = computed(() => itemCount(this.d().items));
  protected readonly problem = computed(() => settingsProblem(this.s()));
  protected readonly dirty = computed(() => this.writeJson(this.d()) !== this.saved());
  protected readonly short = poolShort;

  constructor() {
    void this.reload();
  }

  private writeJson(d: Draft): string {
    return JSON.stringify({ title: d.title, instructions: d.instructions, items: itemsInput(d.items), settings: settingsWrite(d.settings) });
  }

  private apply(q: LrnQuizDto): void {
    this.quiz.set(q);
    const d: Draft = { title: { ...q.title }, instructions: q.instructions, items: [...q.items], settings: settingsForm(q.settings) };
    this.d.set(d);
    this.saved.set(this.writeJson(d));
  }

  private async reload(): Promise<void> {
    try {
      const [q, banks] = await Promise.all([this.api.quiz(this.id), this.api.banks()]);
      this.banks.set(banks.filter((b) => !b.archived));
      this.apply(q);
      this.load.set('ready');
    } catch {
      this.load.set('failed');
    }
  }

  protected patch(p: Partial<Draft>): void {
    this.d.update((d) => ({ ...d, ...p }));
  }

  protected setS(p: Partial<SettingsForm>): void {
    this.d.update((d) => ({ ...d, settings: { ...d.settings, ...p } }));
  }

  protected bankNames(pool: LrnQuizPool): string {
    return pool.bankIds.map((id) => this.i18n.l(this.banks().find((b) => b.id === id)?.title) || `#${id}`).join('، ');
  }

  protected setPoints(i: number, v: unknown): void {
    const points = v === null || v === '' ? null : Math.max(0, Math.min(100, Number(v)));
    this.d.update((d) => ({ ...d, items: d.items.map((it, j) => (j === i ? { ...it, points } : it)) }));
  }

  protected move(i: number, step: -1 | 1): void {
    this.d.update((d) => {
      const items = [...d.items];
      const [x] = items.splice(i, 1);
      items.splice(i + step, 0, x!);
      return { ...d, items };
    });
  }

  protected removeItem(i: number): void {
    this.d.update((d) => ({ ...d, items: d.items.filter((_, j) => j !== i) }));
  }

  protected async addQuestions(): Promise<void> {
    const taken = this.d().items.filter((it) => it.kind === 'question').map((it) => (it as { questionId: number }).questionId);
    const ids = await this.dialogs.open<number[], PickQuestionsData>(PickQuestionsDialog, {
      data: { banks: this.banks(), taken }, label: this.i18n.t('learning.quiz.addQuestions'), size: 'l', injector: this.injector,
    });
    if (!ids?.length) return;
    // the rows come from the server after the save; until then a placeholder row per question
    const items: LrnQuizItemDto[] = ids.map((questionId) => ({ kind: 'question', questionId, points: null, type: 'mcq_single', stemPreview: `#${questionId}`, status: 'active' }));
    this.patch({ items: [...this.d().items, ...items] });
    await this.save();
  }

  protected async addPool(): Promise<void> {
    const pool = await this.dialogs.open<LrnQuizPool, PoolData>(PoolDialog, { data: { banks: this.banks() }, label: this.i18n.t('learning.quiz.addPool'), size: 'm', injector: this.injector });
    if (!pool) return;
    this.patch({ items: [...this.d().items, { kind: 'pool', pool, points: null, candidates: 0 }] });
    await this.save();
  }

  async save(): Promise<boolean> {
    const q = this.quiz();
    if (!q || this.busy() || this.problem() || !this.d().title.ar.trim()) return false;
    this.busy.set(true);
    try {
      const d = this.d();
      this.apply(await this.api.saveQuiz(q.id, { rowVersion: q.rowVersion, title: d.title, instructions: d.instructions, items: itemsInput(d.items), settings: settingsWrite(d.settings) }));
      return true;
    } catch (e) {
      this.toast.error(e);
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected async publish(): Promise<void> {
    if (this.dirty() && !(await this.save())) return;
    this.publishing.set(true);
    try {
      this.apply(await this.api.publishQuiz(this.id));
      this.toast.success(this.i18n.t('learning.quiz.published'));
    } catch (e) {
      const err = (e as { error?: { code?: string; details?: { poolIndex?: number; candidates?: number; count?: number } } }).error;
      if (err?.code === 'learn_pool_too_small') this.toast.error({ message: this.i18n.t('learning.quiz.poolTooSmall', { i: (err.details?.poolIndex ?? 0) + 1, n: err.details?.candidates ?? 0, count: err.details?.count ?? 0 }) });
      else this.toast.error(e);
    } finally {
      this.publishing.set(false);
    }
  }

  protected async close(): Promise<void> {
    if (!(await this.confirm.ask({ title: this.i18n.t('learning.quiz.closeTitle'), message: this.i18n.t('learning.quiz.closeMessage'), danger: true }))) return;
    try {
      this.apply(await this.api.closeQuiz(this.id));
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected async linkExam(): Promise<void> {
    const q = this.quiz();
    const g = this.examGroup();
    if (!q || !g) return;
    try {
      const groupIds = [...new Set([...q.examLinks.map((x) => x.groupId), g])];
      this.apply(await this.api.quizExams(q.id, { groupIds, scaleTo: this.scaleTo() }));
      this.examGroup.set(null);
    } catch (e) {
      this.toast.error(e);
    }
  }

  async canLeave(): Promise<boolean> {
    if (!this.dirty()) return true;
    return this.confirm.ask({ title: this.i18n.t('learning.leave.title'), message: this.i18n.t('learning.leave.message'), confirmText: this.i18n.t('learning.leave.confirm'), danger: true });
  }
}
