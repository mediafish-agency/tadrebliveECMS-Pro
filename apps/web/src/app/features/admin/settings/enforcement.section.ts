import { ChangeDetectionStrategy, Component, computed, effect, inject, untracked } from '@angular/core';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { TuiIcon, TuiRadio } from '@taiga-ui/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { ENFORCEMENT_MODES, type EnforcementMode } from '@ecms/shared';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { formState } from '../../../core/forms/form-state';
import { I18nService } from '../../../core/i18n/i18n.service';
import { SettingsSection } from '../../settings/center/settings-section';
import { ADMIN_TID } from '../admin-tid';
import { PlatformAccess } from '../platform-access';
import { settingResource } from './setting-resource';

const MODE_ICON: Record<EnforcementMode, string> = { off: 'shield-off', shadow: 'eye', on: 'shield-check' };

/**
 * «تطبيق القيود» (platform_settings.enforcement, §4.2): off — no center is ever restricted (Phase 1); shadow — the
 * restrictions that would happen are only recorded (`shadow_transition` events + an alert) for review; on — a center
 * that did not pay moves to read-only and then locked, and only when billing is ready, a way to pay was offered and
 * no complimentary days remain (RESTRICT_OK). Turning it on asks for confirmation.
 */
@Component({
  selector: 'ecms-platform-enforcement-section',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiIcon, TuiRadio, SettingsSection],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-settings-section icon="shield-check" [title]="'platform.settings.sections.enforcement' | transloco" [hint]="'platform.settings.hints.enforcement' | transloco"
                           [savable]="canEdit() && !res.missing()" [dirty]="state.dirty()" [saving]="res.saving()" [saveTestId]="TID.settingsSave"
                           (save)="save()" (discard)="reset()">
      <div class="modes" role="radiogroup" [attr.aria-label]="'platform.settings.sections.enforcement' | transloco">
        @for (m of modes; track m) {
          <label class="mode" [class.on]="mode.value === m">
            <input tuiRadio type="radio" [formControl]="mode" [value]="m" [attr.data-testid]="TID.settingsField('enforcement.' + m)" />
            <tui-icon [icon]="'@tui.' + icon(m)" class="mode-ico" />
            <span class="mode-text">
              <span class="mode-title">{{ 'platform.settings.enforcement.modes.' + m | transloco }}</span>
              <span class="mode-hint">{{ 'platform.settings.enforcement.modeHints.' + m | transloco }}</span>
            </span>
          </label>
        }
      </div>
      <div class="notice muted"><tui-icon icon="@tui.info" /><span>{{ 'platform.settings.enforcement.rules' | transloco }}</span></div>
    </ecms-settings-section>
  `,
  styleUrl: './settings-sections.scss',
})
export class PlatformEnforcementSection {
  protected readonly TID = ADMIN_TID;
  protected readonly modes = ENFORCEMENT_MODES;
  protected readonly res = settingResource('enforcement');
  private access = inject(PlatformAccess);
  private confirm = inject(ConfirmService);
  private i18n = inject(I18nService);
  protected readonly canEdit = computed(() => this.access.can('settings:platform'));
  readonly mode = new FormControl<EnforcementMode>('off', { nonNullable: true });
  readonly state = formState(this.mode);

  constructor() {
    effect(() => {
      const v = this.res.value();
      untracked(() => (v ? this.mode.reset(v) : undefined));
    });
    effect(() => (this.canEdit() && !this.res.missing() ? this.mode.enable() : this.mode.disable()));
  }

  protected icon(m: EnforcementMode): string {
    return MODE_ICON[m];
  }

  reset(): void {
    const v = this.res.value();
    if (v) this.mode.reset(v);
  }

  async save(): Promise<void> {
    const next = this.mode.value;
    if (next === 'on') {
      const ok = await this.confirm.ask({
        title: this.i18n.t('platform.settings.enforcement.confirmTitle'),
        message: this.i18n.t('platform.settings.enforcement.confirmMessage'),
        danger: true, icon: 'shield-alert', confirmText: this.i18n.t('platform.settings.enforcement.confirmOk'),
      });
      if (!ok) return;
    }
    if (await this.res.save(next)) this.reset();
  }
}
