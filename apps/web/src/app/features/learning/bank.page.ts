import { ChangeDetectionStrategy, Component, DestroyRef, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCheckbox, TuiDataList, TuiDropdown, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiChevron, TuiSelect } from '@taiga-ui/kit';
import { ALL_QUESTION_TYPES, LRN_TID, QUESTION_STATUSES, QUESTION_TYPE_LABELS, type AnyQuestionType, type LrnBankDto, type LrnQuestionRow, type QuestionStatus } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { StatusBadge } from '../../shared/ui/status-badge';
import { BankDialog, type BankDialogData } from './bank.dialog';
import { ImportQuestionsDialog, type ImportQuestionsData } from './import-questions.dialog';
import { LearningApi } from './learning-api';
import { QUESTION_STATUS_OPTIONS } from './learning-labels';
import { LearningQuizApi, saveBlob } from './quiz-api';
import { LRN_Q2_TID } from './quiz2-tids';
import { WordImportDialog, type WordImportData } from './word-import.dialog';
import { LEARNING_EDIT_SCOPES } from './learning.scope';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

/**
 * OWNER: L-W2. /learning/bank «بنك الأسئلة» (docs/PHASE9-LMS-PLAN.md §8.1, §9.1): the banks on the side («بنك جديد»,
 * rename / share / archive), the questions of the chosen bank filtered by type, status, difficulty and a search, each
 * row the stem's preview with its type, difficulty, tags, version and «مستخدم في»; a selection to retire or activate
 * several; «سؤال جديد»; «استيراد من Excel» (the template, a preview of every row, then the import).
 */
@Component({
  selector: 'ecms-learning-bank-page',
  imports: [FormsModule, RouterLink, TranslocoPipe, TuiBadge, TuiButton, TuiCheckbox, TuiChevron, TuiDataList, TuiDropdown, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiSelect, TuiTextfield, StatusBadge],
  providers: [LEARNING_EDIT_SCOPES],
  styles: [LRN_FORM_STYLES, `
    .layout { display: grid; grid-template-columns: 240px minmax(0, 1fr); gap: var(--ecms-space-4); align-items: start; }
    .banks { display: flex; flex-direction: column; gap: 2px; padding: var(--ecms-space-2); }
    .bank { display: flex; align-items: center; gap: var(--ecms-space-2); padding: var(--ecms-space-2) var(--ecms-space-3); border-radius: var(--ecms-radius-m); border: 0;
      background: none; color: var(--ecms-text); text-align: start; cursor: pointer; font: inherit; inline-size: 100%; }
    .bank:hover, .bank.on { background: var(--ecms-surface-2); }
    .bank.on { font-weight: 600; }
    .bank:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: -2px; }
    .bank .n { margin-inline-start: auto; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .main { display: flex; flex-direction: column; gap: var(--ecms-space-4); min-inline-size: 0; }
    .bar { display: flex; flex-wrap: wrap; gap: var(--ecms-space-3); align-items: center; }
    .bar > tui-textfield { flex: 1 1 150px; min-inline-size: 0; }
    .bar > tui-textfield.search { flex: 2 1 200px; }
    .bar .grow { flex: 1; }
    .rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .row { display: flex; gap: var(--ecms-space-3); align-items: flex-start; }
    .row a { color: var(--ecms-text); text-decoration: none; font-weight: 500; overflow-wrap: anywhere; }
    .row a:hover { text-decoration: underline; }
    .row .body { flex: 1; min-inline-size: 0; display: flex; flex-direction: column; gap: 4px; }
    .row .meta { display: flex; flex-wrap: wrap; gap: 4px var(--ecms-space-2); align-items: center; font: var(--ecms-font-caption); color: var(--ecms-text-2); }
    .sel { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    @media (max-width: 899.98px) {
      .layout { grid-template-columns: minmax(0, 1fr); }
      .banks { flex-direction: row; overflow-x: auto; }
      .bank { inline-size: auto; flex: none; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-pill); }
    }
  `],
  template: `
    <div class="layout" [attr.data-testid]="TID.bank.page">
      <nav class="card banks" [attr.aria-label]="'learning.bank.banks' | transloco">
        @for (b of banks(); track b.id) {
          <button type="button" class="bank" [class.on]="b.id === bankId()" [attr.aria-pressed]="b.id === bankId()" (click)="bankId.set(b.id)" [attr.data-testid]="TID.bank.bank">
            <tui-icon [icon]="b.shared ? '@tui.users' : '@tui.library'" />{{ i18n.l(b.title) }}<span class="n">{{ b.questionCount }}</span>
          </button>
        }
        <button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.plus" (click)="newBank()" [attr.data-testid]="TID.bank.newBank">{{ 'learning.bank.newBank' | transloco }}</button>
      </nav>
      <div class="main">
        @if (!banks().length && loaded()) {
          <div class="card"><p class="hint">{{ 'learning.bank.noBanks' | transloco }}</p></div>
        } @else if (bank(); as b) {
          <div class="card bar">
            <strong>{{ i18n.l(b.title) }}</strong>
            @if (b.shared) { <span tuiBadge appearance="info" size="s">{{ 'learning.bank.shared' | transloco }}</span> }
            <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.pencil" (click)="editBank(b)">{{ 'learning.bank.edit' | transloco }}</button>
            <span class="grow"></span>
            <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.file-spreadsheet" (click)="importExcel(b)" [attr.data-testid]="TID.bank.import">{{ 'learning.bank.import' | transloco }}</button>
            <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.file-text" (click)="importWord(b)" [attr.data-testid]="Q2.bank.wordImport">{{ 'learning.bank.importWord' | transloco }}</button>
            <button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.download" (click)="exportExcel(b)" [attr.data-testid]="Q2.bank.export">{{ 'learning.bank.export' | transloco }}</button>
            <a tuiButton size="s" appearance="accent" iconStart="@tui.plus" [routerLink]="['/learning/bank/questions', 'new']" [queryParams]="{ bankId: b.id }" [attr.data-testid]="TID.bank.newQuestion">{{ 'learning.bank.newQuestion' | transloco }}</a>
          </div>
          <div class="card bar">
            <tui-textfield iconStart="@tui.search" class="search">
              <label tuiLabel for="lrn-bank-q">{{ 'learning.bank.search' | transloco }}</label>
              <input tuiInput id="lrn-bank-q" type="search" [ngModel]="q()" (ngModelChange)="q.set($event)" [attr.data-testid]="TID.bank.search" />
            </tui-textfield>
            <tui-textfield tuiChevron [stringify]="typeLabel">
              <label tuiLabel for="lrn-bank-type">{{ 'learning.question.type' | transloco }}</label>
              <input tuiSelect id="lrn-bank-type" [ngModel]="type()" (ngModelChange)="type.set($event)" />
              <tui-data-list *tuiDropdown>
                <button tuiOption type="button" [value]="''">{{ 'learning.bank.all' | transloco }}</button>
                @for (t of types; track t) { <button tuiOption type="button" [value]="t">{{ typeLabel(t) }}</button> }
              </tui-data-list>
            </tui-textfield>
            <tui-textfield tuiChevron [stringify]="statusLabel">
              <label tuiLabel for="lrn-bank-status">{{ 'learning.bank.status' | transloco }}</label>
              <input tuiSelect id="lrn-bank-status" [ngModel]="status()" (ngModelChange)="status.set($event)" />
              <tui-data-list *tuiDropdown>
                <button tuiOption type="button" [value]="''">{{ 'learning.bank.all' | transloco }}</button>
                @for (s of statuses; track s) { <button tuiOption type="button" [value]="s">{{ statusLabel(s) }}</button> }
              </tui-data-list>
            </tui-textfield>
          </div>
          @if (selected().length) {
            <div class="card sel" role="region" [attr.aria-label]="'learning.bank.selection' | transloco">
              <span>{{ 'learning.bank.selected' | transloco: { n: selected().length } }}</span>
              <button tuiButton type="button" size="s" appearance="secondary" (click)="bulk('activate')">{{ 'learning.question.activate' | transloco }}</button>
              <button tuiButton type="button" size="s" appearance="secondary" (click)="bulk('retire')">{{ 'learning.question.retire' | transloco }}</button>
              <button tuiButton type="button" size="s" appearance="flat" (click)="selected.set([])">{{ 'learning.bank.clear' | transloco }}</button>
            </div>
          }
          @if (rows() === null) {
            <tui-loader size="l" [attr.aria-label]="'common.loading' | transloco" />
          } @else if (!rows()!.length) {
            <div class="card"><p class="hint">{{ 'learning.bank.empty' | transloco }}</p></div>
          } @else {
            <ul class="rows" [attr.aria-label]="'learning.bank.questions' | transloco">
              @for (r of rows(); track r.id) {
                <li class="card row" [attr.data-testid]="TID.bank.row">
                  <input tuiCheckbox type="checkbox" [ngModel]="selected().includes(r.id)" (ngModelChange)="select(r.id, $event)" [attr.aria-label]="'learning.bank.select' | transloco" />
                  <div class="body">
                    <a [routerLink]="['/learning/bank/questions', r.id]" dir="auto">{{ r.stemPreview || ('learning.bank.noStem' | transloco) }}</a>
                    <span class="meta">
                      <ecms-status-badge [value]="r.status" [options]="statusOptions" />
                      <span>{{ typeLabel(r.type) }}</span>
                      @if (r.difficulty) { <span>{{ 'learning.bank.difficulty' | transloco: { n: r.difficulty } }}</span> }
                      @for (t of r.tags; track t) { <span tuiBadge appearance="neutral" size="s">{{ t }}</span> }
                      <span>{{ 'learning.question.version' | transloco: { n: r.versionNo } }}</span>
                      <span>{{ 'learning.question.usedBy' | transloco: { n: r.usedBy } }}</span>
                    </span>
                  </div>
                </li>
              }
            </ul>
            @if (next() !== null) { <div><button tuiButton type="button" size="m" appearance="secondary" (click)="more()">{{ 'learning.media.more' | transloco }}</button></div> }
          }
        }
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LearningBankPage {
  protected readonly TID = LRN_TID;
  protected readonly i18n = inject(I18nService);
  private readonly api = inject(LearningApi);
  private readonly toast = inject(Toast);
  private readonly dialogs = inject(EcmsDialogs);
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  protected readonly Q2 = LRN_Q2_TID;
  private readonly quizApi = inject(LearningQuizApi);
  protected readonly types = ALL_QUESTION_TYPES;
  protected readonly statuses = QUESTION_STATUSES;
  protected readonly statusOptions = QUESTION_STATUS_OPTIONS;
  protected readonly banks = signal<LrnBankDto[]>([]);
  protected readonly loaded = signal(false);
  protected readonly bankId = signal<number | null>(null);
  protected readonly bank = computed(() => this.banks().find((b) => b.id === this.bankId()) ?? null);
  protected readonly q = signal('');
  protected readonly type = signal<AnyQuestionType | ''>('');
  protected readonly status = signal<QuestionStatus | ''>('');
  protected readonly rows = signal<LrnQuestionRow[] | null>(null);
  protected readonly next = signal<number | null>(null);
  protected readonly selected = signal<number[]>([]);
  private timer: ReturnType<typeof setTimeout> | null = null;

  protected readonly typeLabel = (t: AnyQuestionType | ''): string => (t ? this.i18n.l(QUESTION_TYPE_LABELS[t]) : this.i18n.t('learning.bank.all'));
  protected readonly statusLabel = (s: QuestionStatus | ''): string => (s ? this.i18n.l(QUESTION_STATUS_OPTIONS.find((o) => o.value === s)!.label) : this.i18n.t('learning.bank.all'));

  constructor() {
    void this.loadBanks();
    effect(() => {
      const args = { bankId: this.bankId(), q: this.q().trim(), type: this.type(), status: this.status() };
      untracked(() => {
        if (this.timer) clearTimeout(this.timer);
        if (!args.bankId) return;
        this.timer = setTimeout(() => void this.fetch(args, null), args.q ? 250 : 0);
      });
    });
    inject(DestroyRef).onDestroy(() => this.timer && clearTimeout(this.timer));
  }

  private async loadBanks(select?: number): Promise<void> {
    try {
      const banks = (await this.api.banks()).filter((b) => !b.archived);
      this.banks.set(banks);
      if (select || !this.bankId()) this.bankId.set(select ?? banks[0]?.id ?? null);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.loaded.set(true);
    }
  }

  private async fetch(args: { bankId: number | null; q: string; type: string; status: string }, before: number | null): Promise<void> {
    if (before === null) this.rows.set(null);
    try {
      const r = await this.api.questions({ bankId: args.bankId, q: args.q || null, type: args.type || null, status: args.status || null, before });
      this.rows.set(before === null ? r.rows : [...(this.rows() ?? []), ...r.rows]);
      this.next.set(r.next);
    } catch (e) {
      this.rows.set([]);
      this.toast.error(e);
    }
  }

  protected more(): void {
    void this.fetch({ bankId: this.bankId(), q: this.q().trim(), type: this.type(), status: this.status() }, this.next());
  }

  protected select(id: number, on: boolean): void {
    this.selected.update((s) => (on ? [...new Set([...s, id])] : s.filter((x) => x !== id)));
  }

  protected async bulk(action: 'retire' | 'activate'): Promise<void> {
    const ids = this.selected();
    try {
      for (const id of ids) await this.api.questionAction(id, action);
      this.selected.set([]);
      void this.fetch({ bankId: this.bankId(), q: this.q().trim(), type: this.type(), status: this.status() }, null);
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected async newBank(): Promise<void> {
    const b = await this.dialogs.open<LrnBankDto, BankDialogData>(BankDialog, { data: { bank: null }, label: this.i18n.t('learning.bank.newBank'), size: 's', injector: this.injector });
    if (b) await this.loadBanks(b.id);
  }

  protected async editBank(bank: LrnBankDto): Promise<void> {
    const b = await this.dialogs.open<LrnBankDto, BankDialogData>(BankDialog, { data: { bank }, label: this.i18n.t('learning.bank.edit'), size: 's', injector: this.injector });
    if (b) await this.loadBanks(b.archived ? undefined : b.id);
  }

  protected async importExcel(bank: LrnBankDto): Promise<void> {
    const created = await this.dialogs.open<number, ImportQuestionsData>(ImportQuestionsDialog, { data: { bank }, label: this.i18n.t('learning.bank.import'), size: 'l', injector: this.injector });
    if (created) {
      await this.loadBanks(bank.id);
      void this.fetch({ bankId: bank.id, q: '', type: '', status: '' }, null);
    }
  }

  /** «استيراد من Word» (Q2): parsed in the browser, reviewed, then saved. */
  protected async importWord(bank: LrnBankDto): Promise<void> {
    const created = await this.dialogs.open<number, WordImportData>(WordImportDialog, { data: { bank }, label: this.i18n.t('learning.bank.importWord'), size: 'l', injector: this.injector });
    if (created) {
      await this.loadBanks(bank.id);
      void this.fetch({ bankId: bank.id, q: '', type: '', status: '' }, null);
    }
  }

  /** «تصدير إلى Excel» (Q2): the bank in the import template. */
  protected async exportExcel(bank: LrnBankDto): Promise<void> {
    try {
      saveBlob(await this.quizApi.bankExport(bank.id, this.i18n.lang()), `${this.i18n.l(bank.title) || 'bank'}.xlsx`);
    } catch (e) {
      this.toast.error(e);
    }
  }
}
