import { ChangeDetectionStrategy, Component, DestroyRef, type OnInit, computed, effect, inject, input, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule, type ControlValueAccessor } from '@angular/forms';
import { TuiButton, TuiDropdown, TuiError, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { PLAN_FEATURE_ICON_RE } from '@ecms/shared';
import { ControlBridge } from '../../shared/forms/control-bridge';
import { EngineText } from '../../shared/i18n/engine-text';
import { ICON_SUGGESTIONS, iconNameValidator } from './json-widget-validators';
import { LabelFor } from './label-for';

/**
 * Field widget `icon` (registry `widget: 'icon'` on a char field, e.g. cms-category.icon; also a plan feature's icon):
 * a Lucide icon name (no `@tui.` prefix) typed as text, with a live preview at the field's start and a grid of
 * suggestions (ICON_SUGGESTIONS) behind the «اختيار أيقونة» button. Value: the name, or null when empty. Adds
 * `iconNameValidator` (the API's PLAN_FEATURE_ICON_RE) while it lives.
 *   <ecms-icon-input [formControl]="c" label="الأيقونة" [testId]="…" />
 */
@Component({
  selector: 'ecms-icon-input',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiDropdown, TuiError, TuiHint, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiTextfield],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; min-inline-size: 0; }
    .row { display: flex; align-items: flex-start; gap: var(--ecms-space-2); }
    .row tui-textfield { flex: 1; min-inline-size: 0; }
    .pick { flex: none; margin-block-start: 2px; }
    .grid {
      display: grid; grid-template-columns: repeat(8, 40px); gap: 4px; padding: var(--ecms-space-2);
      max-inline-size: calc(100vw - 32px); overflow: auto;
    }
    @media (max-width: 599.98px) { .grid { grid-template-columns: repeat(6, 44px); } }
    .cell {
      display: grid; place-items: center; inline-size: 40px; block-size: 40px; padding: 0; border: 0; cursor: pointer;
      border-radius: var(--ecms-radius-s); background: transparent; color: var(--ecms-text); font-size: 20px;
      transition: background-color var(--ecms-dur) var(--ecms-ease);
    }
    @media (max-width: 599.98px) { .cell { inline-size: 44px; block-size: 44px; } }
    .cell:hover { background: var(--ecms-surface-2); }
    .cell:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 0; }
    .cell.on { background: var(--ecms-ink); color: var(--ecms-on-ink); }
  `,
  template: `
    <div class="row">
      <tui-textfield [iconStart]="preview()" [invalid]="bridge.invalid()">
        @if (label()) { <label tuiLabel>{{ label() }}@if (required()) {<span aria-hidden="true"> *</span>}</label> }
        <input tuiInput [formControl]="text" dir="ltr" class="ltr" maxlength="40" autocomplete="off" autocapitalize="off" spellcheck="false"
               [placeholder]="'engine.icon.placeholder' | transloco" [attr.data-testid]="testId()" (blur)="commit(); onTouched()" (keydown.enter)="commit()" />
      </tui-textfield>
      <button tuiIconButton type="button" class="pick" appearance="secondary" iconStart="@tui.layout-grid" [disabled]="bridge.disabled()"
              [tuiHint]="'engine.icon.pick' | transloco" [tuiDropdown]="grid" [(tuiDropdownOpen)]="open"
              [attr.data-testid]="testId() ? testId() + '-pick' : null">{{ 'engine.icon.pick' | transloco }}</button>
    </div>
    <tui-error [error]="bridge.showError() ? error() : null" />
    <ng-template #grid>
      <div class="grid" role="listbox" [attr.aria-label]="'engine.icon.pick' | transloco">
        @for (n of suggestions; track n) {
          <button type="button" class="cell" role="option" [class.on]="n === value()" [attr.aria-selected]="n === value()" [attr.aria-label]="n"
                  [attr.title]="n" (click)="pick(n)"><tui-icon [icon]="'@tui.' + n" /></button>
        }
      </div>
    </ng-template>
  `,
})
export class IconInput implements ControlValueAccessor, OnInit {
  readonly label = input('');
  readonly required = input(false);
  readonly testId = input<string | null>(null);

  protected readonly bridge = new ControlBridge(this);
  private copy = inject(EngineText);
  protected readonly suggestions = ICON_SUGGESTIONS;
  protected readonly text = new FormControl('', { nonNullable: true });
  protected readonly value = signal<string | null>(null);
  protected readonly open = signal(false);
  /** the typed name as an icon (only a valid name: a broken mask would show an empty square) */
  protected readonly preview = computed(() => {
    const v = this.value();
    return v && PLAN_FEATURE_ICON_RE.test(v) ? `@tui.${v}` : '@tui.image-off';
  });
  protected readonly error = computed(() => {
    const e = this.bridge.errors();
    if (!e) return '';
    if (e['required']) return this.copy.t('errors.required');
    return e['icon'] ? this.copy.t('engine.icon.invalid') : this.copy.t('errors.validation');
  });
  private onChange: (v: string | null) => void = () => {};
  protected onTouched: () => void = () => {};

  constructor() {
    const sub = this.text.valueChanges.subscribe((t) => this.emit(t));
    inject(DestroyRef).onDestroy(() => sub.unsubscribe());
    effect(() => (this.bridge.disabled() ? this.text.disable({ emitEvent: false }) : this.text.enable({ emitEvent: false })));
  }

  ngOnInit(): void {
    this.bridge.init([iconNameValidator], { detachOnDestroy: true });
  }

  protected pick(name: string): void {
    this.text.setValue(name);
    this.open.set(false);
    this.onTouched();
  }

  /** lower-case and trim what was typed (Lucide names are kebab-case) */
  protected commit(): void {
    const clean = this.text.value.trim().toLowerCase();
    if (clean !== this.text.value) this.text.setValue(clean);
  }

  private emit(t: string): void {
    const v = t.trim() ? t.trim() : null;
    this.value.set(v);
    this.onChange(v);
  }

  writeValue(v: unknown): void {
    const name = typeof v === 'string' ? v : '';
    this.text.setValue(name, { emitEvent: false });
    this.value.set(name || null);
  }
  registerOnChange(fn: (v: string | null) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }
  setDisabledState(d: boolean): void {
    this.bridge.disabled.set(d);
  }
}
