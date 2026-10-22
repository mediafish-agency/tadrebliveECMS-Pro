import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCheckbox, TuiDataList, TuiDropdown, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiChevron, TuiInputNumber, TuiSelect } from '@taiga-ui/kit';
import { LRN_TID, QUESTION_TYPE_LABELS, QUIZ_LIMITS, type LrnBankDto, type LrnQuestionRow, type LrnQuizPool } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { LearningApi } from './learning-api';
import { parseTags } from './question-model';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

export interface PickQuestionsData {
  banks: LrnBankDto[];
  /** already in the quiz */
  taken: number[];
}

/** OWNER: L-W2. «إضافة أسئلة من البنك»: a bank, a search, the ACTIVE questions to tick; closes with their ids. */
@Component({
  selector: 'ecms-learning-pick-questions',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiCheckbox, TuiChevron, TuiDataList, TuiDropdown, TuiInput, TuiLabel, TuiLoader, TuiSelect, TuiTextfield],
  styles: [LRN_FORM_STYLES, `
    .rows { list-style: none; margin: 0; padding: 0; max-block-size: 50vh; overflow-y: auto; display: flex; flex-direction: column; gap: 4px; }
    .rows label { display: flex; gap: var(--ecms-space-3); align-items: flex-start; padding: var(--ecms-space-2) var(--ecms-space-3); border-radius: var(--ecms-radius-s); cursor: pointer; }
    .rows label:hover { background: var(--ecms-surface-2); }
    .rows input { flex: none; margin: 2px 0 0; }
  `],
  template: `
    <div class="dialog-form" [attr.data-testid]="TID.quiz.pickDialog">
      <tui-textfield tuiChevron [stringify]="bankLabel">
        <label tuiLabel for="lrn-pick-bank">{{ 'learning.question.bank' | transloco }}</label>
        <input tuiSelect id="lrn-pick-bank" [ngModel]="bankId()" (ngModelChange)="bankId.set($event)" />
        <tui-data-list *tuiDropdown>@for (b of ctx.data.banks; track b.id) { <button tuiOption type="button" [value]="b.id">{{ i18n.l(b.title) }}</button> }</tui-data-list>
      </tui-textfield>
      <tui-textfield iconStart="@tui.search">
        <label tuiLabel for="lrn-pick-q">{{ 'learning.bank.search' | transloco }}</label>
        <input tuiInput id="lrn-pick-q" type="search" [ngModel]="q()" (ngModelChange)="q.set($event)" />
      </tui-textfield>
      @if (rows() === null) {
        <tui-loader size="m" [attr.aria-label]="'common.loading' | transloco" />
      } @else if (!rows()!.length) {
        <p class="hint">{{ 'learning.quiz.noActive' | transloco }}</p>
      } @else {
        <ul class="rows">
          @for (r of rows(); track r.id) {
            <li>
              <label>
                <input tuiCheckbox type="checkbox" [disabled]="ctx.data.taken.includes(r.id)" [ngModel]="picked().includes(r.id) || ctx.data.taken.includes(r.id)" (ngModelChange)="toggle(r.id, $event)"
                       [attr.data-testid]="TID.quiz.pickRow" />
                <span class="lrn-text"><span class="lrn-label" dir="auto">{{ r.stemPreview }}</span><span class="lrn-hint">{{ i18n.l(typeLabels[r.type]) }}</span></span>
              </label>
            </li>
          }
        </ul>
      }
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" appearance="accent" [disabled]="!picked().length" (click)="ctx.close(picked())" [attr.data-testid]="TID.quiz.pickAdd">
          {{ 'learning.quiz.addN' | transloco: { n: picked().length } }}
        </button>
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PickQuestionsDialog {
  protected readonly ctx = dialogContext<PickQuestionsData, number[]>();
  protected readonly TID = LRN_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  protected readonly typeLabels = QUESTION_TYPE_LABELS;
  protected readonly bankId = signal<number | null>(this.ctx.data.banks[0]?.id ?? null);
  protected readonly q = signal('');
  protected readonly rows = signal<LrnQuestionRow[] | null>(null);
  protected readonly picked = signal<number[]>([]);
  protected readonly bankLabel = (id: number | null): string => this.i18n.l(this.ctx.data.banks.find((b) => b.id === id)?.title);
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      const args = { bankId: this.bankId(), q: this.q().trim() };
      untracked(() => {
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          this.rows.set(null);
          this.api.questions({ bankId: args.bankId, status: 'active', q: args.q || null }).then((r) => this.rows.set(r.rows), () => this.rows.set([]));
        }, args.q ? 250 : 0);
      });
    });
  }

  protected toggle(id: number, on: boolean): void {
    this.picked.update((p) => (on ? [...new Set([...p, id])] : p.filter((x) => x !== id)));
  }
}

export interface PoolData {
  banks: LrnBankDto[];
}

/** OWNER: L-W2. «مجموعة عشوائية»: «اختر {{count}} أسئلة من …» — banks, tags (any), difficulties, the count. */
@Component({
  selector: 'ecms-learning-pool-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiCheckbox, TuiInput, TuiInputNumber, TuiLabel, TuiTextfield],
  styles: [LRN_FORM_STYLES, `
    .checks { display: flex; flex-wrap: wrap; gap: var(--ecms-space-3) var(--ecms-space-5); }
  `],
  template: `
    <div class="dialog-form" [attr.data-testid]="TID.quiz.poolDialog">
      <fieldset class="lrn-set">
        <legend class="field-label">{{ 'learning.quiz.poolBanks' | transloco }}</legend>
        <div class="checks">
          @for (b of ctx.data.banks; track b.id) {
            <label class="lrn-toggle"><input tuiCheckbox type="checkbox" [ngModel]="bankIds().includes(b.id)" (ngModelChange)="toggleBank(b.id, $event)" /><span class="lrn-label">{{ i18n.l(b.title) }}</span></label>
          }
        </div>
      </fieldset>
      <tui-textfield>
        <label tuiLabel for="lrn-pool-tags">{{ 'learning.question.tags' | transloco }}</label>
        <input tuiInput id="lrn-pool-tags" dir="auto" [ngModel]="tags()" (ngModelChange)="tags.set($event)" />
      </tui-textfield>
      <fieldset class="lrn-set">
        <legend class="field-label">{{ 'learning.question.difficulty' | transloco }}</legend>
        <div class="checks">
          @for (d of difficulties; track d) {
            <label class="lrn-toggle"><input tuiCheckbox type="checkbox" [ngModel]="diff().includes(d)" (ngModelChange)="toggleDiff(d, $event)" /><span class="lrn-label">{{ d }}</span></label>
          }
        </div>
      </fieldset>
      <tui-textfield>
        <label tuiLabel for="lrn-pool-count">{{ 'learning.quiz.poolCount' | transloco }}</label>
        <input tuiInputNumber id="lrn-pool-count" [min]="1" [max]="max" [ngModel]="count()" (ngModelChange)="count.set(+$event || 1)" [attr.data-testid]="TID.quiz.poolCount" />
      </tui-textfield>
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        <button tuiButton type="button" appearance="accent" [disabled]="!bankIds().length" (click)="done()" [attr.data-testid]="TID.quiz.poolAdd">{{ 'common.add' | transloco }}</button>
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PoolDialog {
  protected readonly ctx = dialogContext<PoolData, LrnQuizPool>();
  protected readonly TID = LRN_TID;
  protected readonly i18n = inject(I18nService);
  protected readonly difficulties = [1, 2, 3, 4, 5];
  protected readonly max = QUIZ_LIMITS.poolCountMax;
  protected readonly bankIds = signal<number[]>(this.ctx.data.banks.slice(0, 1).map((b) => b.id));
  protected readonly tags = signal('');
  protected readonly diff = signal<number[]>([]);
  protected readonly count = signal(5);
  protected readonly ready = computed(() => this.bankIds().length > 0);

  protected toggleBank(id: number, on: boolean): void {
    this.bankIds.update((l) => (on ? [...new Set([...l, id])] : l.filter((x) => x !== id)));
  }

  protected toggleDiff(d: number, on: boolean): void {
    this.diff.update((l) => (on ? [...new Set([...l, d])].sort() : l.filter((x) => x !== d)));
  }

  protected done(): void {
    const tags = parseTags(this.tags());
    this.ctx.close({ bankIds: this.bankIds(), ...(tags.length ? { tags } : {}), ...(this.diff().length ? { difficulty: this.diff() } : {}), count: Math.min(this.max, Math.max(1, this.count())) });
  }
}
