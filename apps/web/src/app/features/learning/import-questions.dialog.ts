import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { LRN_TID, docPreview, type LrnBankDto, type LrnQuestionImportPreview } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { FileDrop } from '../../shared/ui/file-drop';
import { LearningApi } from './learning-api';
import { LRN_FORM_STYLES } from './ui/lrn-styles';

export interface ImportQuestionsData {
  bank: LrnBankDto;
}

/**
 * OWNER: L-W2. «استيراد من Excel» (§8.8): «تنزيل القالب» (QUESTION_IMPORT_COLUMNS), the file → a preview of every row
 * (valid ones with their stem, invalid ones with why, look-alikes flagged) → «استيراد {{n}} سؤالًا». Closes with the
 * number created.
 */
@Component({
  selector: 'ecms-learning-import-questions',
  imports: [TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, FileDrop],
  styles: [LRN_FORM_STYLES, `
    .rows { list-style: none; margin: 0; padding: 0; max-block-size: 50vh; overflow-y: auto; display: flex; flex-direction: column; gap: 4px; }
    .rows li { display: flex; gap: var(--ecms-space-2); align-items: flex-start; padding: var(--ecms-space-2); border-radius: var(--ecms-radius-s); background: var(--ecms-surface-2); }
    .rows li.bad { background: var(--ecms-bad-bg); }
    .rows .no { font: var(--ecms-font-caption); color: var(--ecms-text-2); flex: none; min-inline-size: 3em; }
    .rows .issues { color: var(--ecms-bad); font: var(--ecms-font-caption); }
    .sum { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2) var(--ecms-space-4); font: var(--ecms-font-label); }
    .sum span { display: inline-flex; align-items: center; gap: var(--ecms-space-1); }
    .sum tui-icon { font-size: 18px; }
    .sum .ok { color: var(--ecms-ok); } .sum .bad { color: var(--ecms-bad); }
  `],
  template: `
    <div class="dialog-form" [attr.data-testid]="TID.bank.importDialog">
      <p class="hint">{{ 'learning.import.hint' | transloco }}</p>
      <div><button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.download" (click)="template()">{{ 'learning.import.template' | transloco }}</button></div>
      @if (!preview()) {
        <ecms-file-drop accept=".xlsx" [maxSizeMb]="5" [testId]="TID.bank.importFile" (file)="upload($event)" />
        @if (busy()) { <p class="hint" role="status">{{ 'learning.import.reading' | transloco }}</p> }
      } @else {
        <div class="sum" role="status">
          <span><tui-icon class="ok" icon="@tui.circle-check" />{{ 'learning.import.valid' | transloco: { n: preview()!.valid } }}</span>
          <span><tui-icon class="bad" icon="@tui.circle-alert" />{{ 'learning.import.invalid' | transloco: { n: preview()!.invalid } }}</span>
        </div>
        <ul class="rows">
          @for (r of preview()!.rows; track r.row) {
            <li [class.bad]="r.issues.length">
              <span class="no">{{ 'learning.import.row' | transloco: { n: r.row } }}</span>
              <span>
                @if (r.question) { <span dir="auto">{{ stem(r.question.stem) }}</span> }
                @if (r.duplicateOf) { <span class="hint"> — {{ 'learning.import.duplicate' | transloco }}</span> }
                @if (r.issues.length) { <span class="issues" style="display: block">{{ r.issues.join('، ') }}</span> }
              </span>
            </li>
          }
        </ul>
      }
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.cancel' | transloco }}</button>
        @if (preview()) {
          <button tuiButton type="button" appearance="accent" [loading]="busy()" [disabled]="!preview()!.valid" (click)="commit()" [attr.data-testid]="TID.bank.importCommit">
            {{ 'learning.import.commit' | transloco: { n: preview()!.valid } }}
          </button>
        }
      </div>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportQuestionsDialog {
  protected readonly ctx = dialogContext<ImportQuestionsData, number>();
  protected readonly TID = LRN_TID;
  private readonly api = inject(LearningApi);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  protected readonly preview = signal<LrnQuestionImportPreview | null>(null);
  protected readonly busy = signal(false);
  protected readonly stem = (d: Parameters<typeof docPreview>[0]) => docPreview(d, 120);

  protected async template(): Promise<void> {
    try {
      const blob = await this.api.template(this.i18n.lang());
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${this.i18n.t('learning.import.templateName')}.xlsx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (e) {
      this.toast.error(e);
    }
  }

  protected async upload(file: File): Promise<void> {
    this.busy.set(true);
    try {
      this.preview.set(await this.api.importQuestions(this.ctx.data.bank.id, file));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  protected async commit(): Promise<void> {
    const p = this.preview();
    if (!p) return;
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const r = await this.api.commitImport(p.jobId);
      this.toast.success(this.i18n.t('learning.import.done', { n: r.created }));
      this.ctx.close(r.created);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
