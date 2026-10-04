import { type Signal, computed } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import type { AbstractControl } from '@angular/forms';
import { map } from 'rxjs';

export interface FormState {
  dirty: Signal<boolean>;
  invalid: Signal<boolean>;
  pending: Signal<boolean>;
}

/**
 * Signals mirroring a reactive form's dirty/invalid/pending flags (zoneless + OnPush friendly).
 * Must be called in an injection context (field initializer / constructor).
 */
export function formState(control: AbstractControl): FormState {
  let n = 0;
  const tick = toSignal(control.events.pipe(map(() => ++n)), { initialValue: 0 });
  return {
    dirty: computed(() => (tick(), control.dirty)),
    invalid: computed(() => (tick(), control.invalid)),
    pending: computed(() => (tick(), control.pending)),
  };
}

/** Error key → core i18n key (for hand-written error text; Taiga's <tui-error> uses tuiValidationErrorsProvider). */
export function errorKey(control: AbstractControl | null | undefined): string | null {
  const e = control?.errors;
  if (!e) return null;
  if (e['required']) return 'errors.required';
  if (e['phone_eg']) return 'errors.phone_eg';
  if (e['slug']) return 'errors.slug';
  if (e['domain']) return 'errors.domain';
  if (e['minlength']) return 'errors.minLength';
  if (e['email']) return 'errors.validation';
  if (e['mismatch']) return 'errors.passwordMismatch';
  return 'errors.validation';
}
