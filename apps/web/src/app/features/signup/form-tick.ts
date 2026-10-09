import type { Signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import type { FormGroup } from '@angular/forms';
import { map, merge } from 'rxjs';

/**
 * A signal that changes on every event of a form group AND of each of its controls. The group's own `events` is not
 * enough: once the group is touched, a control's later touched change (a blur, `markAllAsTouched()`) emits on the
 * control only, so an error computed from the group's events would never show. Call in an injection context.
 */
export function formTick(form: FormGroup): Signal<number> {
  return toSignal(merge(form.events, ...Object.values(form.controls).map((c) => c.events)).pipe(map((_, i) => i)), { initialValue: -1 });
}
