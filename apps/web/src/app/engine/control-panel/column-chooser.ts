import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TuiButton, TuiCheckbox, TuiDataList, TuiDropdown, TuiHint } from '@taiga-ui/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { LabelPipe } from '../../core/i18n/pipes';
import { defaultColumns } from '../domain/model-meta';
import { ListStore } from '../list/list-store';

/** Optional list columns (registry `list: true | 'optional'`), saved per user & model in UserPrefs.listPrefs. */
@Component({
  selector: 'ecms-column-chooser',
  imports: [FormsModule, TuiButton, TuiCheckbox, TuiDataList, TuiDropdown, TuiHint, TranslocoDirective, LabelPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .menu { min-inline-size: 240px; }
    .opt { gap: 10px; }
    .opt input { flex: none; }
    hr { margin-block: 4px; border: 0; border-block-start: 1px solid var(--ecms-border); }
    @media (max-width: 599.98px) { [tuiIconButton] { --t-size: var(--tui-height-m); } } /* 40px touch target */
  `,
  template: `
    <ng-container *transloco="let t">
      <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.columns-3" [tuiHint]="open() ? null : t('engine.cp.columns')"
        [tuiDropdown]="menu" [(tuiDropdownOpen)]="open" tuiDropdownAlign="end" data-testid="cp-columns">
        {{ t('engine.cp.columns') }}
      </button>
      <ng-template #menu>
        <tui-data-list size="s" class="menu" [attr.aria-label]="t('engine.cp.columns')">
          <tui-opt-group [label]="t('engine.cp.columns')">
            @for (c of options(); track c.key) {
              <label tuiOption class="opt">
                <input tuiCheckbox type="checkbox" size="s" [ngModel]="c.on" [ngModelOptions]="{ standalone: true }"
                  [disabled]="c.on && visibleCount() === 1" (ngModelChange)="toggle(c.key)" />
                {{ c.label | l }}
              </label>
            }
          </tui-opt-group>
          <hr />
          <button tuiOption type="button" iconStart="@tui.rotate-ccw" (click)="reset()">{{ t('engine.cp.columnsReset') }}</button>
        </tui-data-list>
      </ng-template>
    </ng-container>
  `,
})
export class ColumnChooser {
  protected readonly store = inject(ListStore);
  protected readonly open = signal(false);
  protected readonly visibleCount = computed(() => this.store.columns().length);
  protected readonly options = computed(() => {
    const m = this.store.meta();
    const on = new Set(this.store.columns());
    return m ? this.store.availableColumns().map((key) => ({ key, label: m.fields[key]!.label, on: on.has(key) })) : [];
  });

  protected toggle(key: string): void {
    const current = this.store.columns();
    const on = new Set(current.includes(key) ? current.filter((c) => c !== key) : [...current, key]);
    // keep the registry order
    void this.store.setColumns(this.store.availableColumns().filter((c) => on.has(c)));
  }

  protected reset(): void {
    const m = this.store.meta();
    if (m) void this.store.setColumns(defaultColumns(m));
    this.open.set(false);
  }
}
