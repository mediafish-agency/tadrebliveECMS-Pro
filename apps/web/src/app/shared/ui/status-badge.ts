import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** OWNER: F2. Stub — keep class name, selector and inputs (value, options). */
@Component({
  selector: 'ecms-status-badge',
  template: '<ng-content />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatusBadge {
  readonly value = input<string | null>(null);
  readonly options = input<import('@ecms/shared').SelectionOption[]>([]);
}
