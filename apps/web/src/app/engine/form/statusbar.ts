import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { isWritable } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LabelPipe } from '../../core/i18n/pipes';
import { statusField } from '../domain/model-meta';
import { FormStore } from './form-store';

/** Odoo-style statusbar for the model's `state`/`status` selection field; click a step to change it (then save). */
@Component({
  selector: 'ecms-statusbar',
  imports: [LabelPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: inline-flex; flex-wrap: wrap; max-inline-size: 100%; padding: 3px; gap: 2px;
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); box-shadow: inset 0 0 0 1px var(--ecms-border);
    }
    button {
      display: inline-flex; align-items: center; gap: 6px; min-block-size: 30px; padding-inline: 12px; border: 0;
      border-radius: 9px; background: transparent; color: var(--ecms-text-2); font: inherit; font-size: 13px; white-space: nowrap; cursor: pointer;
      transition: background var(--ecms-dur) var(--ecms-ease), color var(--ecms-dur) var(--ecms-ease);
    }
    button:hover:not(:disabled):not(.on) { background: var(--ecms-surface-3); color: var(--ecms-text); }
    button:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 1px; }
    button.on { background: var(--ecms-ink); color: var(--ecms-on-ink); font-weight: 600; box-shadow: var(--ecms-elevation-1); }
    button.on::before { content: ''; inline-size: 6px; block-size: 6px; border-radius: 50%; background: currentColor; }
    button:disabled { cursor: default; }
    /* phones: an even grid instead of a wrapped row (4 states → 2×2, up to 3 → one row), 40px touch targets; a long
       label («تم تحديد عرض توضيحي») wraps inside its cell instead of running over the next one */
    @media (max-width: 599.98px) {
      :host { display: grid; grid-template-columns: repeat(var(--cols), minmax(0, 1fr)); inline-size: 100%; }
      button {
        justify-content: center; min-block-size: 40px; min-inline-size: 0; padding: 4px 8px; white-space: normal; text-align: center;
        line-height: 1.35; overflow-wrap: anywhere;
      }
    }
  `,
  template: `
    @if (field(); as f) {
      @for (o of f.def.options ?? []; track o.value) {
        <button type="button" role="radio" [class.on]="current() === o.value" [attr.aria-checked]="current() === o.value"
          [disabled]="!editable()" (click)="pick(f.key, o.value)">{{ o.label | l }}</button>
      }
    }
  `,
  host: { role: 'radiogroup', '[attr.aria-label]': 'ariaLabel()', '[style.--cols]': 'cols()' },
})
export class Statusbar {
  private store = inject(FormStore);
  private i18n = inject(I18nService);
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
  protected readonly ariaLabel = computed(() => this.i18n.l(this.field()?.def.label));
  /** phone grid columns: 1–3 states in one row, 4 as 2×2, more in rows of 3 */
  protected readonly cols = computed(() => {
    const n = this.field()?.def.options?.length ?? 1;
    return n <= 3 ? n : n === 4 ? 2 : 3;
  });

  protected pick(key: string, value: string): void {
    if (this.current() !== value) this.store.setValue(key, value);
  }
}
