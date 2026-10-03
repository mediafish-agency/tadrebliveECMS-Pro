import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslocoDirective } from '@jsverse/transloco';
import { LabelPipe } from '../../core/i18n/pipes';
import { defaultColumns } from '../domain/model-meta';
import { ListStore } from '../list/list-store';

/** Optional list columns (registry `list: true | 'optional'`), saved per user & model in UserPrefs.listPrefs. */
@Component({
  selector: 'ecms-column-chooser',
  imports: [MatButtonModule, MatCheckboxModule, MatIconModule, MatMenuModule, MatTooltipModule, TranslocoDirective, LabelPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .opt { display: block; padding-inline: 12px; min-inline-size: 220px; }
    .reset { inline-size: 100%; justify-content: flex-start; }
  `,
  template: `
    <ng-container *transloco="let t">
      <button mat-icon-button type="button" [matMenuTriggerFor]="menu" [attr.aria-label]="t('engine.cp.columns')" [matTooltip]="t('engine.cp.columns')">
        <mat-icon>view_column</mat-icon>
      </button>
      <mat-menu #menu="matMenu" xPosition="before">
        @for (c of options(); track c.key) {
          <div class="opt" (click)="$event.stopPropagation()" (keydown)="$event.stopPropagation()">
            <mat-checkbox [checked]="c.on" [disabled]="c.on && visibleCount() === 1" (change)="toggle(c.key)">{{ c.label | l }}</mat-checkbox>
          </div>
        }
        <button mat-menu-item type="button" (click)="reset()"><mat-icon>restart_alt</mat-icon>{{ t('engine.cp.columnsReset') }}</button>
      </mat-menu>
    </ng-container>
  `,
})
export class ColumnChooser {
  protected readonly store = inject(ListStore);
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
  }
}
