import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';

export interface MonthAmount { month: string; amount: number }

interface Bar {
  key: string;
  /** 'YYYY-MM-01' */
  month: string;
  /** short month name for the axis */
  short: string;
  amount: number;
  /** bar height, % of the plot */
  pct: number;
}

/**
 * Collections per month — a single-series bar chart in plain HTML/CSS (no chart library, no SVG stretching):
 * charcoal bars with the current (latest) month in signal red. Time runs in reading direction, so RTL mirrors it
 * for free. The latest month is direct-labeled, hovering a column shows its value, zero months keep a 2px stub on
 * the baseline, and a visually-hidden table carries the same numbers for screen readers.
 */
@Component({
  selector: 'ecms-collections-chart',
  imports: [...I18N_PIPES],
  template: `
    <div class="chart">
      <div class="plot" aria-hidden="true" (mouseleave)="hover.set(null)">
        @for (b of bars(); track b.key; let i = $index; let last = $last) {
          <div class="col" [class.latest]="last" [class.active]="hover() === i" (mouseenter)="hover.set(i)">
            <span class="value num" [class.shown]="last || hover() === i">{{ b.amount | money }}</span>
            <span class="bar" [class.zero]="!b.amount" [style.block-size.%]="b.pct"></span>
          </div>
        }
      </div>
      <div class="axis" aria-hidden="true">
        @for (b of bars(); track b.key; let i = $index; let last = $last) {
          <span class="month" [class.current]="last" [class.active]="hover() === i">{{ b.short }}</span>
        }
      </div>
      <table class="sr-only">
        <caption>{{ caption() }}</caption>
        <tbody>
          @for (b of bars(); track b.key) { <tr><th scope="row">{{ b.month | appDate: 'month' }}</th><td>{{ b.amount | money }}</td></tr> }
        </tbody>
      </table>
    </div>
  `,
  styles: `
    :host { display: block; }
    .chart { position: relative; }
    .plot {
      display: flex; align-items: stretch; gap: var(--ecms-space-2); block-size: 200px; padding-block-start: 24px;
      border-block-end: 1px solid var(--ecms-border-strong);
    }
    .col { position: relative; flex: 1 1 0; min-inline-size: 0; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; gap: 6px; cursor: default; }
    .col::before { content: ''; position: absolute; inset: -24px 0 0; border-radius: var(--ecms-radius-s) var(--ecms-radius-s) 0 0; background: transparent;
      transition: background-color var(--ecms-dur) var(--ecms-ease); }
    .col.active::before { background: var(--ecms-surface-2); }
    .bar {
      position: relative; inline-size: min(56px, 64%); min-block-size: 2px; border-radius: 4px 4px 0 0;
      background: var(--ecms-ink); opacity: .82; transition: opacity var(--ecms-dur) var(--ecms-ease);
    }
    .bar.zero { block-size: 2px !important; background: var(--ecms-border-strong); opacity: 1; }
    .col.active .bar { opacity: 1; }
    .col.latest .bar:not(.zero) { background: var(--ecms-signal); opacity: 1; }
    .value {
      position: relative; font-size: 12px; font-weight: 600; color: var(--ecms-text); white-space: nowrap; visibility: hidden;
      font-variant-numeric: tabular-nums;
    }
    .value.shown { visibility: visible; }
    .axis { display: flex; gap: var(--ecms-space-2); padding-block-start: var(--ecms-space-2); }
    .month { flex: 1 1 0; min-inline-size: 0; text-align: center; font-size: 12px; color: var(--ecms-text-2); overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .month.current { color: var(--ecms-text); font-weight: 600; }
    .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    @media (max-width: 599.98px) { .plot, .axis { gap: var(--ecms-space-1); } .plot { block-size: 170px; } .value { font-size: 11px; } }
    @media (prefers-reduced-motion: reduce) { .bar, .col::before { transition: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CollectionsChart {
  private i18n = inject(I18nService);

  readonly data = input<MonthAmount[]>([]);
  readonly caption = input('');
  protected readonly hover = signal<number | null>(null);

  protected readonly bars = computed<Bar[]>(() => {
    const data = [...this.data()].sort((a, b) => a.month.localeCompare(b.month));
    if (!data.length) return [];
    const max = Math.max(...data.map((d) => d.amount), 1);
    const fmt = new Intl.DateTimeFormat(this.i18n.locale(), { month: 'short', timeZone: 'Africa/Cairo' });
    return data.map((d) => {
      const month = d.month.length === 7 ? `${d.month}-01` : d.month;
      return {
        key: d.month,
        month,
        short: fmt.format(new Date(`${month.slice(0, 10)}T12:00:00Z`)),
        amount: d.amount,
        pct: d.amount > 0 ? Math.max(2, (d.amount / max) * 100) : 0,
      };
    });
  });
}
