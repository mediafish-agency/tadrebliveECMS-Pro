import { Directive, ElementRef, afterNextRender, inject } from '@angular/core';

/** What linkLabel needs of a `<label>` (an HTMLLabelElement; a plain object in the unit tests). */
export interface LabelNode {
  htmlFor: string;
  querySelector(selector: string): unknown;
  closest(selector: string): { querySelector(selector: string): { id: string } | null } | null;
}

/** The control a textfield's label names: its text input / textarea (never a checkbox, radio or hidden input). */
export const LABELLED_CONTROL = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea';

let seq = 0;
const nextId = (): string => `ecms-field-${++seq}`;

/**
 * Point a `label[tuiLabel]` inside `<tui-textfield>` at the textfield's control: give the control an id when it has
 * none and set the label's `for`. A label that already names its control (`for`) or wraps it (a checkbox / switch row)
 * is left alone. Returns the id the label now points at, or null when there is nothing to link.
 */
export function linkLabel(label: LabelNode, makeId: () => string = nextId): string | null {
  if (label.htmlFor || label.querySelector('input, textarea, select')) return null;
  const control = label.closest('tui-textfield')?.querySelector(LABELLED_CONTROL) ?? null;
  if (!control) return null;
  if (!control.id) control.id = makeId();
  label.htmlFor = control.id;
  return control.id;
}

/**
 * Gives every Taiga textfield label its control, so assistive technology reads the field's name. Taiga 5.26's
 * `label[tuiLabel]` binds `for` to `el.htmlFor || parent?.id`, and TuiTextfield has no `id`: a label inside
 * `<tui-textfield>` points nowhere and Chrome computes NO accessible name for the input (a screen reader says «edit
 * text»; Playwright's getByLabel finds nothing). Same selector as TuiLabel, so importing this directive next to
 * TuiLabel is enough — no per-field ids. It links after the first render (Taiga's own input id exists by then);
 * TuiLabel's binding then keeps the same `for` (it reads `el.htmlFor` first).
 * OWNER: W1 (engine/form). Proposed for core/ui at integration, imported by the shared/ui textfield widgets too.
 */
@Directive({ selector: 'label[tuiLabel]' })
export class LabelFor {
  constructor() {
    const el = inject<ElementRef<HTMLLabelElement>>(ElementRef).nativeElement;
    afterNextRender(() => linkLabel(el));
  }
}
