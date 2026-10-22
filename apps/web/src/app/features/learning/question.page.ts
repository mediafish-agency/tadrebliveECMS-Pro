import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCheckbox, TuiDataList, TuiDropdown, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiRadio, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiInputNumber, TuiSegmented, TuiSelect, TuiSwitch } from '@taiga-ui/kit';
import {
  ANSWER_LETTERS, QUESTION_TYPES, QUESTION_TYPE_LABELS, QUIZ_LIMITS, LRN_TID, type LrnBankDto, type LrnDoc, type LrnDocMedia, type LrnQuestionDto, type QuestionType,
} from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../core/i18n/pipes';
import { PageHeader } from '../../core/ui/page-header';
import { LrnContent } from '../../shared/learning-content/lrn-content';
import { LrnEditor } from '../../shared/learning-editor/lrn-editor';
import { LrnEditorMedia } from '../../shared/learning-editor/lrn-editor-media';
import { ConfirmService } from '../../shared/ui/confirm-dialog';
import { M2oAutocomplete } from '../../shared/ui/m2o-autocomplete';
import { StatusBadge } from '../../shared/ui/status-badge';
import { LearningApi } from './learning-api';
import type { LeavableLearningPage } from './learning-access';
import { QUESTION_STATUS_OPTIONS } from './learning-labels';
import { LEARNING_EDIT_SCOPES } from './learning.scope';
import {
  blankQuestion, newChoice, parseTags, questionForm, questionProblems, questionWrite, removeChoice, toggleCorrect, withType, type QuestionForm,
} from './question-model';
import { LrnBackLink } from './ui/back-link';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

/**
 * OWNER: L-W2. /learning/bank/questions/:id (or `new?bankId=`) — the question editor (docs/PHASE9-LMS-PLAN.md §8.1–§8.2,
 * §9.1): the type; the stem (the content editor: math, chemistry, images); the choices (each a compact editor, «صحيحة»
 * toggles, «ثابتة» for «كل ما سبق», add / remove up to ten); points, the scoring of several answers, difficulty, tags,
 * unit / lesson labels, grade, subject, the bank; the explanation; a live preview as the student sees it; the versions
 * (every save is a new version: running quizzes keep theirs) and «مستخدم في {{n}} اختبار»; retire / activate.
 */
@Component({
  selector: 'ecms-learning-question-page',
  imports: [
    FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiCheckbox, TuiChevron, TuiDataList, TuiDropdown, TuiIcon, TuiInput, TuiInputNumber, TuiLabel,
    TuiLoader, TuiRadio, TuiSegmented, TuiSelect, TuiSwitch, TuiTextfield, AppDatePipe, PageHeader, LrnContent, LrnEditor, M2oAutocomplete, StatusBadge, LrnBackLink,
  ],
  providers: [LEARNING_EDIT_SCOPES, LrnEditorMedia],
  styles: [LRN_FORM_STYLES, `
    .grid { display: grid; grid-template-columns: minmax(0, 1fr) 360px; gap: var(--ecms-space-4); align-items: start; }
    .main, .side { display: flex; flex-direction: column; gap: var(--ecms-space-4); min-inline-size: 0; }
    .side { position: sticky; inset-block-start: 16px; }
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .bar .grow { flex: 1; }
    .choice { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--ecms-space-2) var(--ecms-space-3); padding-block: var(--ecms-space-3); border-block-end: 1px solid var(--ecms-border); }
    .choice:last-of-type { border-block-end: 0; }
    .letter { font-weight: 700; inline-size: 2em; text-align: center; padding-block-start: var(--ecms-space-2); }
    .choice-tools { grid-column: 2; display: flex; flex-wrap: wrap; gap: var(--ecms-space-3); align-items: center; }
    .opt { display: inline-flex; align-items: center; gap: var(--ecms-space-2); font: var(--ecms-font-label); }
    .tf { display: flex; gap: var(--ecms-space-4); }
    .choices-card > .lrn-title { margin-block-end: var(--ecms-space-2); }
    .choices-card > button { margin-block-start: var(--ecms-space-3); }
    .problems { margin: 0; padding-inline-start: 1.2em; color: var(--ecms-warn); font: var(--ecms-font-label); }
    .preview { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .preview .pc { display: flex; gap: var(--ecms-space-2); align-items: flex-start; padding: var(--ecms-space-2) var(--ecms-space-3); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .history { list-style: none; margin: 0; padding: 0; font: var(--ecms-font-label); color: var(--ecms-text-2); }
    @media (max-width: 1099.98px) { .grid { grid-template-columns: minmax(0, 1fr); } .side { position: static; } }
  `],
  template: `
    <div class="page enter" [attr.data-testid]="TID.bank.question">
      <ecms-lrn-back [link]="['/learning/bank']" [label]="'learning.question.back' | transloco" />
      @if (load() === 'loading') {
        <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
      } @else if (load() === 'failed') {
        <div class="notice bad" role="alert"><tui-icon icon="@tui.cloud-off" /><span>{{ 'learning.loadFailed' | transloco }}</span></div>
      } @else {
        <ecms-page-header [title]="(q() ? 'learning.question.editTitle' : 'learning.question.newTitle') | transloco" [pinnable]="false" />
        <div class="card bar">
          @if (q(); as qq) {
            <ecms-status-badge [value]="qq.status" [options]="statusOptions" />
            <span class="hint">{{ 'learning.question.version' | transloco: { n: qq.current.versionNo } }} · {{ 'learning.question.usedBy' | transloco: { n: qq.usedBy } }}</span>
          }
          <span class="grow"></span>
          @if (q()?.status === 'active') {
            <button tuiButton type="button" size="s" appearance="secondary" (click)="setStatus('retire')">{{ 'learning.question.retire' | transloco }}</button>
          } @else if (q()) {
            <button tuiButton type="button" size="s" appearance="secondary" (click)="setStatus('activate')">{{ 'learning.question.activate' | transloco }}</button>
          }
          <button tuiButton type="button" size="s" appearance="accent" [loading]="busy()" [disabled]="problems().length > 0 || !dirty()" (click)="save()" [attr.data-testid]="TID.bank.questionSave">
            {{ 'common.save' | transloco }}
          </button>
        </div>
        @if (problems().length && touched()) {
          <div class="notice warn" role="status"><tui-icon icon="@tui.circle-alert" />
            <ul class="problems">@for (p of problems(); track p) { <li>{{ 'learning.question.problems.' + p | transloco }}</li> }</ul>
          </div>
        }
        <div class="grid">
          <div class="main">
            <section class="card stack">
              <span class="field-label" id="lrn-q-type">{{ 'learning.question.type' | transloco }}</span>
              <div class="lrn-scroll">
                <tui-segmented size="s" class="lrn-seg wide col-sm" aria-labelledby="lrn-q-type" [activeItemIndex]="types.indexOf(f().type)" (activeItemIndexChange)="setType(types[$event]!)">
                  @for (t of types; track t) { <button type="button" [attr.data-testid]="TID.bank.questionType + '-' + t">{{ i18n.l(typeLabels[t]) }}</button> }
                </tui-segmented>
              </div>
              <span class="field-label">{{ 'learning.question.stem' | transloco }}</span>
              <ecms-lrn-editor kind="stem" [value]="f().stem" (valueChange)="patch({ stem: $event ?? f().stem })" [docMedia]="media()" [label]="'learning.question.stem' | transloco"
                               [testId]="TID.bank.questionStem" />
            </section>

            <section class="card choices-card" [attr.aria-label]="'learning.question.choices' | transloco">
              <h2 class="lrn-title">{{ (f().type === 'true_false' ? 'learning.question.tfAnswer' : 'learning.question.choices') | transloco }}</h2>
              @if (f().type === 'true_false') {
                <div class="tf" role="radiogroup" [attr.aria-label]="'learning.question.tfAnswer' | transloco">
                  <label class="opt"><input tuiRadio type="radio" name="tf" [value]="true" [ngModel]="f().value" (ngModelChange)="patch({ value: true })" [attr.data-testid]="TID.bank.questionTf + '-true'" />{{ 'learning.question.true' | transloco }}</label>
                  <label class="opt"><input tuiRadio type="radio" name="tf" [value]="false" [ngModel]="f().value" (ngModelChange)="patch({ value: false })" [attr.data-testid]="TID.bank.questionTf + '-false'" />{{ 'learning.question.false' | transloco }}</label>
                </div>
              } @else {
                @for (c of f().choices; track c.id; let i = $index) {
                  <div class="choice" [attr.data-testid]="TID.bank.questionChoice">
                    <span class="letter" aria-hidden="true">{{ letter(i) }}</span>
                    <ecms-lrn-editor kind="choice" toolbar="compact" [value]="c.doc" (valueChange)="setChoice(c.id, $event)" [docMedia]="media()"
                                     [label]="'learning.question.choiceN' | transloco: { n: letter(i) }" />
                    <div class="choice-tools">
                      <label class="opt">
                        @if (f().type === 'mcq_single') {
                          <input tuiRadio type="radio" name="correct" [value]="c.id" [ngModel]="f().correct[0]" (ngModelChange)="correct(c.id)" [attr.data-testid]="TID.bank.questionCorrect" />
                        } @else {
                          <input tuiCheckbox type="checkbox" [ngModel]="f().correct.includes(c.id)" (ngModelChange)="correct(c.id)" [attr.data-testid]="TID.bank.questionCorrect" />
                        }
                        {{ 'learning.question.correct' | transloco }}
                      </label>
                      <label class="opt">
                        <input tuiSwitch type="checkbox" size="s" [ngModel]="c.pinned" (ngModelChange)="pin(c.id, !!$event)" />
                        {{ 'learning.question.pinned' | transloco }}
                      </label>
                      <button tuiButton type="button" size="xs" appearance="flat" iconStart="@tui.trash-2" [disabled]="f().choices.length <= minChoices" (click)="remove(c.id)">
                        {{ 'learning.question.removeChoice' | transloco }}
                      </button>
                    </div>
                  </div>
                }
                @if (f().choices.length < maxChoices) {
                  <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.plus" (click)="addChoice()" [attr.data-testid]="TID.bank.questionAddChoice">
                    {{ 'learning.question.addChoice' | transloco }}
                  </button>
                }
              }
            </section>

            <section class="card stack">
              <h2 class="lrn-title">{{ 'learning.question.explanation' | transloco }}</h2>
              <ecms-lrn-editor kind="explanation" [value]="f().explanation" (valueChange)="patch({ explanation: $event })" [docMedia]="media()"
                               [label]="'learning.question.explanation' | transloco" [placeholder]="'learning.question.explanationHint' | transloco" />
            </section>
          </div>

          <aside class="side">
            <section class="card stack">
              <tui-textfield tuiChevron [stringify]="bankLabel">
                <label tuiLabel for="lrn-q-bank">{{ 'learning.question.bank' | transloco }}</label>
                <input tuiSelect id="lrn-q-bank" [ngModel]="f().bankId" (ngModelChange)="patch({ bankId: $event })" [attr.data-testid]="TID.bank.questionBank" />
                <tui-data-list *tuiDropdown>@for (b of banks(); track b.id) { <button tuiOption type="button" [value]="b.id">{{ i18n.l(b.title) }}</button> }</tui-data-list>
              </tui-textfield>
              <tui-textfield>
                <label tuiLabel for="lrn-q-points">{{ 'learning.question.points' | transloco }}</label>
                <input tuiInputNumber id="lrn-q-points" [min]="0" [max]="maxPoints" [ngModel]="f().points" (ngModelChange)="patch({ points: +$event })" [attr.data-testid]="TID.bank.questionPoints" />
              </tui-textfield>
              @if (f().type === 'mcq_multi') {
                <div class="field">
                  <span class="field-label" id="lrn-q-scoring">{{ 'learning.question.scoring' | transloco }}</span>
                  <tui-segmented size="s" class="lrn-seg" aria-labelledby="lrn-q-scoring" [activeItemIndex]="f().scoring === 'proportional' ? 1 : 0" (activeItemIndexChange)="patch({ scoring: $event ? 'proportional' : 'all_or_nothing' })">
                    <button type="button">{{ 'learning.question.allOrNothing' | transloco }}</button>
                    <button type="button">{{ 'learning.question.proportional' | transloco }}</button>
                  </tui-segmented>
                </div>
              }
              <div class="field">
                <span class="field-label" id="lrn-q-diff">{{ 'learning.question.difficulty' | transloco }}</span>
                <tui-segmented size="s" class="lrn-seg" aria-labelledby="lrn-q-diff" [activeItemIndex]="f().difficulty ?? 0" (activeItemIndexChange)="patch({ difficulty: $event || null })">
                  <button type="button">—</button>
                  @for (d of difficulties; track d) { <button type="button">{{ d }}</button> }
                </tui-segmented>
              </div>
              <tui-textfield>
                <label tuiLabel for="lrn-q-tags">{{ 'learning.question.tags' | transloco }}</label>
                <input tuiInput id="lrn-q-tags" dir="auto" [ngModel]="tagsText()" (ngModelChange)="patch({ tags: parse($event) })" />
              </tui-textfield>
              <tui-textfield>
                <label tuiLabel for="lrn-q-unit">{{ 'learning.question.unitLabel' | transloco }}</label>
                <input tuiInput id="lrn-q-unit" dir="auto" [maxLength]="labelMax" [ngModel]="f().unitLabel" (ngModelChange)="patch({ unitLabel: $event })" />
              </tui-textfield>
              <tui-textfield>
                <label tuiLabel for="lrn-q-lesson">{{ 'learning.question.lessonLabel' | transloco }}</label>
                <input tuiInput id="lrn-q-lesson" dir="auto" [maxLength]="labelMax" [ngModel]="f().lessonLabel" (ngModelChange)="patch({ lessonLabel: $event })" />
              </tui-textfield>
              <ecms-m2o-autocomplete model="grade" [label]="'learning.course.grade' | transloco" [ngModel]="f().gradeId" (ngModelChange)="patch({ gradeId: $event })" />
              <ecms-m2o-autocomplete model="subject" [label]="'learning.course.subject' | transloco" [ngModel]="f().subjectId" (ngModelChange)="patch({ subjectId: $event })" />
            </section>

            <section class="card preview" [attr.aria-label]="'learning.question.preview' | transloco">
              <h2 class="lrn-title">{{ 'learning.question.preview' | transloco }}</h2>
              <ecms-lrn-content [doc]="f().stem" [docMedia]="media()" [compact]="true" />
              @if (f().type === 'true_false') {
                <div class="pc">{{ 'learning.question.true' | transloco }}</div><div class="pc">{{ 'learning.question.false' | transloco }}</div>
              } @else {
                @for (c of f().choices; track c.id; let i = $index) {
                  <div class="pc"><strong>{{ letter(i) }})</strong><ecms-lrn-content [doc]="c.doc" [docMedia]="media()" [compact]="true" /></div>
                }
              }
            </section>

            @if (q(); as qq) {
              <section class="card stack">
                <h2 class="lrn-title">{{ 'learning.question.history' | transloco }}</h2>
                <ul class="history">@for (h of qq.history; track h.id) { <li>{{ 'learning.question.version' | transloco: { n: h.versionNo } }} · {{ h.createdAt | appDate: 'datetime' }}</li> }</ul>
              </section>
            }
          </aside>
        </div>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningQuestionPage implements LeavableLearningPage {
  protected readonly TID = LRN_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  private readonly toast = inject(Toast);
  private readonly confirm = inject(ConfirmService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly editorMedia = inject(LrnEditorMedia);
  protected readonly types = QUESTION_TYPES;
  protected readonly typeLabels = QUESTION_TYPE_LABELS;
  protected readonly statusOptions = QUESTION_STATUS_OPTIONS;
  protected readonly difficulties = [1, 2, 3, 4, 5];
  protected readonly minChoices = QUIZ_LIMITS.choicesMin;
  protected readonly maxChoices = QUIZ_LIMITS.choicesMax;
  protected readonly maxPoints = QUIZ_LIMITS.pointsMax;
  protected readonly labelMax = QUIZ_LIMITS.labelMax;

  private readonly idParam = this.route.snapshot.paramMap.get('id');
  protected readonly load = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly q = signal<LrnQuestionDto | null>(null);
  protected readonly banks = signal<LrnBankDto[]>([]);
  private readonly saved = signal('');
  protected readonly f = signal<QuestionForm>(blankQuestion(Number(this.route.snapshot.queryParamMap.get('bankId')) || null));
  protected readonly busy = signal(false);
  protected readonly touched = signal(false);
  protected readonly problems = computed(() => questionProblems(this.f()));
  protected readonly dirty = computed(() => JSON.stringify(questionWrite({ ...this.f(), bankId: this.f().bankId ?? 0 })) !== this.saved());
  protected readonly tagsText = computed(() => this.f().tags.join('، '));
  protected readonly media = computed<LrnDocMedia>(() => ({ ...(this.q()?.docMedia ?? {}), ...this.editorMedia.all() }));

  protected readonly bankLabel = (id: number | null): string => this.i18n.l(this.banks().find((b) => b.id === id)?.title);
  protected readonly parse = parseTags;

  constructor() {
    void this.init();
  }

  private async init(): Promise<void> {
    try {
      this.banks.set(await this.api.banks());
      if (this.idParam && this.idParam !== 'new') this.apply(await this.api.question(Number(this.idParam)));
      else {
        if (!this.f().bankId && this.banks().length === 1) this.patch({ bankId: this.banks()[0]!.id });
        this.saved.set(JSON.stringify(questionWrite({ ...this.f(), bankId: this.f().bankId ?? 0 })));
      }
      this.load.set('ready');
    } catch {
      this.load.set('failed');
    }
  }

  private apply(q: LrnQuestionDto): void {
    this.q.set(q);
    const form = questionForm(q);
    this.f.set(form);
    this.saved.set(JSON.stringify(questionWrite(form)));
  }

  protected letter(i: number): string {
    return ANSWER_LETTERS[this.i18n.lang()][i] ?? String(i + 1);
  }

  protected patch(p: Partial<QuestionForm>): void {
    this.f.update((f) => ({ ...f, ...p }));
  }

  protected setType(t: QuestionType): void {
    this.f.update((f) => withType(f, t));
  }

  protected setChoice(id: string, doc: LrnDoc | null): void {
    if (!doc) return;
    this.f.update((f) => ({ ...f, choices: f.choices.map((c) => (c.id === id ? { ...c, doc } : c)) }));
  }

  protected correct(id: string): void {
    this.f.update((f) => toggleCorrect(f, id));
  }

  protected pin(id: string, pinned: boolean): void {
    this.f.update((f) => ({ ...f, choices: f.choices.map((c) => (c.id === id ? { ...c, pinned } : c)) }));
  }

  protected remove(id: string): void {
    this.f.update((f) => removeChoice(f, id));
  }

  protected addChoice(): void {
    const c = newChoice(this.f().choices);
    if (c) this.f.update((f) => ({ ...f, choices: [...f.choices, c] }));
  }

  async save(): Promise<boolean> {
    this.touched.set(true);
    if (this.problems().length || this.busy()) return false;
    this.busy.set(true);
    try {
      const w = questionWrite(this.f());
      const r = this.q() ? await this.api.saveQuestion(this.q()!.id, w) : await this.api.createQuestion(w);
      this.apply(r.question);
      if (r.duplicateOf) this.toast.info(this.i18n.t('learning.question.duplicate', { id: r.duplicateOf }));
      else this.toast.success(this.i18n.t('learning.question.saved'));
      if (!this.idParam || this.idParam === 'new') await this.router.navigate(['/learning/bank/questions', r.question.id], { replaceUrl: true });
      return true;
    } catch (e) {
      this.toast.error(e);
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected async setStatus(action: 'retire' | 'activate'): Promise<void> {
    const q = this.q();
    if (!q) return;
    try {
      const r = await this.api.questionAction(q.id, action);
      this.q.set(r);
    } catch (e) {
      this.toast.error(e);
    }
  }

  async canLeave(): Promise<boolean> {
    if (!this.dirty()) return true;
    return this.confirm.ask({ title: this.i18n.t('learning.leave.title'), message: this.i18n.t('learning.leave.message'), confirmText: this.i18n.t('learning.leave.confirm'), danger: true });
  }
}
