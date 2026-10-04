import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { symbolIcon } from './icons';

/**
 * Dashboard KPI tile (docs/DESIGN.md KPI recipe): label, big tabular value, hint and a short accent bar on the
 * inline-start edge. tone="bad" is the red signal variant (overdue / money due). value null = skeleton.
 * Projected content goes under the hint (e.g. a sparkline).
 *   <ecms-kpi-card label="المحصّل الشهر ده" [value]="amount | money" icon="payments" tone="ok" hint="+12% عن الشهر اللي فات" />
 */
@Component({
  selector: 'ecms-kpi-card',
  imports: [TuiIcon, TuiSkeleton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-tone]': 'tone()', role: 'group', '[attr.aria-label]': 'label()', '[attr.aria-busy]': 'value() === null' },
  styles: `
    :host {
      --tone: var(--ecms-text-2); --tone-bg: var(--ecms-surface-2); --bar: var(--ecms-ink);
      position: relative; display: block; overflow: hidden; min-inline-size: 0;
      padding-block: 18px 20px; padding-inline: 20px;
      background: var(--ecms-surface); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-l);
      transition: box-shadow var(--ecms-dur) var(--ecms-ease);
    }
    :host:hover { box-shadow: var(--ecms-elevation-2); }
    /* the showcase accent: a short charcoal bar on the inline-start bottom edge, red for money due / overdue */
    :host::after {
      content: ''; position: absolute; inset-inline-start: 20px; inset-block-end: 0; inline-size: 36px; block-size: 3px;
      border-start-start-radius: 3px; border-start-end-radius: 3px; background: var(--bar);
    }
    :host([data-tone='ok']) { --tone: var(--ecms-ok); --tone-bg: var(--ecms-ok-bg); }
    :host([data-tone='warn']) { --tone: var(--ecms-warn); --tone-bg: var(--ecms-warn-bg); }
    :host([data-tone='info']) { --tone: var(--ecms-info); --tone-bg: var(--ecms-info-bg); }
    :host([data-tone='bad']) { --tone: var(--ecms-signal); --tone-bg: var(--ecms-signal-soft); --bar: var(--ecms-signal); }
    .tile { display: flex; flex-direction: column; gap: 6px; min-inline-size: 0; }
    .top { display: flex; align-items: center; gap: var(--ecms-space-2); min-inline-size: 0; }
    .label { flex: 1; min-inline-size: 0; color: var(--ecms-text-2); font-size: 13px; line-height: 1.4; }
    .icon {
      flex: none; display: grid; place-items: center; inline-size: 30px; block-size: 30px; border-radius: 9px;
      background: var(--tone-bg); color: var(--tone);
    }
    .icon tui-icon { font-size: 18px; }
    .value {
      display: block; font-size: 30px; font-weight: 500; line-height: 1.2; letter-spacing: -0.02em; color: var(--ecms-text);
      font-variant-numeric: tabular-nums; overflow-wrap: anywhere;
    }
    :host([data-tone='bad']) .value { color: var(--ecms-signal); }
    .value.loading { align-self: flex-start; font-size: 26px; border-radius: var(--ecms-radius-s); }
    .hint { display: block; color: var(--ecms-text-3); font-size: 12px; line-height: 1.4; }
  `,
  template: `
    <div class="tile">
      <div class="top">
        <span class="label">{{ label() }}</span>
        @if (icon()) { <span class="icon" aria-hidden="true"><tui-icon [icon]="glyph()" /></span> }
      </div>
      @if (value() === null) {
        <span class="value loading" [tuiSkeleton]="true">000,000</span>
      } @else {
        <bdi class="value">{{ value() }}</bdi>
      }
      @if (hint()) { <span class="hint">{{ hint() }}</span> }
      <ng-content />
    </div>
  `,
})
export class KpiCard {
  readonly label = input('');
  readonly value = input<string | number | null>(null);
  readonly icon = input('insights');
  readonly tone = input<'primary' | 'ok' | 'warn' | 'bad' | 'info'>('primary');
  readonly hint = input<string | null>(null);
  protected readonly glyph = computed(() => symbolIcon(this.icon(), 'insights'));
}
