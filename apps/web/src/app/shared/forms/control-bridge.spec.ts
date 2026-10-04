import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { ChangeDetectorRef, DestroyRef, Injector, runInInjectionContext } from '@angular/core';
import { FormControl, NgControl, type ValidatorFn } from '@angular/forms';
import { ControlBridge } from './control-bridge';
import { time24Validator } from './validators';

/** A ControlBridge (what <ecms-time-input> and friends hold) bound to `control`; `destroy()` ends the widget. */
function widget(control: FormControl) {
  const ngControl = { control, valueAccessor: null } as unknown as NgControl;
  const injector = Injector.create({
    providers: [
      { provide: NgControl, useValue: ngControl },
      { provide: ChangeDetectorRef, useValue: { markForCheck: () => undefined } },
    ],
  }) as Injector & DestroyRef & { destroy(): void }; // an environment injector is its own DestroyRef
  const bridge = runInInjectionContext(injector, () => new ControlBridge({ writeValue() {}, registerOnChange() {}, registerOnTouched() {} }));
  return { bridge, destroy: () => injector.destroy() };
}

describe('ControlBridge validators', () => {
  it('detachOnDestroy: the validator leaves a control that outlives the widget (custom-filter row → another field)', () => {
    const c = new FormControl<unknown>('later');
    const w = widget(c);
    w.bridge.init([time24Validator], { detachOnDestroy: true });
    expect(c.hasValidator(time24Validator)).toBe(true);
    w.destroy();
    expect(c.hasValidator(time24Validator)).toBe(false);
    c.updateValueAndValidity();
    expect(c.valid).toBe(true); // a text value is fine for the next editor
  });

  it('keeps a validator the form attached itself, and one another live widget still needs', () => {
    const own = new FormControl<unknown>(null, { validators: [time24Validator] });
    const a = widget(own);
    a.bridge.init([time24Validator], { detachOnDestroy: true });
    a.destroy();
    expect(own.hasValidator(time24Validator)).toBe(true);

    const shared = new FormControl<unknown>(null);
    const first = widget(shared);
    const second = widget(shared);
    first.bridge.init([time24Validator], { detachOnDestroy: true });
    second.bridge.init([time24Validator], { detachOnDestroy: true });
    first.destroy();
    expect(shared.hasValidator(time24Validator)).toBe(true);
    second.destroy();
    expect(shared.hasValidator(time24Validator)).toBe(false);
  });

  it('without the option the validator stays (phone / national-id widgets keep their behaviour)', () => {
    const v: ValidatorFn = () => null;
    const c = new FormControl<unknown>(null);
    const w = widget(c);
    w.bridge.init([v]);
    w.destroy();
    expect(c.hasValidator(v)).toBe(true);
  });
});
