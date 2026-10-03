import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, normalizeArabic, type ImportRowError } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '../../core/i18n/i18n.service';
import { ImportStore } from './import-store';

const ALL = -1;

/** Step 3 — المراجعة: dry-run summary, filterable errors table, error file, commit (all / valid rows only). */
@Component({
  selector: 'ecms-import-step-review',
  imports: [MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressBarModule, MatSelectModule, TranslocoDirective, ...I18N_PIPES],
  template: `
    <div class="wrap" *transloco="let t">
      @if (store.validation(); as v) {
        <div class="cards">
          <div class="card ok">
            <mat-icon>check_circle</mat-icon>
            <strong class="num" [attr.data-testid]="TID.import.validCount">{{ v.valid | num }}</strong>
            <span>{{ t('import.review.valid') }}</span>
          </div>
          <div class="card" [class.bad]="v.invalid > 0">
            <mat-icon>{{ v.invalid ? 'error' : 'task_alt' }}</mat-icon>
            <strong class="num" [attr.data-testid]="TID.import.invalidCount">{{ v.invalid | num }}</strong>
            <span>{{ t('import.review.invalid') }}</span>
          </div>
          <div class="card">
            <mat-icon>add_circle</mat-icon>
            <strong class="num">{{ v.toCreate | num }}</strong>
            <span>{{ t('import.review.toCreate') }}</span>
          </div>
          <div class="card">
            <mat-icon>sync</mat-icon>
            <strong class="num">{{ v.toUpdate | num }}</strong>
            <span>{{ t('import.review.toUpdate') }}</span>
          </div>
        </div>
        <p class="summary">{{ t('import.review.summary', { valid: (v.valid | num), invalid: (v.invalid | num) }) }}</p>

        @if (v.errors.length) {
          <section class="errors">
            <div class="errors-head">
              <h3>{{ t('import.review.errorsTitle') }}</h3>
              <mat-form-field appearance="outline" subscriptSizing="dynamic">
                <mat-label>{{ t('import.review.filterColumn') }}</mat-label>
                <mat-select [value]="column()" (selectionChange)="column.set($event.value)">
                  <mat-option [value]="ALL">{{ t('common.all') }}</mat-option>
                  @for (c of errorColumns(); track c.key) { <mat-option [value]="c.key">{{ c.label }}</mat-option> }
                </mat-select>
              </mat-form-field>
              <mat-form-field appearance="outline" subscriptSizing="dynamic">
                <mat-label>{{ t('common.search') }}</mat-label>
                <mat-icon matIconPrefix>search</mat-icon>
                <input matInput [value]="text()" (input)="text.set($any($event.target).value)" autocomplete="off" />
              </mat-form-field>
              <button mat-stroked-button type="button" (click)="store.downloadErrors()" [disabled]="store.busy() === 'download'">
                <mat-icon>download</mat-icon>{{ t('import.review.downloadErrors') }}
              </button>
            </div>
            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{{ t('import.review.row') }}</th><th>{{ t('import.review.column') }}</th>
                    <th>{{ t('import.review.value') }}</th><th>{{ t('import.review.message') }}</th>
                  </tr>
                </thead>
                <tbody>
                  @for (e of filtered(); track $index) {
                    <tr>
                      <td class="num">{{ e.row | num }}</td>
                      <td>{{ columnLabel(e) }}</td>
                      <td class="value" dir="auto">{{ display(e.value) }}</td>
                      <td class="msg">{{ e.message | l }}</td>
                    </tr>
                  } @empty {
                    <tr><td colspan="4" class="muted">{{ t('import.review.noMatch') }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
            @if (v.invalid > v.errors.length) {
              <p class="muted">{{ t('import.review.truncated', { shown: (v.errors.length | num), total: (v.invalid | num) }) }}</p>
            }
          </section>
        }

        <div class="actions">
          <button mat-button type="button" (click)="store.step.set(1)">
            <mat-icon class="rtl-flip">arrow_back</mat-icon>{{ t('import.review.backToMapping') }}
          </button>
          <span class="spacer"></span>
          @if (v.invalid > 0) {
            <button mat-flat-button type="button" (click)="store.commit(true)" [disabled]="!v.valid || !!store.busy()" [attr.data-testid]="TID.import.commit">
              <mat-icon>playlist_add_check</mat-icon>{{ t('import.review.commitValid', { n: (v.valid | num) }) }}
            </button>
          } @else {
            <button mat-flat-button type="button" (click)="store.commit(false)" [disabled]="!v.valid || !!store.busy()" [attr.data-testid]="TID.import.commit">
              <mat-icon>file_download_done</mat-icon>{{ t('import.review.commit', { n: (v.valid | num) }) }}
            </button>
          }
        </div>
        @if (store.busy() === 'commit') {
          <mat-progress-bar mode="indeterminate" />
          <p class="muted center">{{ t('import.review.committing') }}</p>
        }
      }
    </div>
  `,
  styles: `
    .wrap { display: flex; flex-direction: column; gap: 12px; padding-block: 8px; }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }
    .card {
      display: grid; grid-template-columns: auto 1fr; grid-template-rows: auto auto; column-gap: 8px; align-items: center;
      padding: 12px 14px; border-radius: 14px; border: 1px solid var(--mat-sys-outline-variant); background: var(--mat-sys-surface);
      mat-icon { grid-row: span 2; color: var(--mat-sys-on-surface-variant); }
      strong { font-size: 1.6rem; line-height: 1.1; }
      span { font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
      &.ok mat-icon, &.ok strong { color: #2e7d32; }
      &.bad { border-color: var(--mat-sys-error); }
      &.bad mat-icon, &.bad strong { color: var(--mat-sys-error); }
    }
    .summary { margin: 0; font-weight: 600; }
    .errors { padding: 12px; border-radius: 12px; border: 1px solid var(--mat-sys-outline-variant); background: var(--mat-sys-surface); }
    .errors-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-block-end: 8px;
      h3 { margin: 0; font-size: 1rem; flex: 1 1 100%; } }
    .table-wrap { overflow: auto; max-block-size: 420px; }
    table { inline-size: 100%; border-collapse: collapse; font-size: .875rem; }
    th, td { padding: 6px 8px; text-align: start; border-block-end: 1px solid var(--mat-sys-outline-variant); vertical-align: top; }
    th { position: sticky; inset-block-start: 0; background: var(--mat-sys-surface); font-weight: 600; color: var(--mat-sys-on-surface-variant); }
    .value { max-inline-size: 220px; overflow-wrap: anywhere; font-family: inherit; }
    .msg { color: var(--mat-sys-error); }
    .muted { color: var(--mat-sys-on-surface-variant); }
    .center { text-align: center; }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; .spacer { flex: 1; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ImportStepReview {
  protected store = inject(ImportStore);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly ALL = ALL;
  protected readonly column = signal<number>(ALL);
  protected readonly text = signal('');

  private readonly headers = computed(() => new Map(this.store.columns().map((c) => [c.index, c.header])));

  protected readonly errorColumns = computed(() => {
    const seen = new Map<number, string>();
    for (const e of this.store.validation()?.errors ?? []) {
      const key = e.column ?? ALL - 1;
      if (!seen.has(key)) seen.set(key, this.columnLabel(e));
    }
    return [...seen].map(([key, label]) => ({ key, label }));
  });

  protected readonly filtered = computed(() => {
    const col = this.column();
    const q = normalizeArabic(this.text().trim());
    return (this.store.validation()?.errors ?? []).filter((e) => {
      if (col !== ALL && (e.column ?? ALL - 1) !== col) return false;
      if (!q) return true;
      const hay = normalizeArabic(`${e.row} ${this.columnLabel(e)} ${this.display(e.value)} ${this.i18n.l(e.message)}`);
      return hay.includes(q);
    });
  });

  protected columnLabel(e: ImportRowError): string {
    if (e.column !== undefined && this.headers().has(e.column)) return this.headers().get(e.column) || `#${e.column + 1}`;
    const f = e.field ? this.store.fieldByKey().get(e.field) : undefined;
    return f ? this.i18n.l(f.label) : (e.field ?? '—');
  }

  protected display(v: unknown): string {
    if (v === null || v === undefined || v === '') return '—';
    return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
}
