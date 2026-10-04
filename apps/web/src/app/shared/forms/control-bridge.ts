import { ChangeDetectorRef, DestroyRef, inject, signal } from '@angular/core';
import { NgControl, type AbstractControl, type ValidatorFn } from '@angular/forms';

/**
 * Glue for custom form controls that wrap their own Taiga textfield:
 *  - registers the host component as the value accessor of the outer NgControl (no NG_VALUE_ACCESSOR cycle),
 *  - mirrors the outer control state into signals (OnPush/zoneless friendly),
 *  - tells the inner `<tui-textfield [invalid]>` / `<tui-error [error]>` when to show the OUTER control's errors.
 */
export class ControlBridge {
  readonly ngControl = inject(NgControl, { self: true, optional: true });
  /** bumps on every value/status/touched change of the outer control */
  readonly tick = signal(0);
  readonly disabled = signal(false);
  private cdr = inject(ChangeDetectorRef);
  private destroyRef = inject(DestroyRef);

  constructor(accessor: NonNullable<NgControl['valueAccessor']>) {
    if (this.ngControl) this.ngControl.valueAccessor = accessor;
  }

  get control(): AbstractControl | null {
    return this.ngControl?.control ?? null;
  }

  /** Call from ngOnInit: attach validators (stable references are de-duplicated) and start watching. */
  init(validators: ValidatorFn[] = []): void {
    const c = this.control;
    if (!c) return;
    const missing = validators.filter((v) => !c.hasValidator(v));
    if (missing.length) {
      c.addValidators(missing);
      queueMicrotask(() => c.updateValueAndValidity({ emitEvent: true }));
    }
    const sub = c.events.subscribe(() => {
      this.tick.update((n) => n + 1);
      this.cdr.markForCheck();
    });
    this.destroyRef.onDestroy(() => sub.unsubscribe());
  }

  /** Invalid and touched (blurred, or touched by FormStore.save / a 422 response). Reactive through tick. */
  showError(): boolean {
    this.tick();
    const c = this.control;
    return !!c && c.invalid && c.touched;
  }

  /** `[invalid]` binding for `<tui-textfield>`: true while an error is shown, otherwise null (Taiga decides). */
  invalid(): true | null {
    return this.showError() ? true : null;
  }

  /** Current errors of the outer control (reactive through tick). */
  errors() {
    this.tick();
    return this.control?.errors ?? null;
  }

  isRequired(): boolean {
    const c = this.control;
    return !!c?.validator?.({ value: null } as AbstractControl)?.['required'];
  }
}
