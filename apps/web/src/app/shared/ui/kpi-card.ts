import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { useSymbolIcons } from './icons';

/**
 * Dashboard KPI tile. value null = loading (skeleton). Projected content goes under the hint (e.g. a sparkline).
 *   <ecms-kpi-card label="المحصّل الشهر ده" [value]="amount | money" icon="payments" tone="ok" hint="+12% عن الشهر اللي فات" />
 */
@Component({
  selector: 'ecms-kpi-card',
  imports: [MatIconModule, MatProgressBarModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-tone]': 'tone()', role: 'group', '[attr.aria-label]': 'label()' },
  styles: `
    :host {
      --tone: var(--mat-sys-primary); --tone-soft: var(--mat-sys-primary-container); --tone-on: var(--mat-sys-on-primary-container);
      display: flex; flex-direction: column; gap: 6px; min-inline-size: 0;
      padding: 16px; border-radius: 16px; background: var(--mat-sys-surface);
      border: 1px solid var(--mat-sys-outline-variant); position: relative; overflow: hidden;
    }
    :host::before { content: ''; position: absolute; inset-block: 0; inset-inline-start: 0; inline-size: 4px; background: var(--tone); }
    :host([data-tone='ok']) { --tone: light-dark(#1d7a3c, #8fd6a3); --tone-soft: light-dark(#e3f4e8, #17351f); --tone-on: light-dark(#1d6b35, #8fd6a3); }
    :host([data-tone='warn']) { --tone: light-dark(#b7791f, #f2c26b); --tone-soft: light-dark(#fff1d6, #3d2c0b); --tone-on: light-dark(#8a5300, #f2c26b); }
    :host([data-tone='bad']) { --tone: light-dark(#c4320a, #f4a29b); --tone-soft: light-dark(#fde4e2, #401614); --tone-on: light-dark(#b42318, #f4a29b); }
    :host([data-tone='info']) { --tone: light-dark(#1b4f8a, #9cc3ee); --tone-soft: light-dark(#e2ecf9, #13283f); --tone-on: light-dark(#1b4f8a, #9cc3ee); }
    .top { display: flex; align-items: center; gap: 10px; }
    .label { flex: 1; min-inline-size: 0; color: var(--mat-sys-on-surface-variant); font: var(--mat-sys-label-large); }
    .icon { inline-size: 40px; block-size: 40px; border-radius: 12px; display: grid; place-items: center; background: var(--tone-soft); color: var(--tone-on); flex: none; }
    .value { font: var(--mat-sys-headline-small); font-weight: 700; font-variant-numeric: tabular-nums; color: var(--mat-sys-on-surface); min-block-size: 36px; overflow-wrap: anywhere; }
    .hint { color: var(--mat-sys-on-surface-variant); font: var(--mat-sys-body-small); }
    .skeleton { block-size: 28px; inline-size: 60%; border-radius: 8px; background: var(--mat-sys-surface-container-high); animation: pulse 1.2s ease-in-out infinite; }
    @keyframes pulse { 50% { opacity: .45; } }
    @media (prefers-reduced-motion: reduce) { .skeleton { animation: none; } }
  `,
  template: `
    <div class="top">
      <span class="label">{{ label() }}</span>
      <span class="icon" aria-hidden="true"><mat-icon>{{ icon() }}</mat-icon></span>
    </div>
    @if (value() === null) {
      <div class="skeleton" aria-busy="true"></div>
    } @else {
      <bdi class="value">{{ value() }}</bdi>
    }
    @if (hint()) { <span class="hint">{{ hint() }}</span> }
    <ng-content />
  `,
})
export class KpiCard {
  readonly label = input('');
  readonly value = input<string | number | null>(null);
  readonly icon = input('insights');
  readonly tone = input<'primary' | 'ok' | 'warn' | 'bad' | 'info'>('primary');
  readonly hint = input<string | null>(null);
  constructor() {
    useSymbolIcons();
  }
}
