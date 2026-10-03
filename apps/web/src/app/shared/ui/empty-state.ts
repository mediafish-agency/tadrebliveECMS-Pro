import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** OWNER: F2. Stub — keep class name, selector and inputs (icon, title, message). */
@Component({
  selector: 'ecms-empty-state',
  template: '<ng-content />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmptyState {
  readonly icon = input('inbox');
  readonly title = input('');
  readonly message = input('');
}
