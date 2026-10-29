import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCheckbox, TuiDataList, TuiDropdown, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiRadio, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiInputNumber, TuiSegmented, TuiSelect, TuiSwitch, TuiTextarea } from '@taiga-ui/kit';
import {
  ALL_QUESTION_TYPES, ANSWER_LETTERS, QUESTION_TYPE_LABELS, QUIZ_LIMITS, LRN_TID, docPreview, lrnDocBlanks,
  type AnyQuestionType, type LrnBankDto, type LrnDoc, type LrnDocMedia, type LrnQuestionDto, type TextMatchMode,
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
  blankQuestion, formNumber, hasPartialScoring, hasPins, moveChoice, newChoice, newPrompt, parseTags, questionForm, questionProblems,
  questionWrite, removeChoice, removePrompt, toggleCorrect, withType, type NumericRow, type QuestionForm,
} from './question-model';
import { LRN_Q2_TID } from './quiz2-tids';
import { LrnBackLink } from './ui/back-link';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

/** Lines of a textarea ⇄ a list (accepted answers: one per line). */
const lines = (s: string): string[] => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

/**
 * OWNER: L-W2 (P1) · L-T (Phase 9b quiz2: the P3 types). /learning/bank/questions/:id (or `new?bankId=`) — the question
 * editor (docs/PHASE9-LMS-PLAN.md §8.1–§8.2, §9.1): the type (fixed once saved: a version never changes type); the stem
 * (the content editor: math, chemistry, images; a cloze's «فراغ»); the answer by type — the choices («صحيحة», «ثابتة»
 * for «كل ما سبق»), true / false, a number with its tolerance and units, the accepted short answers, each blank's
 * answers, matching's two columns and their pairs, ordering's items in the right order, an essay's guide for the grader;
 * points, partial scoring, difficulty, tags, unit / lesson labels, grade, subject, the bank; the explanation; a preview as
 * the student sees it; the versions (every save is a new version: running quizzes keep theirs); retire / activate.
 */
@Component({
  selector: 'ecms-learning-question-page',
  imports: [
    FormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiCheckbox, TuiChevron, TuiDataList, TuiDropdown, TuiIcon, TuiInput, TuiInputNumber, TuiLabel,
    TuiLoader, TuiRadio, TuiSegmented, TuiSelect, TuiSwitch, TuiTextarea, TuiTextfield, AppDatePipe, PageHeader, LrnContent, LrnEditor, M2oAutocomplete,
    StatusBadge, LrnBackLink,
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
    .choices-card { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .choices-card > button { align-self: flex-start; margin-block-start: var(--ecms-space-2); }
    .problems { margin: 0; padding-inline-start: 1.2em; color: var(--ecms-warn); font: var(--ecms-font-label); }
    .preview { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .preview .pc { display: flex; gap: var(--ecms-space-2); align-items: flex-start; padding: var(--ecms-space-2) var(--ecms-space-3); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .preview .line { block-size: 40px; border: 1px dashed var(--ecms-border-strong); border-radius: var(--ecms-radius-m); }
    .history { list-style: none; margin: 0; padding: 0; font: var(--ecms-font-label); color: var(--ecms-text-2); }
    .numrow { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto auto; gap: var(--ecms-space-2); align-items: end; }
    .pair-sel { inline-size: 100%; min-block-size: 40px; padding-inline: var(--ecms-space-3); font: inherit; color: var(--ecms-text); background: var(--ecms-surface);
      border: 1px solid var(--ecms-border-strong); border-radius: var(--ecms-radius-m); }
    .pair-sel:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    .cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--ecms-space-4); }
    .col { display: flex; flex-direction: column; gap: var(--ecms-space-2); min-inline-size: 0; }
    .blank-card { display: flex; flex-direction: column; gap: var(--ecms-space-2); padding: var(--ecms-space-3); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    @media (max-width: 1099.98px) { .grid { grid-template-columns: minmax(0, 1fr); } .side { position: static; } }
    @media (max-width: 719.98px) { .cols { grid-template-columns: minmax(0, 1fr); } .numrow { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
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
              @if (q()) {
                <p class="hint" [attr.data-testid]="Q2.question.typeFixed"><strong>{{ 'learning.question.type' | transloco }}:</strong> {{ i18n.l(typeLabels[f().type]) }}</p>
              } @else {
                <fieldset class="lrn-set">
                  <legend class="field-label" id="lrn-q-type">{{ 'learning.question.type' | transloco }}</legend>
                  <div class="lrn-choices three" role="radiogroup" aria-labelledby="lrn-q-type" [attr.data-testid]="Q2.question.typeSelect">
                    @for (t of types; track t) {
                      <label class="lrn-choice" [class.on]="f().type === t">
                        <input tuiRadio type="radio" name="lrn-q-type" [value]="t" [ngModel]="f().type" (ngModelChange)="setType(t)" [attr.data-testid]="TID.bank.questionType + '-' + t" />
                        <span class="lrn-text"><span class="lrn-label">{{ i18n.l(typeLabels[t]) }}</span>
                          <span class="lrn-hint">{{ 'learning.question.typeHints.' + t | transloco }}</span></span>
                      </label>
                    }
                  </div>
                </fieldset>
              }
              <span class="field-label">{{ 'learning.question.stem' | transloco }}</span>
              <ecms-lrn-editor kind="stem" [value]="f().stem" (valueChange)="patch({ stem: $event ?? f().stem })" [docMedia]="media()" [label]="'learning.question.stem' | transloco"
                               [blanks]="f().type === 'cloze'" [testId]="TID.bank.questionStem" />
              @if (f().type === 'cloze') { <small class="hint" [attr.data-testid]="Q2.question.blankHint">{{ 'learning.question.cloze.hint' | transloco }}</small> }
            </section>

            <section class="card choices-card" [attr.aria-labelledby]="'lrn-q-answer'" [attr.data-testid]="TID.bank.questionAnswer">
              <h2 class="lrn-title" id="lrn-q-answer">{{ ('learning.question.answerTitles.' + f().type) | transloco }}</h2>
              @switch (f().type) {
                @case ('true_false') {
                  <div class="tf" role="radiogroup" [attr.aria-label]="'learning.question.tfAnswer' | transloco">
                    <label class="opt"><input tuiRadio type="radio" name="tf" [value]="true" [ngModel]="f().value" (ngModelChange)="patch({ value: true })" [attr.data-testid]="TID.bank.questionTf + '-true'" />{{ 'learning.question.true' | transloco }}</label>
                    <label class="opt"><input tuiRadio type="radio" name="tf" [value]="false" [ngModel]="f().value" (ngModelChange)="patch({ value: false })" [attr.data-testid]="TID.bank.questionTf + '-false'" />{{ 'learning.question.false' | transloco }}</label>
                  </div>
                }
                @case ('numeric') {
                  <p class="hint">{{ 'learning.question.numeric.hint' | transloco }}</p>
                  @for (k of f().numeric; track $index; let i = $index) {
                    <div class="numrow">
                      <tui-textfield>
                        <label tuiLabel [for]="'lrn-q-num-' + i">{{ 'learning.question.numeric.value' | transloco }}</label>
                        <input tuiInput [id]="'lrn-q-num-' + i" dir="ltr" inputmode="decimal" [ngModel]="numText(k.value)" (ngModelChange)="setNumeric(i, { value: formNumber($event) })"
                               [attr.data-testid]="Q2.question.numericValue" />
                      </tui-textfield>
                      <tui-textfield>
                        <label tuiLabel [for]="'lrn-q-tol-' + i">{{ (k.mode === 'rel' ? 'learning.question.numeric.tolerancePct' : 'learning.question.numeric.tolerance') | transloco }}</label>
                        <input tuiInput [id]="'lrn-q-tol-' + i" dir="ltr" inputmode="decimal" [ngModel]="numText(k.mode === 'rel' ? k.tolerance * 100 : k.tolerance)"
                               (ngModelChange)="setTolerance(i, $event)" [attr.data-testid]="Q2.question.numericTolerance" />
                      </tui-textfield>
                      <tui-segmented size="s" class="lrn-seg" [activeItemIndex]="k.mode === 'rel' ? 1 : 0" (activeItemIndexChange)="setNumeric(i, { mode: $event ? 'rel' : 'abs' })"
                                     [attr.aria-label]="'learning.question.numeric.mode' | transloco" [attr.data-testid]="Q2.question.numericMode">
                        <button type="button">{{ 'learning.question.numeric.abs' | transloco }}</button>
                        <button type="button">{{ 'learning.question.numeric.rel' | transloco }}</button>
                      </tui-segmented>
                      <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.trash-2" [disabled]="f().numeric.length <= 1" (click)="removeNumeric(i)">{{ 'common.remove' | transloco }}</button>
                    </div>
                  }
                  @if (f().numeric.length < numericMax) {
                    <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.plus" (click)="addNumeric()" [attr.data-testid]="Q2.question.numericAdd">{{ 'learning.question.numeric.add' | transloco }}</button>
                  }
                  <label class="lrn-toggle">
                    <input tuiSwitch type="checkbox" [ngModel]="f().unitRequired" (ngModelChange)="patch({ unitRequired: !!$event })" [attr.data-testid]="Q2.question.unitRequired" />
                    <span class="lrn-text"><span class="lrn-label">{{ 'learning.question.numeric.unitRequired' | transloco }}</span>
                      <span class="lrn-hint">{{ 'learning.question.numeric.unitHint' | transloco }}</span></span>
                  </label>
                  <tui-textfield>
                    <label tuiLabel for="lrn-q-units">{{ 'learning.question.numeric.units' | transloco }}</label>
                    <input tuiInput id="lrn-q-units" dir="auto" [ngModel]="f().units.join('، ')" (ngModelChange)="patch({ units: parse($event) })" [attr.data-testid]="Q2.question.units" />
                  </tui-textfield>
                }
                @case ('short_text') {
                  <tui-textfield>
                    <label tuiLabel for="lrn-q-texts">{{ 'learning.question.texts' | transloco }}</label>
                    <textarea tuiTextarea id="lrn-q-texts" dir="auto" [min]="3" [max]="8" [ngModel]="f().texts.join('\\n')" (ngModelChange)="patch({ texts: lines($event) })"
                              aria-describedby="lrn-q-texts-hint" [attr.data-testid]="Q2.question.texts"></textarea>
                  </tui-textfield>
                  <small class="hint" id="lrn-q-texts-hint">{{ 'learning.question.textsHint' | transloco }}</small>
                  <label class="lrn-toggle">
                    <input tuiSwitch type="checkbox" [ngModel]="f().match === 'exact'" (ngModelChange)="patch({ match: $event ? 'exact' : 'normalized' })" [attr.data-testid]="Q2.question.match" />
                    <span class="lrn-text"><span class="lrn-label">{{ 'learning.question.exact' | transloco }}</span><span class="lrn-hint">{{ 'learning.question.exactHint' | transloco }}</span></span>
                  </label>
                }
                @case ('cloze') {
                  @if (!blankIds().length) { <p class="hint">{{ 'learning.question.cloze.none' | transloco }}</p> }
                  @for (id of blankIds(); track id; let n = $index) {
                    <div class="blank-card" [attr.data-testid]="Q2.question.blank" [attr.data-blank]="id">
                      <tui-textfield>
                        <label tuiLabel [for]="'lrn-q-blank-' + id">{{ 'learning.question.cloze.blank' | transloco: { n: n + 1 } }}</label>
                        <textarea tuiTextarea [id]="'lrn-q-blank-' + id" dir="auto" [min]="2" [max]="5" [ngModel]="(f().blanks[id]?.texts ?? []).join('\\n')"
                                  (ngModelChange)="setBlank(id, { texts: lines($event) })" [attr.data-testid]="Q2.question.blankTexts"></textarea>
                      </tui-textfield>
                      <small class="hint">{{ 'learning.question.textsHint' | transloco }}</small>
                      <label class="lrn-toggle">
                        <input tuiSwitch type="checkbox" [ngModel]="(f().blanks[id]?.match ?? 'normalized') === 'exact'" (ngModelChange)="setBlank(id, { match: $event ? 'exact' : 'normalized' })" />
                        <span class="lrn-text"><span class="lrn-label">{{ 'learning.question.exact' | transloco }}</span><span class="lrn-hint">{{ 'learning.question.exactHint' | transloco }}</span></span>
                      </label>
                    </div>
                  }
                }
                @case ('matching') {
                  <p class="hint">{{ 'learning.question.matching.hint' | transloco }}</p>
                  <div class="cols">
                    <div class="col" role="group" [attr.aria-label]="'learning.question.matching.prompts' | transloco">
                      <h3 class="lrn-sub">{{ 'learning.question.matching.prompts' | transloco }}</h3>
                      @for (p of f().prompts; track p.id; let i = $index) {
                        <div class="blank-card" [attr.data-testid]="Q2.question.prompt">
                          <ecms-lrn-editor kind="choice" toolbar="compact" [value]="p.doc" (valueChange)="setPrompt(p.id, $event)" [docMedia]="media()"
                                           [label]="'learning.question.matching.promptN' | transloco: { n: i + 1 }" />
                          <label class="field-label" [for]="'lrn-q-pair-' + p.id">{{ 'learning.question.matching.pairFor' | transloco: { n: i + 1 } }}</label>
                          <select class="pair-sel" [id]="'lrn-q-pair-' + p.id" [ngModel]="f().pairs[p.id] ?? ''" (ngModelChange)="setPair(p.id, $event)" [attr.data-testid]="Q2.question.pair">
                            <option value="">{{ 'learning.question.matching.pick' | transloco }}</option>
                            @for (c of f().choices; track c.id; let k = $index) { <option [value]="c.id">{{ letter(k) }} — {{ preview(c.doc) }}</option> }
                          </select>
                          <button tuiButton type="button" size="xs" appearance="flat" iconStart="@tui.trash-2" [disabled]="f().prompts.length <= 2" (click)="patchF(removePrompt(f(), p.id))">{{ 'learning.question.matching.removePrompt' | transloco }}</button>
                        </div>
                      }
                      @if (f().prompts.length < promptsMax) {
                        <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.plus" (click)="addPrompt()" [attr.data-testid]="Q2.question.addPrompt">{{ 'learning.question.matching.addPrompt' | transloco }}</button>
                      }
                    </div>
                    <div class="col" role="group" [attr.aria-label]="'learning.question.matching.options' | transloco">
                      <h3 class="lrn-sub">{{ 'learning.question.matching.options' | transloco }}</h3>
                      @for (c of f().choices; track c.id; let i = $index) {
                        <div class="choice" [attr.data-testid]="Q2.question.option">
                          <span class="letter" aria-hidden="true">{{ letter(i) }}</span>
                          <ecms-lrn-editor kind="choice" toolbar="compact" [value]="c.doc" (valueChange)="setChoice(c.id, $event)" [docMedia]="media()"
                                           [label]="'learning.question.choiceN' | transloco: { n: letter(i) }" />
                          <div class="choice-tools">
                            <button tuiButton type="button" size="xs" appearance="flat" iconStart="@tui.trash-2" [disabled]="f().choices.length <= minChoices" (click)="remove(c.id)">{{ 'learning.question.removeChoice' | transloco }}</button>
                          </div>
                        </div>
                      }
                      @if (f().choices.length < maxChoices) {
                        <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.plus" (click)="addChoice()" [attr.data-testid]="Q2.question.addOption">{{ 'learning.question.matching.addOption' | transloco }}</button>
                      }
                    </div>
                  </div>
                }
                @case ('ordering') {
                  <p class="hint">{{ 'learning.question.ordering.hint' | transloco }}</p>
                  @for (c of f().choices; track c.id; let i = $index, first = $first, last = $last) {
                    <div class="choice" [attr.data-testid]="Q2.question.orderItem">
                      <span class="letter" aria-hidden="true">{{ i + 1 }}</span>
                      <ecms-lrn-editor kind="choice" toolbar="compact" [value]="c.doc" (valueChange)="setChoice(c.id, $event)" [docMedia]="media()"
                                       [label]="'learning.question.ordering.itemN' | transloco: { n: i + 1 }" />
                      <div class="choice-tools">
                        <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.arrow-up" [disabled]="first" (click)="patchF(moveChoice(f(), i, -1))" [attr.data-testid]="Q2.question.orderUp">{{ 'learning.outline.up' | transloco }}</button>
                        <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.arrow-down" [disabled]="last" (click)="patchF(moveChoice(f(), i, 1))" [attr.data-testid]="Q2.question.orderDown">{{ 'learning.outline.down' | transloco }}</button>
                        <button tuiButton type="button" size="xs" appearance="flat" iconStart="@tui.trash-2" [disabled]="f().choices.length <= minOrdering" (click)="remove(c.id)">{{ 'learning.question.ordering.remove' | transloco }}</button>
                      </div>
                    </div>
                  }
                  @if (f().choices.length < maxChoices) {
                    <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.plus" (click)="addChoice()" [attr.data-testid]="Q2.question.addItem">{{ 'learning.question.ordering.add' | transloco }}</button>
                  }
                }
                @case ('essay') {
                  <p class="hint">{{ 'learning.question.essay.hint' | transloco }}</p>
                  <ecms-lrn-editor kind="explanation" [value]="f().guide" (valueChange)="patch({ guide: $event })" [docMedia]="media()" [label]="'learning.question.essay.guide' | transloco"
                                   [placeholder]="'learning.question.essay.guideHint' | transloco" [testId]="Q2.question.guide" />
                }
                @default {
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
                        @if (pins()) {
                          <label class="opt">
                            <input tuiSwitch type="checkbox" size="s" [ngModel]="c.pinned" (ngModelChange)="pin(c.id, !!$event)" />
                            {{ 'learning.question.pinned' | transloco }}
                          </label>
                        }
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
              @if (partial()) {
                <div class="field">
                  <span class="field-label" id="lrn-q-scoring">{{ 'learning.question.scoringP3' | transloco }}</span>
                  <tui-segmented size="s" class="lrn-seg" aria-labelledby="lrn-q-scoring" [activeItemIndex]="f().scoring === 'proportional' ? 1 : 0"
                                 (activeItemIndexChange)="patch({ scoring: $event ? 'proportional' : 'all_or_nothing' })" [attr.data-testid]="Q2.question.scoring">
                    <button type="button">{{ 'learning.question.allOrNothing' | transloco }}</button>
                    <button type="button">{{ 'learning.question.proportional' | transloco }}</button>
                  </tui-segmented>
                  <small class="hint">{{ 'learning.question.scoringHints.' + f().type | transloco }}</small>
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

            <section class="card preview" [attr.aria-label]="'learning.question.preview' | transloco" [attr.data-testid]="TID.bank.questionPreview">
              <h2 class="lrn-title">{{ 'learning.question.preview' | transloco }}</h2>
              <ecms-lrn-content [doc]="f().stem" [docMedia]="media()" [compact]="true" />
              @switch (f().type) {
                @case ('true_false') { <div class="pc">{{ 'learning.question.true' | transloco }}</div><div class="pc">{{ 'learning.question.false' | transloco }}</div> }
                @case ('numeric') { <div class="line"></div> @if (f().unitRequired) { <small class="hint">{{ 'learning.question.numeric.previewUnit' | transloco }}</small> } }
                @case ('short_text') { <div class="line"></div> }
                @case ('essay') { <div class="line" style="block-size: 96px"></div> }
                @case ('cloze') {
                  @for (id of blankIds(); track id; let n = $index) { <div class="pc">{{ 'learning.question.cloze.blank' | transloco: { n: n + 1 } }}</div> }
                }
                @case ('matching') {
                  @for (p of f().prompts; track p.id; let i = $index) { <div class="pc"><strong>{{ i + 1 }}.</strong><ecms-lrn-content [doc]="p.doc" [docMedia]="media()" [compact]="true" /></div> }
                  @for (c of f().choices; track c.id; let i = $index) { <div class="pc"><strong>{{ letter(i) }})</strong><ecms-lrn-content [doc]="c.doc" [docMedia]="media()" [compact]="true" /></div> }
                }
                @case ('ordering') {
                  <small class="hint">{{ 'learning.question.ordering.preview' | transloco }}</small>
                  @for (c of f().choices; track c.id) { <div class="pc"><ecms-lrn-content [doc]="c.doc" [docMedia]="media()" [compact]="true" /></div> }
                }
                @default {
                  @for (c of f().choices; track c.id; let i = $index) {
                    <div class="pc"><strong>{{ letter(i) }})</strong><ecms-lrn-content [doc]="c.doc" [docMedia]="media()" [compact]="true" /></div>
                  }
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
  protected readonly Q2 = LRN_Q2_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  private readonly toast = inject(Toast);
  private readonly confirm = inject(ConfirmService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly editorMedia = inject(LrnEditorMedia);
  protected readonly types = ALL_QUESTION_TYPES;
  protected readonly typeLabels = QUESTION_TYPE_LABELS;
  protected readonly statusOptions = QUESTION_STATUS_OPTIONS;
  protected readonly difficulties = [1, 2, 3, 4, 5];
  protected readonly minChoices = QUIZ_LIMITS.choicesMin;
  /** an ordering question keeps at least 3 items (security review #5) */
  protected readonly minOrdering = QUIZ_LIMITS.orderingMin;
  protected readonly maxChoices = QUIZ_LIMITS.choicesMax;
  protected readonly promptsMax = QUIZ_LIMITS.promptsMax;
  protected readonly numericMax = QUIZ_LIMITS.numericKeysMax;
  protected readonly maxPoints = QUIZ_LIMITS.pointsMax;
  protected readonly labelMax = QUIZ_LIMITS.labelMax;
  protected readonly formNumber = formNumber;
  protected readonly lines = lines;
  protected readonly moveChoice = moveChoice;
  protected readonly removePrompt = removePrompt;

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
  protected readonly blankIds = computed(() => (this.f().type === 'cloze' ? lrnDocBlanks(this.f().stem) : []));
  protected readonly partial = computed(() => hasPartialScoring(this.f().type));
  protected readonly pins = computed(() => hasPins(this.f().type));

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

  protected preview(doc: LrnDoc): string {
    return docPreview(doc, 40) || '…';
  }

  protected numText(n: number | null): string {
    return n === null || !Number.isFinite(n) ? '' : String(Math.round(n * 1e9) / 1e9);
  }

  protected patch(p: Partial<QuestionForm>): void {
    this.f.update((f) => ({ ...f, ...p }));
  }

  protected patchF(next: QuestionForm): void {
    this.f.set(next);
  }

  protected setType(t: AnyQuestionType): void {
    if (t) this.f.update((f) => withType(f, t));
  }

  protected setChoice(id: string, doc: LrnDoc | null): void {
    if (!doc) return;
    this.f.update((f) => ({ ...f, choices: f.choices.map((c) => (c.id === id ? { ...c, doc } : c)) }));
  }

  protected setPrompt(id: string, doc: LrnDoc | null): void {
    if (!doc) return;
    this.f.update((f) => ({ ...f, prompts: f.prompts.map((p) => (p.id === id ? { ...p, doc } : p)) }));
  }

  protected setPair(promptId: string, choiceId: string): void {
    this.f.update((f) => ({ ...f, pairs: { ...f.pairs, [promptId]: choiceId } }));
  }

  protected setBlank(id: string, p: Partial<{ texts: string[]; match: TextMatchMode }>): void {
    this.f.update((f) => ({ ...f, blanks: { ...f.blanks, [id]: { texts: f.blanks[id]?.texts ?? [], match: f.blanks[id]?.match ?? 'normalized', ...p } } }));
  }

  protected setNumeric(i: number, p: Partial<NumericRow>): void {
    this.f.update((f) => ({ ...f, numeric: f.numeric.map((k, j) => (j === i ? { ...k, ...p } : k)) }));
  }

  protected setTolerance(i: number, raw: string): void {
    const n = Math.max(0, formNumber(raw) ?? 0);
    const k = this.f().numeric[i];
    this.setNumeric(i, { tolerance: k?.mode === 'rel' ? n / 100 : n });
  }

  protected addNumeric(): void {
    this.f.update((f) => ({ ...f, numeric: [...f.numeric, { value: null, tolerance: 0, mode: 'abs' }] }));
  }

  protected removeNumeric(i: number): void {
    this.f.update((f) => ({ ...f, numeric: f.numeric.filter((_, j) => j !== i) }));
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
    const c = newChoice(this.f().choices, this.f().knownIds);
    if (c) this.f.update((f) => ({ ...f, choices: [...f.choices, c] }));
  }

  protected addPrompt(): void {
    const p = newPrompt(this.f().prompts, this.f().knownIds);
    if (p) this.f.update((f) => ({ ...f, prompts: [...f.prompts, p] }));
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
