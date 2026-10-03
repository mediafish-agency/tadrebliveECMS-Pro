import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { ModelApi } from '../../../core/api/model-api.service';
import { AuthService } from '../../../core/auth/auth.service';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { AppDatePipe, PhonePipe } from '../../../core/i18n/pipes';
import { type IssuedCredentials, SettingsApi } from '../settings-api';
import { CredentialsDialog, type CredentialsData } from './credentials.dialog';
import { ROLE_FIELDS, type RoleRow } from './roles.model';
import { SettingsSection } from './settings-section';
import { UserCreateDialog } from './user-create.dialog';
import { UserRolesDialog, type UserRolesData } from './user-roles.dialog';

interface UserRow {
  id: number;
  name: string;
  login: string;
  phone: string | null;
  isOwner: boolean;
  lastLoginAt: string | null;
  active: boolean;
}

/** Center users: list, create (one-time password), roles, password reset, enable/disable. */
@Component({
  selector: 'ecms-users-section',
  imports: [MatButtonModule, MatIconModule, MatMenuModule, MatProgressBarModule, TranslocoPipe, AppDatePipe, PhonePipe, SettingsSection],
  template: `
    <ecms-settings-section icon="group" [title]="'settings.center.sections.users' | transloco" [hint]="'settings.center.hints.users' | transloco" [savable]="false">
      <button sectionActions mat-flat-button type="button" (click)="create()" data-testid="user-add">
        <mat-icon>person_add</mat-icon>{{ 'settings.center.users.add' | transloco }}
      </button>
      @if (loading()) { <mat-progress-bar mode="indeterminate" /> }
      <div class="table-wrap">
        <table class="simple" data-testid="users-table">
          <thead>
            <tr>
              <th>{{ 'settings.center.users.name' | transloco }}</th>
              <th>{{ 'settings.center.users.login' | transloco }}</th>
              <th class="hide-sm">{{ 'settings.center.users.phone' | transloco }}</th>
              <th class="hide-sm">{{ 'settings.center.users.lastLogin' | transloco }}</th>
              <th>{{ 'settings.center.users.status' | transloco }}</th>
              <th><span class="sr-only">{{ 'common.actions' | transloco }}</span></th>
            </tr>
          </thead>
          <tbody>
            @for (u of users(); track u.id) {
              <tr [class.inactive]="!u.active">
                <td>
                  <span class="strong">{{ u.name }}</span>
                  @if (u.isOwner) { <span class="badge info owner">{{ 'settings.center.users.owner' | transloco }}</span> }
                </td>
                <td><bdi dir="ltr" class="mono">{{ u.login }}</bdi></td>
                <td class="hide-sm"><bdi dir="ltr">{{ u.phone | phone }}</bdi></td>
                <td class="hide-sm muted">
                  @if (u.lastLoginAt) { {{ u.lastLoginAt | appDate: 'datetime' }} } @else { {{ 'settings.center.users.never' | transloco }} }
                </td>
                <td>
                  <span class="badge" [class.ok]="u.active" [class.muted]="!u.active">
                    {{ (u.active ? 'settings.center.users.active' : 'settings.center.users.inactive') | transloco }}
                  </span>
                </td>
                <td class="actions">
                  @if (!u.isOwner && u.id !== me()) {
                    <button mat-icon-button type="button" [matMenuTriggerFor]="menu" [attr.aria-label]="'common.actions' | transloco"
                            [attr.data-testid]="'user-actions-' + u.id">
                      <mat-icon>more_vert</mat-icon>
                    </button>
                    <mat-menu #menu="matMenu" xPosition="before">
                      <button mat-menu-item type="button" (click)="editRoles(u)"><mat-icon>admin_panel_settings</mat-icon>{{ 'settings.center.users.editRoles' | transloco }}</button>
                      <button mat-menu-item type="button" (click)="resetPassword(u)"><mat-icon>key</mat-icon>{{ 'settings.center.users.resetPassword' | transloco }}</button>
                      <button mat-menu-item type="button" (click)="setActive(u, !u.active)">
                        <mat-icon>{{ u.active ? 'block' : 'check_circle' }}</mat-icon>
                        {{ (u.active ? 'settings.center.users.deactivate' : 'settings.center.users.activate') | transloco }}
                      </button>
                    </mat-menu>
                  }
                </td>
              </tr>
            } @empty {
              @if (!loading()) { <tr><td colspan="6" class="empty-hint">{{ 'settings.center.users.empty' | transloco }}</td></tr> }
            }
          </tbody>
        </table>
      </div>
    </ecms-settings-section>
  `,
  styles: `
    .owner { margin-inline-start: 8px; }
    td { white-space: nowrap; }
    tr.inactive td { opacity: .6; }
    @media (max-width: 719.98px) { .hide-sm { display: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UsersSection {
  private models = inject(ModelApi);
  private api = inject(SettingsApi);
  private dialog = inject(MatDialog);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private auth = inject(AuthService);

  readonly users = signal<UserRow[]>([]);
  readonly roles = signal<RoleRow[]>([]);
  readonly loading = signal(false);
  readonly me = () => this.auth.user()?.id ?? 0;

  constructor() {
    void this.load();
  }

  async load() {
    this.loading.set(true);
    try {
      const [users, roles] = await Promise.all([
        firstValueFrom(this.models.search<Omit<UserRow, 'id'>>('user', { fields: ['name', 'login', 'phone', 'isOwner', 'lastLoginAt', 'active'], order: 'name asc', limit: 200, active: 'all' })),
        firstValueFrom(this.models.search<Omit<RoleRow, 'id'>>('role', { fields: ROLE_FIELDS, limit: 200 })),
      ]);
      this.users.set(users.records.map((u) => ({ ...u, active: u.active !== false })));
      this.roles.set(roles.records);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.loading.set(false);
    }
  }

  async create() {
    const ref = this.dialog.open<UserCreateDialog, RoleRow[], IssuedCredentials>(UserCreateDialog, { data: this.roles(), direction: this.i18n.dir(), maxWidth: '96vw' });
    const creds = await firstValueFrom(ref.afterClosed());
    if (!creds) return;
    this.showCredentials(this.i18n.t('settings.center.users.createdTitle'), creds);
    void this.load();
  }

  editRoles(u: UserRow) {
    this.dialog.open<UserRolesDialog, UserRolesData, boolean>(UserRolesDialog, {
      data: { userId: u.id, userName: u.name, roles: this.roles() }, direction: this.i18n.dir(), maxWidth: '96vw',
    });
  }

  async resetPassword(u: UserRow) {
    const ok = await this.confirm.ask({ title: this.i18n.t('settings.center.users.resetTitle'), message: this.i18n.t('settings.center.users.resetConfirm'), icon: 'key' });
    if (!ok) return;
    try {
      const creds = await firstValueFrom(this.api.resetPassword(u.id));
      this.showCredentials(this.i18n.t('settings.center.users.resetTitle'), { ...creds, login: creds.login || u.login });
    } catch (e) {
      this.toast.error(e);
    }
  }

  async setActive(u: UserRow, active: boolean) {
    if (!active) {
      const ok = await this.confirm.ask({ title: this.i18n.t('settings.center.users.deactivate'), message: this.i18n.t('settings.center.users.deactivateConfirm'), danger: true });
      if (!ok) return;
    }
    try {
      await firstValueFrom(this.models.update('user', u.id, { active }));
      this.users.update((list) => list.map((x) => (x.id === u.id ? { ...x, active } : x)));
      this.toast.success(this.i18n.t('settings.saved'));
    } catch (e) {
      this.toast.error(e);
    }
  }

  private showCredentials(title: string, creds: IssuedCredentials) {
    this.dialog.open<CredentialsDialog, CredentialsData>(CredentialsDialog, {
      data: { title, login: creds.login, password: creds.password }, direction: this.i18n.dir(), disableClose: !!creds.password, maxWidth: '96vw',
    });
  }
}
