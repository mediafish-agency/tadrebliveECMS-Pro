import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** OWNER: F2. Route host for /m/:model — renders <ecms-list-view [model]>. Stub. */
@Component({
  selector: 'ecms-model-list-host',
  template: '<p style="padding:24px">{{ model() }} — list (stub)</p>',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModelListHost {
  readonly model = input.required<string>();
}

/** OWNER: F2. Route host for /m/:model/:id ('new' | id) — FORM_OVERRIDES[model] or generic <ecms-form-view>. Stub. */
@Component({
  selector: 'ecms-model-form-host',
  template: '<p style="padding:24px">{{ model() }} #{{ id() }} — form (stub)</p>',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModelFormHost {
  readonly model = input.required<string>();
  readonly id = input.required<string>();
}
