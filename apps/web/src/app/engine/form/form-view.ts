import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** OWNER: F2. Generic form built from ModelDef.form (or all writable fields). <ecms-form-view model="teacher" recordId="new" /> */
@Component({
  selector: 'ecms-form-view',
  template: '<p>{{ model() }} form (stub)</p>',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FormView {
  readonly model = input.required<string>();
  readonly recordId = input.required<string>();
}
