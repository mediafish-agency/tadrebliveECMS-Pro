import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, type ImportColumn, type ImportOptions } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { ImportStore, type ImportField } from './import-store';

const SKIP = '';

/** Step 2 — ربط الأعمدة: one row per file column → importable field (+ lookup key for relations), options, save as template. */
@Component({
  selector: 'ecms-import-step-mapping',
  imports: [
    FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressBarModule, MatSelectModule,
    MatTooltipModule, TranslocoDirective, ...I18N_PIPES,
  ],
  templateUrl: './step-mapping.html',
  styleUrl: './step-mapping.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportStepMapping {
  protected store = inject(ImportStore);
  protected readonly TID = TID;
  protected readonly SKIP = SKIP;
  protected readonly templateDraft = signal('');
  protected readonly dateOrders: ImportOptions['dateOrder'][] = ['dmy', 'ymd', 'mdy'];
  protected readonly onExistingChoices: ImportOptions['onExisting'][] = ['update', 'skip', 'error'];
  protected readonly onErrorChoices: ImportOptions['onError'][] = ['abort', 'skip'];

  protected entry(col: ImportColumn) {
    return this.store.mapping()[col.index] ?? null;
  }

  protected fieldOf(col: ImportColumn): ImportField | null {
    const e = this.entry(col);
    return e ? (this.store.fieldByKey().get(e.field) ?? null) : null;
  }

  /** a field already mapped to another column is disabled here */
  protected usedElsewhere(field: ImportField, col: ImportColumn): boolean {
    const at = this.store.usedFields().get(field.key);
    return at !== undefined && at !== col.index;
  }

  protected onField(col: ImportColumn, value: string) {
    this.store.setField(col.index, value === SKIP ? null : value);
  }

  protected onLookup(col: ImportColumn, value: string) {
    this.store.setLookupKey(col.index, value === SKIP ? null : value);
  }

  protected onUpsert(value: string) {
    this.store.setOption('upsertKey', value === SKIP ? null : value);
  }

  protected onHeaderRow(value: string, sheet: string) {
    const n = Math.max(1, Math.min(50, Math.trunc(Number(value) || 1)));
    this.store.changeSheet(sheet, n);
  }

  protected saveTemplate() {
    const name = this.templateDraft().trim();
    if (!name) return;
    this.store.templateName.set(name);
    this.templateDraft.set('');
  }
}
