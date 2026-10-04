import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCheckbox, TuiIcon, TuiLabel } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { SettingsApi } from '../settings-api';
import { SETTINGS_SCOPE } from './center-section.base';
import { type RoleRow, isOwnerRole, roleLabel } from './roles.model';

export interface UserRolesData {
  userId: number;
  userName: string;
  roles: RoleRow[];
}

/** Edit the roles of one user (PUT /api/users/:id/roles). Closes with true when saved. */
@Component({
  selector: 'ecms-user-roles-dialog',
  imports: [FormsModule, TranslocoPipe, TuiButton, TuiCheckbox, TuiIcon, TuiLabel, TuiButtonLoading, TuiSkeleton],
  providers: [SETTINGS_SCOPE],
  template: `
    <p class="who"><tui-icon icon="@tui.user" /><span>{{ data.userName }}</span></p>
    <div class="roles" role="group" [attr.aria-label]="'settings.center.users.roles' | transloco">
      @for (r of roles; track r.id) {
        <label tuiLabel class="role" [tuiSkeleton]="loading()">
          <!-- tuiCheckbox needs an NgControl: without one Taiga renders it disabled; [disabled] goes to the NgModel -->
          <input tuiCheckbox type="checkbox" [ngModel]="selected().has(r.id)" [ngModelOptions]="{ standalone: true }"
                 (ngModelChange)="toggle(r.id, $event)" [disabled]="loading()" [attr.data-testid]="'user-role-' + r.key" />
          {{ i18n.l(roleLabel(r)) }}
        </label>
      }
    </div>
    @if (error()) {
      <div class="roles-error" role="alert"><tui-icon icon="@tui.circle-alert" />{{ 'settings.center.users.rolesRequired' | transloco }}</div>
    }
    <div class="dialog-actions">
      <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
      <button tuiButton type="button" appearance="accent" (click)="save()" [disabled]="loading()" [loading]="busy()" data-testid="user-roles-save">
        {{ 'common.save' | transloco }}
      </button>
    </div>
  `,
  styles: `
    .who { display: flex; align-items: center; gap: 8px; margin-block-end: 16px; color: var(--ecms-text-2); }
    .who tui-icon { font-size: 18px; }
    .roles { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .role { display: flex; align-items: center; gap: 8px; cursor: pointer; padding: 10px 12px; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .role:has(input:checked) { border-color: var(--ecms-border-strong); background: var(--ecms-surface-2); }
    .roles-error { display: flex; align-items: center; gap: 6px; margin-block-start: 12px; color: var(--ecms-bad); font-size: 13px; }
    .roles-error tui-icon { font-size: 18px; }
    @media (max-width: 479.98px) { .roles { grid-template-columns: minmax(0, 1fr); } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UserRolesDialog {
  protected readonly ctx = dialogContext<UserRolesData, boolean>();
  readonly data = this.ctx.data;
  readonly roles = this.data.roles.filter((r) => !isOwnerRole(r));
  protected readonly i18n = inject(I18nService);
  protected readonly roleLabel = roleLabel;
  private api = inject(SettingsApi);
  private toast = inject(Toast);
  readonly selected = signal<ReadonlySet<number>>(new Set());
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal(false);

  constructor() {
    firstValueFrom(this.api.userRoleIds(this.data.userId))
      .then((ids) => this.selected.set(new Set(ids)))
      .catch(() => undefined)
      .finally(() => this.loading.set(false));
  }

  toggle(id: number, on: boolean) {
    this.selected.update((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
    this.error.set(false);
  }

  async save() {
    if (this.busy()) return;
    if (!this.selected().size) {
      this.error.set(true);
      return;
    }
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      await firstValueFrom(this.api.setUserRoles(this.data.userId, [...this.selected()]));
      this.toast.success(this.i18n.t('settings.center.users.rolesSaved'));
      this.ctx.close(true);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
