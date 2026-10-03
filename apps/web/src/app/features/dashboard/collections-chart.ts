import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '../../core/i18n/i18n.service';

export interface MonthAmount { month: string; amount: number }

interface Bar {
  key: string;
  month: string;
  amount: number;
  x: number;
  y: number;
  w: number;
  h: number;
  path: string;
  /** center of the bar in reading order, % of the plot width (for the HTML tooltip/labels) */
  startPct: number;
}

const W = 600;
const H = 200;
const PAD_TOP = 24;
const PAD_BOTTOM = 28;
const GAP = 10;
const RADIUS = 4;

/** Rounded top corners (4px data-end), flat on the baseline. */
function barPath(x: number, y: number, w: number, h: number): string {
  if (h <= 0) return '';
  const r = Math.min(RADIUS, w / 2, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

/**
 * Collections per month — a single-series inline SVG bar chart (no chart library). Time runs in reading
 * direction (mirrored in RTL), the latest month is direct-labeled, every bar has a hover/focus tooltip and a
 * visually-hidden table carries the same numbers for screen readers.
 */
@Component({
  selector: 'ecms-collections-chart',
  imports: [...I18N_PIPES],
  template: `
    <div class="chart" (mouseleave)="hover.set(null)">
      <svg [attr.viewBox]="'0 0 ' + W + ' ' + H" preserveAspectRatio="none" class="plot" aria-hidden="true">
        <line class="baseline" x1="0" [attr.x2]="W" [attr.y1]="baseY" [attr.y2]="baseY" />
        @for (b of bars(); track b.key; let i = $index) {
          <path class="bar" [class.active]="hover() === i" [class.latest]="i === bars().length - 1" [attr.d]="b.path" />
          <rect class="hit" [attr.x]="b.x - GAP / 2" y="0" [attr.width]="b.w + GAP" [attr.height]="H" (mouseenter)="hover.set(i)" />
        }
      </svg>
      <div class="labels" aria-hidden="true">
        @for (b of bars(); track b.key; let i = $index) {
          <span class="month" [style.inset-inline-start.%]="b.startPct">{{ b.month | appDate: 'month' }}</span>
          @if (i === bars().length - 1 || hover() === i) {
            <span class="value num" [style.inset-inline-start.%]="b.startPct" [style.inset-block-start.px]="valueTop(b)">{{ b.amount | money }}</span>
          }
        }
      </div>
      <div class="focusables">
        @for (b of bars(); track b.key; let i = $index) {
          <button type="button" class="focus-target" [style.inset-inline-start.%]="b.startPct" (focus)="hover.set(i)" (blur)="hover.set(null)"
                  [attr.aria-label]="(b.month | appDate: 'month') + ': ' + (b.amount | money)"></button>
        }
      </div>
      @if (hovered(); as h) {
        <div class="tooltip" role="status" [style.inset-inline-start.%]="h.startPct">
          <span class="tt-month">{{ h.month | appDate: 'month' }}</span>
          <strong class="num">{{ h.amount | money }}</strong>
        </div>
      }
      <table class="sr-only">
        <caption>{{ caption() }}</caption>
        <tbody>
          @for (b of data(); track b.month) { <tr><th scope="row">{{ b.month | appDate: 'month' }}</th><td>{{ b.amount | money }}</td></tr> }
        </tbody>
      </table>
    </div>
  `,
  styles: `
    :host { display: block; }
    .chart { position: relative; block-size: 220px; }
    .plot { inline-size: 100%; block-size: 200px; display: block; overflow: visible; }
    .baseline { stroke: var(--mat-sys-outline-variant); stroke-width: 1; vector-effect: non-scaling-stroke; }
    .bar { fill: color-mix(in srgb, var(--mat-sys-primary) 55%, var(--mat-sys-surface)); transition: fill .12s; }
    .bar.latest { fill: var(--mat-sys-primary); }
    .bar.active { fill: color-mix(in srgb, var(--mat-sys-primary) 80%, var(--mat-sys-on-surface)); }
    .hit { fill: transparent; }
    .labels, .focusables { position: absolute; inset: 0; pointer-events: none; }
    .month, .value, .focus-target { position: absolute; transform: translateX(-50%); white-space: nowrap; }
    :host-context([dir='rtl']) .month, :host-context([dir='rtl']) .value, :host-context([dir='rtl']) .focus-target,
    :host-context([dir='rtl']) .tooltip { transform: translateX(50%); }
    .month { inset-block-end: 0; font-size: .75rem; color: var(--mat-sys-on-surface-variant); }
    .value { font-size: .75rem; font-weight: 700; color: var(--mat-sys-on-surface); }
    .focus-target { inset-block-start: 0; inline-size: 40px; block-size: 200px; opacity: 0; pointer-events: none; border: 0; padding: 0; }
    .focus-target:focus-visible { opacity: 1; background: transparent; outline: 2px solid var(--mat-sys-primary); border-radius: 6px; }
    .tooltip {
      position: absolute; inset-block-start: 0; transform: translateX(-50%); pointer-events: none; z-index: 1;
      display: flex; flex-direction: column; align-items: center; padding: 4px 10px; border-radius: 8px;
      background: var(--mat-sys-inverse-surface); color: var(--mat-sys-inverse-on-surface); font-size: .8rem; box-shadow: 0 4px 12px rgb(0 0 0 / 18%);
    }
    .tt-month { opacity: .85; }
    .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    @media (prefers-reduced-motion: reduce) { .bar { transition: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CollectionsChart {
  private i18n = inject(I18nService);
  protected readonly W = W;
  protected readonly H = H;
  protected readonly GAP = GAP;
  protected readonly baseY = H - PAD_BOTTOM;

  readonly data = input<MonthAmount[]>([]);
  readonly caption = input('');
  protected readonly hover = signal<number | null>(null);

  protected readonly bars = computed<Bar[]>(() => {
    const data = [...this.data()].sort((a, b) => a.month.localeCompare(b.month));
    const n = data.length;
    if (!n) return [];
    const max = Math.max(...data.map((d) => d.amount), 1);
    const slot = W / n;
    const w = Math.max(8, Math.min(72, slot - GAP));
    const plotH = this.baseY - PAD_TOP;
    const rtl = this.i18n.dir() === 'rtl';
    return data.map((d, i) => {
      const h = Math.max(d.amount > 0 ? 2 : 0, (d.amount / max) * plotH);
      const center = slot * i + slot / 2;
      const cx = rtl ? W - center : center;
      const x = cx - w / 2;
      const y = this.baseY - h;
      return {
        key: d.month, month: d.month.length === 7 ? `${d.month}-01` : d.month, amount: d.amount,
        x, y, w, h, path: barPath(x, y, w, h), startPct: ((i + 0.5) / n) * 100,
      };
    });
  });
  protected readonly hovered = computed(() => {
    const i = this.hover();
    return i === null ? null : (this.bars()[i] ?? null);
  });

  /** value label just above the bar top (SVG units → px: the plot is 200px high) */
  protected valueTop(b: Bar): number {
    return Math.max(0, b.y - 20);
  }
}
