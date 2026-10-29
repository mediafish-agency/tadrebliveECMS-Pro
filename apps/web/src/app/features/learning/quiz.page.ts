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
import { I18nService } from '@ecms/client/i18n/i18n.service';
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
import { LRN_Q2_TID } from './quiz2-tids';
import { LrnBackLink } from './ui/back-link';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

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
    TuiLoader, TuiRadio, TuiSegmented, TuiSwitch, TuiTextfield, PageHeader, LrnEditor, BilingualText, M2oAutocomplete, StatusBadge, TimeInput, LrnBackLink,
  ],
  providers: [LEARNING_EDIT_SCOPES, LrnEditorMedia],
  styles: [LRN_FORM_STYLES, `
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .bar .meta { margin-inline-end: auto; display: flex; flex-wrap: wrap; align-items: center; gap: 4px var(--ecms-space-3); color: var(--ecms-text-2); font: var(--ecms-font-label); }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .items { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .item { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-3); padding: var(--ecms-space-2) var(--ecms-space-3); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .item .no { flex: none; min-inline-size: 1.5em; font-weight: 700; color: var(--ecms-text-2); }
    .item .text { flex: 1 1 220px; min-inline-size: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; overflow-wrap: anywhere; }
    .item .tools { display: flex; align-items: center; gap: var(--ecms-space-1); margin-inline-start: auto; }
    .item .pts { inline-size: 120px; flex: none; }
    .short { color: var(--ecms-bad); font: var(--ecms-font-caption); }
    .empty { padding: var(--ecms-space-2) 0; }
    .group { display: flex; flex-direction: column; gap: var(--ecms-space-3); padding-block-start: var(--ecms-space-4); border-block-start: 1px solid var(--ecms-border); }
    .group:first-of-type { padding-block-start: 0; border-block-start: 0; }
    .dt { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 180px); gap: var(--ecms-space-2); }
    .dt > :only-child { grid-column: 1 / -1; }
    .links { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
    .danger[data-appearance='secondary-destructive'] { color: var(--ecms-bad); }
    .settings { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    fieldset.ro-set { border: 0; padding: 0; margin: 0; min-inline-size: 0; display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .help { padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); font: var(--ecms-font-label); }
    .help summary { cursor: pointer; font-weight: 600; }
    .help ul { margin: var(--ecms-space-2) 0 0; padding-inline-start: 1.2em; display: flex; flex-direction: column; gap: var(--ecms-space-2); line-height: 1.7; }
    @media (max-width: 599.98px) {
      .dt { grid-template-columns: minmax(0, 1fr); }
      .bar .actions { inline-size: 100%; }
      .item .pts { flex: 1 1 120px; }
    }
  `],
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
          <span class="actions">
            <a tuiButton size="s" appearance="flat" iconStart="@tui.users" [routerLink]="['/learning/quizzes', qz.id, 'attempts']" [attr.data-testid]="TID.quiz.attemptsLink">{{ 'learning.quizzes.attemptsLink' | transloco }}</a>
            @if (qz.publication) {
              <a tuiButton size="s" appearance="flat" iconStart="@tui.clipboard-check" [routerLink]="['/learning/grading']" [queryParams]="{ quizId: qz.id }" [attr.data-testid]="Q2.quiz.gradingLink">{{ 'learning.grading.link' | transloco }}</a>
              <a tuiButton size="s" appearance="flat" iconStart="@tui.chart-column" [routerLink]="['/learning/quizzes', qz.id, 'analysis']" [attr.data-testid]="Q2.quiz.analysisLink">{{ 'learning.analysis.link' | transloco }}</a>
            }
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
          </span>
        </div>

        @if (qz.status === 'closed' && canEdit()) {
          <div class="notice warn" role="note" [attr.data-testid]="Q2.quiz.warnRepublish"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'learning.quiz.warnings.republish' | transloco }}</span></div>
        }
        <section class="card stack">
          <ecms-bilingual-text [label]="'learning.quiz.title' | transloco" [value]="d().title" [max]="200" [required]="true" path="quiz.title" [readonly]="!canEdit()"
                               [missing]="{ ar: !d().title.ar.trim(), en: false }" [testId]="TID.quiz.title" (valueChange)="patch({ title: $event })" />
          <div class="field">
            <span class="field-label">{{ 'learning.quiz.instructions' | transloco }}</span>
            <ecms-lrn-editor kind="instructions" [readonly]="!canEdit()" [value]="d().instructions" (valueChange)="patch({ instructions: $event })" [docMedia]="qz.docMedia"
                             [label]="'learning.quiz.instructions' | transloco" [placeholder]="'learning.quiz.instructionsHint' | transloco" />
          </div>
        </section>

        <section class="card stack" [attr.aria-labelledby]="'lrn-quiz-items'">
          <h2 class="lrn-title" id="lrn-quiz-items">{{ 'learning.quiz.items' | transloco: { n: count() } }}</h2>
          <ol class="items">
            @for (it of d().items; track $index; let i = $index; let first = $first; let last = $last) {
              <li class="item" [attr.data-testid]="TID.quiz.item">
                <span class="no">{{ i + 1 }}.</span>
                @if (it.kind === 'question') {
                  <span class="text">
                    <span dir="auto">{{ it.stemPreview }}</span>
                    <span class="hint">{{ i18n.l(typeLabels[it.type]) }}</span>
                    @if (it.status !== 'active') { <span tuiBadge appearance="warning" size="s">{{ 'learning.quiz.notActive' | transloco }}</span> }
                  </span>
                } @else {
                  <span class="text">
                    <span>{{ 'learning.quiz.poolText' | transloco: { n: it.pool.count, banks: bankNames(it.pool) } }}</span>
                    <span class="hint">{{ 'learning.quiz.candidates' | transloco: { n: it.candidates } }}</span>
                    @if (short(it)) { <span class="short">{{ 'learning.quiz.poolShort' | transloco }}</span> }
                  </span>
                }
                <span class="tools">
                  <tui-textfield class="pts" [class.ro]="!canEdit()">
                    <label tuiLabel [for]="'lrn-item-pts-' + i">{{ 'learning.question.points' | transloco }}</label>
                    <input tuiInputNumber [id]="'lrn-item-pts-' + i" [min]="0" [max]="100" [readOnly]="!canEdit()" [ngModel]="it.points" (ngModelChange)="setPoints(i, $event)" />
                  </tui-textfield>
                  @if (canEdit()) {
                    <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.arrow-up" [disabled]="first" (click)="move(i, -1)">{{ 'learning.outline.up' | transloco }}</button>
                    <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.arrow-down" [disabled]="last" (click)="move(i, 1)">{{ 'learning.outline.down' | transloco }}</button>
                    <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.trash-2" (click)="removeItem(i)">{{ 'common.remove' | transloco }}</button>
                  }
                </span>
              </li>
            } @empty { <li class="hint empty">{{ 'learning.quiz.noItems' | transloco }}</li> }
          </ol>
          <div class="bar" [hidden]="!canEdit()">
            <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.plus" (click)="addQuestions()" [attr.data-testid]="TID.quiz.addQuestions">{{ 'learning.quiz.addQuestions' | transloco }}</button>
            <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.shuffle" (click)="addPool()" [attr.data-testid]="TID.quiz.addPool">{{ 'learning.quiz.addPool' | transloco }}</button>
          </div>
        </section>

        <section class="card settings" [attr.aria-labelledby]="'lrn-quiz-settings'" [attr.data-testid]="TID.quiz.settings">
          <h2 class="lrn-title" id="lrn-quiz-settings">{{ 'learning.quiz.settings' | transloco }}</h2>
          <fieldset class="ro-set" [disabled]="!canEdit()">
            <!-- the time and the attempts: four numbers, each with its hint -->
            <div class="group" role="group" aria-labelledby="lrn-quiz-g-timing">
              <h3 class="lrn-sub" id="lrn-quiz-g-timing">{{ 'learning.quiz.groups.timing' | transloco }}</h3>
              <div class="form-grid">
                <div class="field">
                  <tui-textfield>
                    <label tuiLabel for="lrn-quiz-time">{{ 'learning.quiz.timeMin' | transloco }}</label>
                    <input tuiInputNumber id="lrn-quiz-time" [min]="0" [max]="240" [ngModel]="s().timeMin" (ngModelChange)="setS({ timeMin: $event === null ? null : +$event })"
                           aria-describedby="lrn-quiz-time-hint" [attr.data-testid]="TID.quiz.time" />
                  </tui-textfield>
                  <small class="field-hint" id="lrn-quiz-time-hint">{{ 'learning.quiz.timeHint' | transloco }}</small>
                </div>
                <div class="field">
                  <tui-textfield>
                    <label tuiLabel for="lrn-quiz-attempts">{{ 'learning.quiz.attempts' | transloco }}</label>
                    <input tuiInputNumber id="lrn-quiz-attempts" [min]="1" [max]="10" [ngModel]="s().attempts" (ngModelChange)="setS({ attempts: +$event || 1 })"
                           aria-describedby="lrn-quiz-attempts-hint" />
                  </tui-textfield>
                  <small class="field-hint" id="lrn-quiz-attempts-hint">{{ 'learning.quiz.attemptsHint' | transloco }}</small>
                </div>
                <div class="field">
                  <tui-textfield>
                    <label tuiLabel for="lrn-quiz-grace">{{ 'learning.quiz.grace' | transloco }}</label>
                    <input tuiInputNumber id="lrn-quiz-grace" [min]="0" [max]="300" [ngModel]="s().graceSec" (ngModelChange)="setS({ graceSec: +$event || 0 })"
                           aria-describedby="lrn-quiz-grace-hint" />
                  </tui-textfield>
                  <small class="field-hint" id="lrn-quiz-grace-hint">{{ 'learning.quiz.graceHint' | transloco }}</small>
                </div>
                <div class="field">
                  <tui-textfield>
                    <label tuiLabel for="lrn-quiz-pass">{{ 'learning.quiz.passPct' | transloco }}</label>
                    <input tuiInputNumber id="lrn-quiz-pass" [min]="0" [max]="100" postfix=" %" [ngModel]="s().passPct" (ngModelChange)="setS({ passPct: $event === null ? null : +$event })"
                           aria-describedby="lrn-quiz-pass-hint" />
                  </tui-textfield>
                  <small class="field-hint" id="lrn-quiz-pass-hint">{{ 'learning.quiz.passPctHint' | transloco }}</small>
                </div>
                <div class="field span-2">
                  <span class="field-label" id="lrn-quiz-policy">{{ 'learning.quiz.scorePolicy' | transloco }}</span>
                  <tui-segmented size="s" class="lrn-seg fill" aria-labelledby="lrn-quiz-policy" aria-describedby="lrn-quiz-policy-hint" [disabled]="!canEdit() || s().attempts <= 1"
                                 [activeItemIndex]="policies.indexOf(s().scorePolicy)" (activeItemIndexChange)="setS({ scorePolicy: policies[$event]! })">
                    @for (p of policies; track p) { <button type="button">{{ 'learning.quiz.policies.' + p | transloco }}</button> }
                  </tui-segmented>
                  <small class="field-hint" id="lrn-quiz-policy-hint">{{ (s().attempts <= 1 ? 'learning.quiz.scorePolicyOne' : 'learning.quiz.scorePolicyHint') | transloco }}</small>
                </div>
              </div>
            </div>

            <!-- when the quiz opens and closes: a date, then its time (no time is shown before a date) -->
            <div class="group" role="group" aria-labelledby="lrn-quiz-g-window">
              <h3 class="lrn-sub" id="lrn-quiz-g-window">{{ 'learning.quiz.groups.window' | transloco }}</h3>
              <div class="form-grid">
                <fieldset class="lrn-set" aria-describedby="lrn-quiz-from-hint">
                  <legend class="field-label">{{ 'learning.quiz.from' | transloco }}</legend>
                  <div class="dt">
                    <tui-textfield [tuiTextfieldCleaner]="true">
                      <label tuiLabel for="lrn-quiz-from">{{ 'learning.quiz.date' | transloco }}</label>
                      <input tuiInputDate id="lrn-quiz-from" [ngModel]="s().fromDate" (ngModelChange)="setWindow('from', $event)" />
                      <tui-calendar *tuiDropdown />
                    </tui-textfield>
                    <!-- the time belongs to a date: none is shown (nor a default «12:00 ص») before one is picked -->
                    @if (s().fromDate) {
                      <ecms-time-input [ngModel]="s().fromTime" [disabled]="!canEdit()" (ngModelChange)="setS({ fromTime: $event ?? '00:00' })" [label]="'learning.quiz.time' | transloco" />
                    }
                  </div>
                  <small class="field-hint" id="lrn-quiz-from-hint">{{ (s().fromDate ? 'learning.quiz.fromSet' : 'learning.quiz.fromHint') | transloco }}</small>
                </fieldset>
                <fieldset class="lrn-set" aria-describedby="lrn-quiz-until-hint">
                  <legend class="field-label">{{ 'learning.quiz.until' | transloco }}</legend>
                  <div class="dt">
                    <tui-textfield [tuiTextfieldCleaner]="true" [invalid]="!!problem()">
                      <label tuiLabel for="lrn-quiz-until">{{ 'learning.quiz.date' | transloco }}</label>
                      <input tuiInputDate id="lrn-quiz-until" [ngModel]="s().untilDate" (ngModelChange)="setWindow('until', $event)" />
                      <tui-calendar *tuiDropdown />
                    </tui-textfield>
                    @if (s().untilDate) {
                      <ecms-time-input [ngModel]="s().untilTime" [disabled]="!canEdit()" (ngModelChange)="setS({ untilTime: $event ?? '23:59' })" [label]="'learning.quiz.time' | transloco" />
                    }
                  </div>
                  @if (problem()) {
                    <small class="short" role="alert" id="lrn-quiz-until-hint">{{ 'learning.quiz.windowOrder' | transloco }}</small>
                  } @else {
                    <small class="field-hint" id="lrn-quiz-until-hint">{{ (s().untilDate ? 'learning.quiz.untilSet' : 'learning.quiz.untilHint') | transloco }}</small>
                  }
                </fieldset>
              </div>
            </div>

            <!-- how the questions are shown -->
            <div class="group" role="group" aria-labelledby="lrn-quiz-g-display">
              <h3 class="lrn-sub" id="lrn-quiz-g-display">{{ 'learning.quiz.groups.display' | transloco }}</h3>
              <div class="lrn-toggles">
                <label class="lrn-toggle">
                  <input tuiSwitch type="checkbox" [ngModel]="s().shuffleItems" (ngModelChange)="setS({ shuffleItems: !!$event })" />
                  <span class="lrn-text"><span class="lrn-label">{{ 'learning.quiz.shuffleItems' | transloco }}</span>
                    <span class="lrn-hint">{{ 'learning.quiz.shuffleItemsHint' | transloco }}</span></span>
                </label>
                <label class="lrn-toggle">
                  <input tuiSwitch type="checkbox" [ngModel]="s().shuffleChoices" (ngModelChange)="setS({ shuffleChoices: !!$event })" />
                  <span class="lrn-text"><span class="lrn-label">{{ 'learning.quiz.shuffleChoices' | transloco }}</span>
                    <span class="lrn-hint">{{ 'learning.quiz.shuffleChoicesHint' | transloco }}</span></span>
                </label>
                <label class="lrn-toggle">
                  <input tuiSwitch type="checkbox" [ngModel]="s().onePerPage" (ngModelChange)="setS({ onePerPage: !!$event })" />
                  <span class="lrn-text"><span class="lrn-label">{{ 'learning.quiz.onePerPage' | transloco }}</span>
                    <span class="lrn-hint">{{ 'learning.quiz.onePerPageHint' | transloco }}</span></span>
                </label>
                <!-- going back is a choice of one-per-page only: off, the switch says why -->
                <label class="lrn-toggle">
                  <input tuiSwitch type="checkbox" [ngModel]="s().onePerPage ? s().allowBack : true" [disabled]="!canEdit() || !s().onePerPage"
                         (ngModelChange)="setS({ allowBack: !!$event })" />
                  <span class="lrn-text"><span class="lrn-label">{{ 'learning.quiz.allowBack' | transloco }}</span>
                    <span class="lrn-hint">{{ (s().onePerPage ? 'learning.quiz.allowBackHint' : 'learning.quiz.allowBackNeeds') | transloco }}</span></span>
                </label>
              </div>
            </div>

            <!-- what the student sees after submitting -->
            <div class="group">
              <fieldset class="lrn-set">
                <legend class="lrn-sub">{{ 'learning.quiz.review' | transloco }}</legend>
                <div class="lrn-choices" role="radiogroup" [attr.aria-label]="'learning.quiz.review' | transloco">
                  @for (r of reviews; track r) {
                    <label class="lrn-choice" [class.on]="s().review === r">
                      <input tuiRadio type="radio" name="review" [value]="r" [ngModel]="s().review" (ngModelChange)="setS({ review: $event })" [attr.data-testid]="TID.quiz.review + '-' + r" />
                      <span class="lrn-text"><span class="lrn-label">{{ 'learning.quiz.reviews.' + r | transloco }}</span>
                        <span class="lrn-hint">{{ 'learning.quiz.reviewHints.' + r | transloco }}</span></span>
                    </label>
                  }
                </div>
              </fieldset>
              @if (s().review === 'answers_after_submit' && s().attempts > 1) {
                <div class="notice warn" role="note" [attr.data-testid]="Q2.quiz.warnReview"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'learning.quiz.warnings.reviewAttempts' | transloco }}</span></div>
              }
              <!-- the explanations come with the full review only: otherwise the switch says why -->
              <label class="lrn-toggle">
                <input tuiSwitch type="checkbox" [ngModel]="s().review === 'full_after_close' && s().showExplanations" [disabled]="!canEdit() || s().review !== 'full_after_close'"
                       (ngModelChange)="setS({ showExplanations: !!$event })" />
                <span class="lrn-text"><span class="lrn-label">{{ 'learning.quiz.showExplanations' | transloco }}</span>
                  <span class="lrn-hint">{{ (s().review === 'full_after_close' ? 'learning.quiz.showExplanationsHint' : 'learning.quiz.showExplanationsNeeds') | transloco }}</span></span>
              </label>
              <details class="help" [attr.data-testid]="Q2.quiz.help">
                <summary>{{ 'learning.quiz.help.title' | transloco }}</summary>
                <ul>
                  <li>{{ 'learning.quiz.help.reviewAttempts' | transloco }}</li>
                  <li>{{ 'learning.quiz.help.republish' | transloco }}</li>
                  <li>{{ 'learning.quiz.help.fullAfterClose' | transloco }}</li>
                </ul>
              </details>
            </div>
          </fieldset>
        </section>

        @if (canEdit()) {
        <section class="card stack" [attr.aria-labelledby]="'lrn-quiz-exams'" [attr.data-testid]="TID.quiz.exams">
          <div class="lrn-head">
            <h2 class="lrn-title" id="lrn-quiz-exams">{{ 'learning.quiz.exams' | transloco }}</h2>
            <p class="hint">{{ 'learning.quiz.examsHint' | transloco }}</p>
          </div>
          @if (qz.examLinks.length) {
            <ul class="links">
              @for (x of qz.examLinks; track x.examId) { <li>{{ x.groupName }}@if (x.scaleTo) { · {{ 'learning.quiz.scaleTo' | transloco: { n: x.scaleTo } }} }</li> }
            </ul>
          }
          <div class="form-grid">
            <ecms-m2o-autocomplete model="group" [label]="'learning.quiz.examGroup' | transloco" [ngModel]="examGroup()" (ngModelChange)="examGroup.set($event)" />
            <tui-textfield>
              <label tuiLabel for="lrn-quiz-scale">{{ 'learning.quiz.scale' | transloco }}</label>
              <input tuiInputNumber id="lrn-quiz-scale" [min]="1" [max]="1000" [ngModel]="scaleTo()" (ngModelChange)="scaleTo.set($event === null ? null : +$event)" />
            </tui-textfield>
          </div>
          <div><button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.link" [disabled]="!examGroup()" (click)="linkExam()">{{ 'learning.quiz.examLink' | transloco }}</button></div>
        </section>
        }
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningQuizPage implements LeavableLearningPage {
  protected readonly TID = LRN_TID;
  protected readonly Q2 = LRN_Q2_TID;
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

  /** A bound's date; cleared, its time goes back to the day's default (the start or the end of the day). */
  protected setWindow(bound: 'from' | 'until', date: string | null): void {
    if (bound === 'from') this.setS(date ? { fromDate: date } : { fromDate: null, fromTime: '00:00' });
    else this.setS(date ? { untilDate: date } : { untilDate: null, untilTime: '23:59' });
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
    // item 5: a closed quiz published again opens new attempts to students who may have seen the review's key
    if (this.quiz()?.status === 'closed' && !(await this.confirm.ask({
      title: this.i18n.t('learning.quiz.warnings.republishTitle'), message: this.i18n.t('learning.quiz.warnings.republish'),
      confirmText: this.i18n.t('learning.quiz.warnings.republishConfirm'), danger: true,
    }))) return;
    if (this.dirty() && !(await this.save())) return;
    this.publishing.set(true);
    try {
      this.apply(await this.api.publishQuiz(this.id));
      this.toast.success(this.i18n.t('learning.quiz.published'));
    } catch (e) {
      const err = (e as { error?: { code?: string; details?: { poolIndex?: number; candidates?: number; count?: number }; issues?: { path?: string; code?: string }[] } }).error;
      // security review #5: an ordering question of fewer than 3 items (saved before the rule) is not published
      const few = err?.code === 'validation' ? err.issues?.find((x) => x.code === 'ordering_too_few') : undefined;
      if (err?.code === 'learn_pool_too_small') this.toast.error({ message: this.i18n.t('learning.quiz.poolTooSmall', { i: (err.details?.poolIndex ?? 0) + 1, n: err.details?.candidates ?? 0, count: err.details?.count ?? 0 }) });
      else if (few) this.toast.error({ message: this.i18n.t('learning.quiz.orderingTooFew', { i: Number(/^items\.(\d+)$/.exec(few.path ?? '')?.[1] ?? 0) + 1 }) });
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
