import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TuiAvatar, TuiSkeleton } from '@taiga-ui/kit';
import { symbolIcon } from './icons';

/**
 * Dashboard KPI tile (docs/DESIGN.md KPI recipe): label, big tabular value, hint, and the metric's icon in a square
 * TuiAvatar. A raised card (16px, elevation ring); wrapped in a link it lifts on hover (the dashboard does that).
 * tone="bad" is the red signal variant (overdue / money due): red value and icon tile. value null = skeleton.
 * Projected content goes under the hint (e.g. a sparkline).
 *   <ecms-kpi-card label="المحصّل الشهر ده" [value]="amount | money" icon="banknote" tone="ok" hint="+12% عن الشهر اللي فات" />
 */
@Component({
  selector: 'ecms-kpi-card',
  imports: [TuiAvatar, TuiSkeleton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-tone]': 'tone()', role: 'group', '[attr.aria-label]': 'label()', '[attr.aria-busy]': 'value() === null' },
  styles: `
    :host {
      --tone: var(--ecms-text-2); --tone-bg: var(--ecms-surface-2);
      position: relative; display: block; min-inline-size: 0;
      container-type: inline-size; /* the value scales with the tile (cqi), not the viewport */
      padding: var(--ecms-space-4) var(--ecms-space-5) var(--ecms-space-5);
      background: var(--ecms-surface); border-radius: var(--ecms-radius-l); box-shadow: var(--ecms-elevation-1);
      transition: box-shadow var(--ecms-dur) var(--ecms-ease), transform var(--ecms-dur) var(--ecms-ease);
    }
    :host([data-tone='ok']) { --tone: var(--ecms-ok); --tone-bg: var(--ecms-ok-bg); }
    :host([data-tone='warn']) { --tone: var(--ecms-warn); --tone-bg: var(--ecms-warn-bg); }
    :host([data-tone='info']) { --tone: var(--ecms-info); --tone-bg: var(--ecms-info-bg); }
    :host([data-tone='bad']) { --tone: var(--ecms-signal); --tone-bg: var(--ecms-signal-soft); }
    .tile { flex: 1; display: flex; flex-direction: column; gap: var(--ecms-space-1); min-inline-size: 0; }
    /* top-aligned: a label that wraps to two lines keeps the icon level with the other tiles' */
    .top { display: flex; align-items: flex-start; gap: var(--ecms-space-2); min-inline-size: 0; margin-block-end: var(--ecms-space-2); }
    .label { flex: 1; min-inline-size: 0; padding-block-start: 6px; color: var(--ecms-text-2); font: var(--ecms-font-label); }
    .icon { background: var(--tone-bg); color: var(--tone); }
    /* one line, never broken inside the amount or the currency («EGP 2,40|0», «ج.|م.»): the size shrinks from 28px so
       that --chars characters (≈ 0.56em each in Rubik 600 tabular) fit the tile's width */
    .value {
      display: block; font: var(--ecms-font-kpi); font-size: clamp(16px, calc(100cqi / (var(--chars, 6) * 0.58)), 28px);
      color: var(--ecms-text); font-variant-numeric: tabular-nums; white-space: nowrap;
    }
    :host-context(html[lang='en']) .value { letter-spacing: -0.02em; }
    :host([data-tone='bad']) .value { color: var(--ecms-signal); }
    .value.loading { align-self: flex-start; font-size: 24px; border-radius: var(--ecms-radius-s); }
    .hint { display: block; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
  `,
  template: `
    <div class="tile">
      <div class="top">
        <span class="label">{{ label() }}</span>
        @if (icon()) { <span class="icon" [tuiAvatar]="glyph()" size="s" [round]="false" aria-hidden="true"></span> }
      </div>
      @if (value() === null) {
        <span class="value loading" [tuiSkeleton]="true">000,000</span>
      } @else {
        <bdi class="value" [style.--chars]="chars()">{{ value() }}</bdi>
      }
      @if (hint()) { <span class="hint">{{ hint() }}</span> }
      <ng-content />
    </div>
  `,
})
export class KpiCard {
  readonly label = input('');
  readonly value = input<string | number | null>(null);
  readonly icon = input('chart-line');
  readonly tone = input<'primary' | 'ok' | 'warn' | 'bad' | 'info'>('primary');
  readonly hint = input<string | null>(null);
  protected readonly glyph = computed(() => symbolIcon(this.icon(), 'chart-line'));
  protected readonly chars = computed(() => Math.max(String(this.value() ?? '').length, 4));
}
