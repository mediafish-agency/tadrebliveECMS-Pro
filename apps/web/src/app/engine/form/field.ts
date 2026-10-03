import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** OWNER: F2. Renders label + widget + errors for a registry field of the enclosing FormStore. <ecms-field name="phone" /> */
@Component({
  selector: 'ecms-field',
  template: '<span>{{ name() }}</span>',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FieldWidget {
  readonly name = input.required<string>();
  /** optional label override */
  readonly label = input<string | null>(null);
  readonly readonly = input(false);
}
