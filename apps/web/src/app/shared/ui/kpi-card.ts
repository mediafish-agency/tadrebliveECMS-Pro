import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** OWNER: F2. Stub — keep class name, selector and inputs (label, value, icon, tone, hint). */
@Component({
  selector: 'ecms-kpi-card',
  template: '<ng-content />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KpiCard {
  readonly label = input('');
  readonly value = input<string | number | null>(null);
  readonly icon = input('insights');
  readonly tone = input<'primary' | 'ok' | 'warn' | 'bad' | 'info'>('primary');
  readonly hint = input<string | null>(null);
}
