import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { isWritable } from '@ecms/shared';
import { LabelPipe } from '../../core/i18n/pipes';
import { statusField } from '../domain/model-meta';
import { FormStore } from './form-store';

/** Odoo-style statusbar for the model's `state`/`status` selection field; click a step to change it (then save). */
@Component({
  selector: 'ecms-statusbar',
  imports: [MatIconModule, LabelPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: flex; flex-wrap: wrap; gap: 0; border-radius: 10px; overflow: hidden; border: 1px solid var(--mat-sys-outline-variant); max-inline-size: 100%; }
    button { position: relative; border: 0; background: var(--mat-sys-surface); color: var(--mat-sys-on-surface-variant); font: inherit; font-size: 13px;
      padding-block: 6px; padding-inline: 14px; cursor: pointer; white-space: nowrap; }
    button + button { border-inline-start: 1px solid var(--mat-sys-outline-variant); }
    button:hover:not(:disabled) { background: var(--mat-sys-surface-container-high); }
    button:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    button.on { background: var(--mat-sys-primary); color: var(--mat-sys-on-primary); font-weight: 700; }
    button:disabled { cursor: default; }
  `,
  template: `
    @if (field(); as f) {
      @for (o of f.def.options ?? []; track o.value) {
        <button type="button" role="radio" [class.on]="current() === o.value" [attr.aria-checked]="current() === o.value"
          [disabled]="!editable()" (click)="pick(f.key, o.value)">{{ o.label | l }}</button>
      }
    }
  `,
  host: { role: 'radiogroup', '[attr.aria-label]': 'ariaLabel()' },
})
export class Statusbar {
  private store = inject(FormStore);
  protected readonly field = computed(() => {
    const m = this.store.meta();
    const key = m ? statusField(m) : null;
    return m && key ? { key, def: m.fields[key]! } : null;
  });
  protected readonly current = computed(() => {
    const f = this.field();
    return f ? (this.store.values()[f.key] as string | null) : null;
  });
  protected readonly editable = computed(() => {
    const f = this.field();
    return !!f && isWritable(f.def) && this.store.canWrite();
  });
  protected readonly ariaLabel = computed(() => this.field()?.def.label.ar ?? '');

  protected pick(key: string, value: string): void {
    if (this.current() !== value) this.store.setValue(key, value);
  }
}
