import { ChangeDetectorRef, DestroyRef, effect, inject, signal } from '@angular/core';
import { NgControl, type AbstractControl, type ValidatorFn } from '@angular/forms';
import type { ErrorStateMatcher } from '@angular/material/core';

/** Material controls whose error state must be refreshed manually (no NgControl of their own). */
export interface ErrorStateTarget {
  updateErrorState(): void;
}

/**
 * Glue for custom form controls that render their own <mat-form-field>:
 *  - registers the host component as the value accessor of the outer NgControl (no NG_VALUE_ACCESSOR cycle),
 *  - mirrors the outer control state into signals (OnPush/zoneless friendly),
 *  - exposes an ErrorStateMatcher driven by the OUTER control (so <mat-error> shows its errors).
 */
export class ControlBridge {
  readonly ngControl = inject(NgControl, { self: true, optional: true });
  /** bumps on every value/status/touched change of the outer control */
  readonly tick = signal(0);
  readonly disabled = signal(false);
  readonly matcher: ErrorStateMatcher = { isErrorState: () => this.showError() };
  private cdr = inject(ChangeDetectorRef);
  private destroyRef = inject(DestroyRef);

  private targets: () => readonly (ErrorStateTarget | undefined)[] = () => [];

  constructor(accessor: NonNullable<NgControl['valueAccessor']>) {
    if (this.ngControl) this.ngControl.valueAccessor = accessor;
    // MatInput only refreshes errorState by itself when it has its own NgControl
    effect(() => {
      this.tick();
      for (const t of this.targets()) t?.updateErrorState();
    });
  }

  /** Inner Material inputs (viewChild signals) whose error state follows the outer control. */
  watch(targets: () => readonly (ErrorStateTarget | undefined)[]): void {
    this.targets = targets;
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

  showError(): boolean {
    const c = this.control;
    return !!c && c.invalid && (c.touched || c.dirty);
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
