import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TID } from '@ecms/shared';

/** Card frame for one center-settings section: header + projected form + discard/save bar. */
@Component({
  selector: 'ecms-settings-section',
  imports: [TranslocoPipe, TuiButton, TuiIcon, TuiButtonLoading],
  template: `
    <section class="card">
      <header class="section-header">
        <span class="section-icon"><tui-icon [icon]="'@tui.' + icon()" /></span>
        <div class="heads">
          <h2>{{ title() }}</h2>
          @if (hint()) { <div class="hint">{{ hint() }}</div> }
        </div>
        <div class="actions"><ng-content select="[sectionActions]" /></div>
      </header>
      <ng-content />
      @if (savable()) {
        <div class="form-actions">
          @if (dirty()) {
            <span class="unsaved"><span class="dot" aria-hidden="true"></span>{{ 'common.unsaved' | transloco }}</span>
          }
          <button tuiButton type="button" appearance="flat" (click)="discard.emit()" [disabled]="!dirty() || saving()">
            {{ 'common.discard' | transloco }}
          </button>
          <button tuiButton type="button" appearance="accent" iconStart="@tui.check" (click)="save.emit()" [disabled]="!dirty()"
                  [loading]="saving()" [attr.data-testid]="saveTestId() ?? TID.settings.save">{{ 'common.save' | transloco }}</button>
        </div>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .heads { min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .unsaved { margin-inline-end: auto; display: inline-flex; align-items: center; gap: 8px; color: var(--ecms-text-2); font-size: 13px; }
    .dot { inline-size: 8px; block-size: 8px; border-radius: 50%; background: var(--ecms-warn); }
    @media (max-width: 599.98px) {
      .section-header { flex-wrap: wrap; }
      .section-header .actions { inline-size: 100%; margin-inline-start: 0; }
      .unsaved { inline-size: 100%; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsSection {
  protected readonly TID = TID;
  readonly icon = input('sliders-horizontal');
  readonly title = input.required<string>();
  readonly hint = input<string | null>(null);
  readonly savable = input(true);
  readonly dirty = input(false);
  readonly saving = input(false);
  /** data-testid of the save button (default TID.settings.save) */
  readonly saveTestId = input<string | null>(null);
  readonly save = output<void>();
  readonly discard = output<void>();
}
