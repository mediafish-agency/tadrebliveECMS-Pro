import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSwitch } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { toSignal } from '@angular/core/rxjs-interop';
import { map } from 'rxjs';
import { formState } from '../../../core/forms/form-state';
import { SettingsSection } from '../../settings/center/settings-section';
import { ADMIN_TID } from '../admin-tid';
import { PlatformAccess } from '../platform-access';
import { settingResource } from './setting-resource';

/**
 * «إعادة تهيئة بيانات المركز» (platform setting `centerReset`, @ecms/shared center-wipe.ts), the second card of «دورة
 * اشتراك المركز»: the switch that offers a center OWNER the reset of their own center's data (the settings section, a
 * one-time code to the owner's mobile). Off by default, so the console's «إعادة تهيئة» and «حذف المركز» are proven first;
 * the console's actions never depend on it. Owner only (settings:platform), like the other sections.
 */
@Component({
  selector: 'ecms-platform-center-reset-section',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiIcon, TuiSwitch, SettingsSection],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-settings-section icon="rotate-ccw" [title]="'platform.settings.centerReset.title' | transloco" [hint]="'platform.settings.centerReset.hint' | transloco"
                           [savable]="canEdit() && !res.missing()" [dirty]="state.dirty()" [saving]="res.saving()" [saveTestId]="TID.centerResetSave"
                           [attr.data-testid]="TID.centerResetSetting" (save)="save()" (discard)="reset()">
      <form [formGroup]="form" (ngSubmit)="save()" novalidate>
        <label class="switch-row" [class.on]="owner()">
          <input tuiSwitch type="checkbox" formControlName="owner" [attr.data-testid]="TID.centerResetOwner" />
          <span class="sw-text">
            <span class="sw-title">{{ 'platform.settings.centerReset.owner' | transloco }}</span>
            <span class="sw-hint">{{ (owner() ? 'platform.settings.centerReset.on' : 'platform.settings.centerReset.off') | transloco }}</span>
          </span>
        </label>
        <div class="notice muted"><tui-icon icon="@tui.info" /><span>{{ 'platform.settings.centerReset.console' | transloco }}</span></div>
      </form>
    </ecms-settings-section>
  `,
  styleUrl: './settings-sections.scss',
  styles: `
    form { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .switch-row {
      display: flex; align-items: flex-start; gap: var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4); cursor: pointer;
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m);
      &.on { border-color: var(--ecms-ink); box-shadow: inset 0 0 0 1px var(--ecms-ink); }
      input { flex: none; margin-block-start: 2px; }
    }
    .sw-text { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0; }
    .sw-title { font-weight: 600; color: var(--ecms-text); }
    .sw-hint { color: var(--ecms-text-2); font-size: 13px; line-height: 1.5; }
  `,
})
export class PlatformCenterResetSection {
  protected readonly TID = ADMIN_TID;
  protected readonly res = settingResource('centerReset');
  private access = inject(PlatformAccess);
  protected readonly canEdit = computed(() => this.access.can('settings:platform'));
  readonly form = inject(NonNullableFormBuilder).group({ owner: [false] });
  readonly state = formState(this.form);
  protected readonly owner = toSignal(this.form.controls.owner.valueChanges.pipe(map((v) => !!v)), { initialValue: false });

  constructor() {
    effect(() => {
      const v = this.res.value();
      untracked(() => (v ? this.reset() : undefined));
    });
    effect(() => (this.canEdit() && !this.res.missing() ? this.form.enable() : this.form.disable()));
  }

  reset(): void {
    const v = this.res.value();
    if (v) this.form.reset({ owner: v.owner });
  }

  async save(): Promise<void> {
    if (await this.res.save({ owner: this.form.controls.owner.value })) this.reset();
  }
}
