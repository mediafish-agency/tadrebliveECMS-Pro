import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TuiButton, TuiDataList, TuiDropdown, TuiIcon, TuiInput, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiChip, TuiProgress, TuiSelect } from '@taiga-ui/kit';
import { TranslocoDirective } from '@jsverse/transloco';
import { TID, normalizeArabic, type ImportRowError } from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ImportStore } from './import-store';

const ALL = -1;
/** errors without a column (row-level) */
const NO_COLUMN = ALL - 1;

/** Step 3 — المراجعة: dry-run summary, filterable errors table, error file, commit (all / valid rows only). */
@Component({
  selector: 'ecms-import-step-review',
  imports: [
    FormsModule, TuiButton, TuiButtonLoading, TuiChevron, TuiChip, TuiDataList, TuiDropdown, TuiIcon, TuiInput, TuiLabel,
    TuiNotification, TuiProgress, TuiSelect, TuiTextfield, TranslocoDirective, ...I18N_PIPES,
  ],
  template: `
    <div class="wrap" *transloco="let t">
      @if (store.validation(); as v) {
        <div class="kpis stagger">
          <div class="kpi ok">
            <span class="kpi-icon" aria-hidden="true"><tui-icon icon="@tui.circle-check" /></span>
            <span class="kpi-label">{{ t('import.review.valid') }}</span>
            <strong class="kpi-value num" [attr.data-testid]="TID.import.validCount">{{ v.valid | num }}</strong>
          </div>
          <div class="kpi" [class.signal]="v.invalid > 0">
            <span class="kpi-icon" aria-hidden="true"><tui-icon [icon]="v.invalid ? '@tui.circle-alert' : '@tui.circle-check-big'" /></span>
            <span class="kpi-label">{{ t('import.review.invalid') }}</span>
            <strong class="kpi-value num" [attr.data-testid]="TID.import.invalidCount">{{ v.invalid | num }}</strong>
          </div>
          <div class="kpi">
            <span class="kpi-icon" aria-hidden="true"><tui-icon icon="@tui.circle-plus" /></span>
            <span class="kpi-label">{{ t('import.review.toCreate') }}</span>
            <strong class="kpi-value num">{{ v.toCreate | num }}</strong>
          </div>
          <div class="kpi">
            <span class="kpi-icon" aria-hidden="true"><tui-icon icon="@tui.refresh-ccw" /></span>
            <span class="kpi-label">{{ t('import.review.toUpdate') }}</span>
            <strong class="kpi-value num">{{ v.toUpdate | num }}</strong>
          </div>
        </div>

        <div tuiNotification size="m" [appearance]="v.invalid ? 'warning' : 'positive'" [icon]="v.invalid ? '@tui.triangle-alert' : '@tui.circle-check'">
          {{ t('import.review.summary', { valid: (v.valid | num), invalid: (v.invalid | num) }) }}
        </div>

        @if (v.errors.length) {
          <section class="errors">
            <header class="errors-head">
              <h3>{{ t('import.review.errorsTitle') }}</h3>
              <span tuiChip size="xs" appearance="negative" class="num">{{ v.invalid | num }}</span>
              <span class="spacer"></span>
              <button tuiButton appearance="secondary" size="s" type="button" iconStart="@tui.download"
                      [loading]="store.busy() === 'download'" (click)="store.downloadErrors()">
                {{ t('import.review.downloadErrors') }}
              </button>
            </header>
            <div class="filters">
              <tui-textfield tuiChevron class="col-filter" [stringify]="columnName()">
                <label tuiLabel>{{ t('import.review.filterColumn') }}</label>
                <input tuiSelect [ngModel]="column()" (ngModelChange)="column.set($event ?? ALL)" />
                <tui-data-list *tuiDropdown>
                  <button tuiOption type="button" [value]="ALL">{{ t('common.all') }}</button>
                  @for (c of errorColumns(); track c.key) { <button tuiOption type="button" [value]="c.key">{{ c.label }}</button> }
                </tui-data-list>
              </tui-textfield>
              <tui-textfield class="search" iconStart="@tui.search">
                <label tuiLabel>{{ t('common.search') }}</label>
                <input tuiInput [ngModel]="text()" (ngModelChange)="text.set($event ?? '')" autocomplete="off" />
              </tui-textfield>
            </div>
            <div class="table-wrap">
              <table class="ecms-table">
                <thead>
                  <tr>
                    <th class="num-col">{{ t('import.review.row') }}</th><th>{{ t('import.review.column') }}</th>
                    <th>{{ t('import.review.value') }}</th><th>{{ t('import.review.message') }}</th>
                  </tr>
                </thead>
                <tbody>
                  @for (e of filtered(); track $index) {
                    <tr>
                      <td class="num num-col">{{ e.row | num }}</td>
                      <td class="col-name">{{ columnLabel(e) }}</td>
                      <td class="value" dir="auto">{{ display(e.value) }}</td>
                      <td class="msg"><tui-icon icon="@tui.circle-alert" class="msg-icon" aria-hidden="true" />{{ e.message | l }}</td>
                    </tr>
                  } @empty {
                    <tr><td colspan="4" class="empty">{{ t('import.review.noMatch') }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
            @if (v.invalid > v.errors.length) {
              <p class="note">{{ t('import.review.truncated', { shown: (v.errors.length | num), total: (v.invalid | num) }) }}</p>
            }
          </section>
        }

        @if (store.busy() === 'commit') {
          <div class="committing" role="status">
            <progress tuiProgressBar size="xs"></progress>
            <span>{{ t('import.review.committing') }}</span>
          </div>
        }

        <footer class="actions">
          <button tuiButton appearance="flat" type="button" iconStart="@tui.arrow-left" class="back" (click)="store.step.set(1)"
                  [disabled]="store.busy() === 'commit'">
            {{ t('import.review.backToMapping') }}
          </button>
          <span class="spacer"></span>
          @if (v.invalid > 0) {
            <button tuiButton appearance="accent" type="button" iconStart="@tui.list-todo" [loading]="store.busy() === 'commit'"
                    (click)="store.commit(true)" [disabled]="!v.valid || (!!store.busy() && store.busy() !== 'commit')" [attr.data-testid]="TID.import.commit">
              {{ t('import.review.commitValid', { n: (v.valid | num) }) }}
            </button>
          } @else {
            <button tuiButton appearance="accent" type="button" iconStart="@tui.file-check" [loading]="store.busy() === 'commit'"
                    (click)="store.commit(false)" [disabled]="!v.valid || (!!store.busy() && store.busy() !== 'commit')" [attr.data-testid]="TID.import.commit">
              {{ t('import.review.commit', { n: (v.valid | num) }) }}
            </button>
          }
        </footer>
      }
    </div>
  `,
  styles: `
    .wrap { display: flex; flex-direction: column; gap: var(--ecms-space-4); }

    .kpis { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 190px), 1fr)); gap: var(--ecms-space-3); }
    .kpi {
      position: relative; overflow: hidden; display: grid; grid-template-columns: 1fr auto; grid-template-areas: 'label icon' 'value icon';
      align-items: center; gap: 2px var(--ecms-space-2); padding: var(--ecms-space-4) var(--ecms-space-4) var(--ecms-space-4);
      border-radius: var(--ecms-radius-l); border: 1px solid var(--ecms-border); background: var(--ecms-surface);
      &::after {
        content: ''; position: absolute; inset-inline-start: var(--ecms-space-4); inset-block-end: 0; inline-size: 36px; block-size: 3px;
        background: var(--ecms-ink); border-radius: 3px 3px 0 0;
      }
    }
    .kpi-label { grid-area: label; color: var(--ecms-text-2); font: var(--tui-typography-body-s); }
    .kpi-value { grid-area: value; font-size: 28px; line-height: 1.15; font-weight: 600; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
    .kpi-icon {
      grid-area: icon; display: grid; place-items: center; inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m);
      background: var(--ecms-ink-soft); color: var(--ecms-text-2);
      tui-icon { font-size: 24px; }
    }
    .kpi.ok .kpi-icon { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .kpi.ok::after { background: var(--ecms-ok); }
    .kpi.signal::after { background: var(--ecms-signal); }
    .kpi.signal .kpi-value { color: var(--ecms-signal); }
    .kpi.signal .kpi-icon { background: var(--ecms-signal-soft); color: var(--ecms-signal); }

    .errors {
      display: flex; flex-direction: column; gap: var(--ecms-space-3);
      padding: var(--ecms-space-4); border-radius: var(--ecms-radius-m); border: 1px solid var(--ecms-border); background: var(--ecms-surface);
    }
    .errors-head { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2);
      h3 { margin: 0; font: var(--tui-typography-heading-h6); } .spacer { flex: 1; } }
    .filters { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2) var(--ecms-space-3); }
    .col-filter { flex: 0 1 240px; min-inline-size: 180px; }
    .search { flex: 1 1 220px; }

    .table-wrap { inline-size: 0; min-inline-size: 100%; overflow: auto; max-block-size: 440px; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .ecms-table {
      inline-size: 100%; border-collapse: collapse; font: var(--tui-typography-body-s);
      th {
        position: sticky; inset-block-start: 0; z-index: 1; text-align: start; font-weight: 500; color: var(--ecms-text-2);
        background: var(--ecms-surface); box-shadow: inset 0 -1px 0 var(--ecms-border); padding: 10px 14px; white-space: nowrap;
      }
      td { padding: 10px 14px; border-block-start: 1px solid var(--ecms-border); vertical-align: top; }
      tbody tr:first-child td { border-block-start: 0; }
      tbody tr { transition: background var(--ecms-dur); }
      tbody tr:hover { background: var(--ecms-surface-2); }
      tbody tr:hover td:first-child { box-shadow: inset calc(3px * var(--tui-inline, 1)) 0 0 var(--ecms-signal); }
    }
    .num-col { inline-size: 1%; white-space: nowrap; text-align: end; font-variant-numeric: tabular-nums; }
    .col-name { font-weight: 500; white-space: nowrap; }
    .value { min-inline-size: 120px; max-inline-size: 240px; overflow-wrap: anywhere; color: var(--ecms-text-2); }
    .msg { color: var(--ecms-bad); min-inline-size: 200px; }
    .msg-icon { font-size: 18px; margin-inline-end: 6px; vertical-align: -3px; }
    .empty { text-align: center; color: var(--ecms-text-2); padding: var(--ecms-space-5); }
    .note { margin: 0; color: var(--ecms-text-2); font: var(--tui-typography-body-s); }

    .committing { display: flex; flex-direction: column; gap: var(--ecms-space-2); align-items: center; color: var(--ecms-text-2);
      progress { inline-size: 100%; } }
    .actions {
      display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2);
      padding-block-start: var(--ecms-space-4); border-block-start: 1px solid var(--ecms-border);
      .spacer { flex: 1; }
    }
    .back::before { transform: scaleX(var(--tui-inline, 1)); }
    @media (max-width: 599.98px) {
      .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .kpi { padding: var(--ecms-space-3); }
      .kpi-value { font-size: 24px; }
      .kpi-icon { inline-size: 32px; block-size: 32px; tui-icon { font-size: 20px; } }
      .errors { padding: var(--ecms-space-3); }
      .col-filter, .search { flex: 1 1 100%; }
      .actions { flex-direction: column-reverse; align-items: stretch; .spacer { display: none; } }
    }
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
      const key = e.column ?? NO_COLUMN;
      if (!seen.has(key)) seen.set(key, this.columnLabel(e));
    }
    return [...seen].map(([key, label]) => ({ key, label }));
  });

  protected readonly columnName = computed(() => {
    this.i18n.lang();
    const cols = this.errorColumns();
    return (k: number | null): string => (k === null ? '' : k === ALL ? this.i18n.t('common.all') : (cols.find((c) => c.key === k)?.label ?? ''));
  });

  protected readonly filtered = computed(() => {
    const col = this.column();
    const q = normalizeArabic(this.text().trim());
    return (this.store.validation()?.errors ?? []).filter((e) => {
      if (col !== ALL && (e.column ?? NO_COLUMN) !== col) return false;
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
