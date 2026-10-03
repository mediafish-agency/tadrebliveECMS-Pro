import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslocoPipe } from '@jsverse/transloco';
import { TID } from '@ecms/shared';

/** Card frame for one center-settings section: header + projected form + discard/save bar. */
@Component({
  selector: 'ecms-settings-section',
  imports: [MatButtonModule, MatIconModule, MatProgressSpinnerModule, TranslocoPipe],
  template: `
    <section class="card">
      <header class="section-header">
        <mat-icon>{{ icon() }}</mat-icon>
        <div>
          <h2>{{ title() }}</h2>
          @if (hint()) { <div class="hint">{{ hint() }}</div> }
        </div>
        <div class="actions"><ng-content select="[sectionActions]" /></div>
      </header>
      <ng-content />
      @if (savable()) {
        <div class="form-actions">
          @if (dirty()) { <span class="muted small unsaved">{{ 'common.unsaved' | transloco }}</span> }
          <button mat-button type="button" (click)="discard.emit()" [disabled]="!dirty() || saving()">{{ 'common.discard' | transloco }}</button>
          <button mat-flat-button type="button" (click)="save.emit()" [disabled]="!dirty() || saving()" [attr.data-testid]="TID.settings.save">
            @if (saving()) { <mat-spinner diameter="18" /> }
            {{ 'common.save' | transloco }}
          </button>
        </div>
      }
    </section>
  `,
  styles: `
    .unsaved { margin-inline-end: auto; align-self: center; }
    mat-spinner { display: inline-block; margin-inline-end: 6px; vertical-align: middle; --mat-progress-spinner-active-indicator-color: currentColor; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsSection {
  protected readonly TID = TID;
  readonly icon = input('tune');
  readonly title = input.required<string>();
  readonly hint = input<string | null>(null);
  readonly savable = input(true);
  readonly dirty = input(false);
  readonly saving = input(false);
  readonly save = output<void>();
  readonly discard = output<void>();
}
