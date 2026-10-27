import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { API, PEOPLE_TID, STAFF_NAME_LIMITS, normalizeStaffName, type MyProfile } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { AvatarEditor } from '../../../shared/avatar/avatar-editor';
import { userAvatarEndpoints } from '../../../shared/avatar/avatar-api';
import { SETTINGS_SCOPE } from './center-section.base';

export interface UserProfileData {
  userId: number;
  userName: string;
  /** every change (the name, the photo, the consent): the list's row follows at once */
  changed(p: Pick<MyProfile, 'id' | 'name' | 'avatar'>): void;
}

/**
 * «الملف الشخصي» of another user (the users list; user:update — @ecms/shared people.ts): the name (the engine's PATCH
 * /api/m/user/:id, normalizeStaffName's rules), «الصورة الشخصية» (upload / remove for them: an admin's photo clears the
 * portal consent) and «بموافقة المدرس» for a user linked to a teacher. The login, mobile number and roles stay where
 * they are (their own menu items).
 */
@Component({
  selector: 'ecms-user-profile-dialog',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiInput, TuiLabel, TuiSkeleton, TuiTextfield, AvatarEditor],
  providers: [SETTINGS_SCOPE],
  template: `
    <div class="dialog-form" [attr.data-testid]="TID.dialog">
      <p class="hint">{{ 'settings.center.users.profileHint' | transloco }}</p>
      <form class="name-row" [formGroup]="form" (ngSubmit)="saveName()">
        <div class="field">
          <tui-textfield [invalid]="nameError()" [tuiSkeleton]="!profile()">
            <label tuiLabel for="user-profile-name">{{ 'settings.me.nameLabel' | transloco }}</label>
            <input tuiInput id="user-profile-name" dir="auto" [maxLength]="nameMax" formControlName="name" [attr.data-testid]="TID.name" />
          </tui-textfield>
          @if (nameError()) { <tui-error [error]="'settings.me.nameInvalid' | transloco" /> }
        </div>
        <button tuiButton type="submit" size="m" appearance="secondary" [loading]="savingName()" [disabled]="!profile() || !form.dirty" [attr.data-testid]="TID.save">
          {{ 'settings.me.nameSave' | transloco }}
        </button>
      </form>
      @if (profile(); as p) {
        <ecms-avatar-editor [profile]="p" [endpoints]="endpoints" mode="admin" (changed)="onProfile($event)" />
      }
      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.close' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `
    .hint { margin: 0 0 var(--ecms-space-3); color: var(--ecms-text-2); font-size: 13px; }
    .name-row { display: flex; align-items: flex-start; gap: var(--ecms-space-2); margin-block-end: var(--ecms-space-4); flex-wrap: wrap; }
    .field { flex: 1 1 220px; min-inline-size: 0; }
    .name-row button { margin-block-start: 4px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UserProfileDialog {
  protected readonly ctx = dialogContext<UserProfileData, void>();
  protected readonly TID = PEOPLE_TID.users;
  private readonly http = inject(HttpClient);
  private readonly models = inject(ModelApi);
  private readonly toast = inject(Toast);
  private readonly i18n = inject(I18nService);
  protected readonly endpoints = userAvatarEndpoints(this.http, this.ctx.data.userId);
  protected readonly nameMax = STAFF_NAME_LIMITS.max;

  readonly profile = signal<MyProfile | null>(null);
  readonly form = new FormGroup({ name: new FormControl(this.ctx.data.userName, { nonNullable: true }) });
  readonly nameError = signal(false);
  readonly savingName = signal(false);

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      const p = await firstValueFrom(this.http.get<MyProfile>(API.users.avatar(this.ctx.data.userId)));
      this.profile.set(p);
      this.form.reset({ name: p.name });
    } catch (e) {
      this.toast.error(e);
      this.ctx.dismiss();
    }
  }

  onProfile(p: MyProfile): void {
    this.profile.set(p);
    this.ctx.data.changed(p);
  }

  async saveName(): Promise<void> {
    const name = normalizeStaffName(this.form.controls.name.value);
    this.nameError.set(!name);
    const p = this.profile();
    if (!name || !p || this.savingName()) return;
    this.savingName.set(true);
    try {
      await firstValueFrom(this.models.update('user', p.id, { name }));
      this.onProfile({ ...p, name });
      this.form.reset({ name });
      this.toast.success(this.i18n.t('settings.me.nameSaved'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.savingName.set(false);
    }
  }
}
