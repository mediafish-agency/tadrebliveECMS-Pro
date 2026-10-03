import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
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
  imports: [MatDialogModule, MatButtonModule, MatCheckboxModule, MatProgressBarModule, TranslocoPipe],
  providers: [SETTINGS_SCOPE],
  template: `
    <h2 mat-dialog-title>{{ 'settings.center.users.editRoles' | transloco }} — {{ data.userName }}</h2>
    <mat-dialog-content>
      @if (loading()) { <mat-progress-bar mode="indeterminate" /> }
      <div class="roles">
        @for (r of roles; track r.id) {
          <mat-checkbox [checked]="selected().has(r.id)" (change)="toggle(r.id, $event.checked)" [disabled]="loading()">
            {{ i18n.l(roleLabel(r)) }}
          </mat-checkbox>
        }
      </div>
      @if (error()) { <div class="text-bad small">{{ 'settings.center.users.rolesRequired' | transloco }}</div> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>{{ 'common.cancel' | transloco }}</button>
      <button mat-flat-button type="button" (click)="save()" [disabled]="busy() || loading()" data-testid="user-roles-save">{{ 'common.save' | transloco }}</button>
    </mat-dialog-actions>
  `,
  styles: `.roles { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 8px; min-inline-size: min(420px, 80vw); }`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UserRolesDialog {
  readonly data = inject<UserRolesData>(MAT_DIALOG_DATA);
  readonly roles = this.data.roles.filter((r) => !isOwnerRole(r));
  protected readonly i18n = inject(I18nService);
  protected readonly roleLabel = roleLabel;
  private api = inject(SettingsApi);
  private toast = inject(Toast);
  private ref = inject<MatDialogRef<UserRolesDialog, boolean>>(MatDialogRef);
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
    if (!this.selected().size) {
      this.error.set(true);
      return;
    }
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.setUserRoles(this.data.userId, [...this.selected()]));
      this.toast.success(this.i18n.t('settings.center.users.rolesSaved'));
      this.ref.close(true);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
