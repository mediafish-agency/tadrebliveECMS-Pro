import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiIcon } from '@taiga-ui/core';
import { TuiAvatar, TuiBadge, TuiSkeleton, TuiStatus } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { APP_WEB_TID, PEOPLE_TID } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { AuthService } from '../../../core/auth/auth.service';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe, LoginPipe, PhonePipe } from '../../../core/i18n/pipes';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { canEditProfiles } from '../../../shared/avatar/avatar-editor';
import { UserAvatar } from '../../../shared/ui/user-avatar';
import { type IssuedCredentials, SettingsApi } from '../settings-api';
import { CredentialsDialog, type CredentialsData } from './credentials.dialog';
import { ROLE_FIELDS, type RoleRow } from './roles.model';
import { SettingsSection } from './settings-section';
import { UserCreateDialog } from './user-create.dialog';
import { UserRolesDialog, type UserRolesData } from './user-roles.dialog';
import type { UserDevicesData } from '../devices/user-devices.dialog';
import type { UserProfileData } from './user-profile.dialog';

interface UserRow {
  id: number;
  name: string;
  login: string;
  phone: string | null;
  isOwner: boolean;
  lastLoginAt: string | null;
  active: boolean;
  /** «الصورة الشخصية»: the 256 px path, null = initials */
  avatarPath: string | null;
}

/**
 * Center users: list (with their «الصورة الشخصية»), create (one-time password), «الملف الشخصي» (the name and photo,
 * user:update), roles, password reset, enable/disable.
 */
@Component({
  selector: 'ecms-users-section',
  imports: [
    TranslocoPipe, TuiButton, TuiDataList, TuiDropdown, TuiIcon, TuiAvatar, TuiBadge, TuiSkeleton, TuiStatus, AppDatePipe, LoginPipe, PhonePipe,
    SettingsSection, UserAvatar,
  ],
  template: `
    <ecms-settings-section icon="users-round" [title]="'settings.center.sections.users' | transloco" [hint]="'settings.center.hints.users' | transloco" [savable]="false">
      <button sectionActions tuiButton type="button" appearance="accent" iconStart="@tui.user-plus" (click)="create()" [attr.data-testid]="PTID.add">
        {{ 'settings.center.users.add' | transloco }}
      </button>

      <div class="table-wrap">
        <table class="simple users" [attr.data-testid]="PTID.table" [attr.aria-busy]="loading()">
          <thead>
            <tr>
              <th>{{ 'settings.center.users.name' | transloco }}</th>
              <th class="hide-sm">{{ 'settings.center.users.phone' | transloco }}</th>
              <th class="hide-md">{{ 'settings.center.users.lastLogin' | transloco }}</th>
              <th>{{ 'settings.center.users.status' | transloco }}</th>
              <th class="act-col"><span class="sr-only">{{ 'common.actions' | transloco }}</span></th>
            </tr>
          </thead>
          <tbody>
            @if (loading() && !users().length) {
              @for (i of skeletonRows; track i) {
                <tr class="skel">
                  <td><div class="who"><span tuiAvatar size="s" [tuiSkeleton]="true"></span><span [tuiSkeleton]="true">مستخدم المركز</span></div></td>
                  <td class="hide-sm"><span [tuiSkeleton]="true">010 0000 0000</span></td>
                  <td class="hide-md"><span [tuiSkeleton]="true">01/01/2026</span></td>
                  <td><span [tuiSkeleton]="true">نشط</span></td>
                  <td></td>
                </tr>
              }
            }
            @for (u of users(); track u.id) {
              <tr [class.inactive]="!u.active">
                <td>
                  <div class="who">
                    <ecms-user-avatar size="s" [tone]="u.isOwner ? 'ink' : 'soft'" [name]="u.name" [src]="u.avatarPath" />
                    <div class="who-text">
                      <div class="name-line">
                        <span class="name">{{ u.name }}</span>
                        @if (u.isOwner) { <span tuiBadge size="s" appearance="neutral" class="owner-badge">{{ 'settings.center.users.owner' | transloco }}</span> }
                      </div>
                      <span class="login"><bdi dir="ltr">{{ u.login | login }}</bdi></span>
                    </div>
                  </div>
                </td>
                <td class="hide-sm num"><bdi dir="ltr">{{ (u.phone | phone) || '—' }}</bdi></td>
                <td class="hide-md muted">
                  @if (u.lastLoginAt) { {{ u.lastLoginAt | appDate: 'datetime' }} } @else { {{ 'settings.center.users.never' | transloco }} }
                </td>
                <td>
                  <span tuiBadge tuiStatus size="m" [appearance]="u.active ? 'positive' : 'neutral'">
                    {{ (u.active ? 'settings.center.users.active' : 'settings.center.users.inactive') | transloco }}
                  </span>
                </td>
                <td class="actions" [attr.data-testid]="u.id === firstActionable() ? PTID.rowActions : null">
                  @if (!u.isOwner && u.id !== me()) {
                    <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.ellipsis-vertical"
                            [tuiDropdown]="menu" [tuiDropdownOpen]="menuFor() === u.id" (tuiDropdownOpenChange)="menuFor.set($event ? u.id : null)"
                            tuiDropdownAlign="end" [attr.data-testid]="'user-actions-' + u.id">{{ 'common.actions' | transloco }}</button>
                    <ng-template #menu>
                      <tui-data-list>
                        @if (canProfile()) {
                          <!-- «الملف الشخصي»: the name and «الصورة الشخصية» (a lazy dialog; user:update) -->
                          <button tuiOption type="button" iconStart="@tui.circle-user-round" (click)="profile(u)" [attr.data-testid]="PTID.profile(u.id)">
                            {{ 'settings.center.users.profile' | transloco }}
                          </button>
                        }
                        <button tuiOption type="button" iconStart="@tui.shield-user" (click)="editRoles(u)">{{ 'settings.center.users.editRoles' | transloco }}</button>
                        <button tuiOption type="button" iconStart="@tui.key-round" (click)="resetPassword(u)">{{ 'settings.center.users.resetPassword' | transloco }}</button>
                        <!-- «الأجهزة» (Phase 8, P8-W: features/settings/devices, a lazy dialog) -->
                        <button tuiOption type="button" iconStart="@tui.monitor-smartphone" (click)="devices(u)" [attr.data-testid]="DTID.userOpen(u.id)">{{ 'settings.devices.open' | transloco }}</button>
                        <button tuiOption type="button" [iconStart]="u.active ? '@tui.ban' : '@tui.circle-check'" [class.danger]="u.active" (click)="setActive(u, !u.active)">
                          {{ (u.active ? 'settings.center.users.deactivate' : 'settings.center.users.activate') | transloco }}
                        </button>
                      </tui-data-list>
                    </ng-template>
                  }
                </td>
              </tr>
            } @empty {
              @if (!loading()) {
                <tr><td colspan="5"><div class="empty-hint"><tui-icon icon="@tui.user-x" /><span>{{ 'settings.center.users.empty' | transloco }}</span></div></td></tr>
              }
            }
          </tbody>
        </table>
      </div>
    </ecms-settings-section>
  `,
  styles: `
    .table-wrap { border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .users td { white-space: nowrap; }
    .who { display: flex; align-items: center; gap: 10px; min-inline-size: 0; }
    .who-text { display: flex; flex-direction: column; min-inline-size: 0; }
    .name-line { display: flex; align-items: center; gap: 8px; }
    .name { font-weight: 500; min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; }
    .login { color: var(--ecms-text-3); font-size: 12px; text-align: start; }
    .act-col { inline-size: 48px; }
    tr.inactive .who, tr.inactive .num { opacity: .55; }
    .danger { color: var(--ecms-bad); }
    @media (max-width: 959.98px) { .hide-md { display: none; } }
    @media (max-width: 599.98px) { .hide-sm { display: none; } .owner-badge { display: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UsersSection {
  protected readonly DTID = APP_WEB_TID.devices;
  protected readonly PTID = PEOPLE_TID.users;
  private models = inject(ModelApi);
  private api = inject(SettingsApi);
  private dialogs = inject(EcmsDialogs);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private auth = inject(AuthService);

  protected readonly skeletonRows = [1, 2, 3];
  /** «الملف الشخصي» of another user: user:update */
  protected readonly canProfile = computed(() => canEditProfiles(this.auth.user()));
  readonly users = signal<UserRow[]>([]);
  readonly roles = signal<RoleRow[]>([]);
  readonly loading = signal(false);
  /** user id whose actions menu is open */
  readonly menuFor = signal<number | null>(null);
  readonly me = () => this.auth.user()?.id ?? 0;
  /** the first row with the ⋮ menu (not the owner, not me): the guided tour's anchor (PEOPLE_TID.users.rowActions) */
  protected readonly firstActionable = computed(() => this.users().find((u) => !u.isOwner && u.id !== this.me())?.id ?? null);
  /** the first load: «add» waits for it, the new-user dialog lists the roles */
  private readonly ready = this.load();

  async load() {
    this.loading.set(true);
    try {
      const [users, roles] = await Promise.all([
        firstValueFrom(this.models.search<Omit<UserRow, 'id'>>('user', { fields: ['name', 'login', 'phone', 'isOwner', 'lastLoginAt', 'active', 'avatarPath'], order: 'name asc', limit: 200, active: 'all' })),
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
    await this.ready;
    const creds = await this.dialogs.open<IssuedCredentials, RoleRow[]>(UserCreateDialog, {
      data: this.roles(), label: this.i18n.t('settings.center.users.createTitle'), size: 'm',
    });
    if (!creds) return;
    this.showCredentials(this.i18n.t('settings.center.users.createdTitle'), creds);
    void this.load();
  }

  editRoles(u: UserRow) {
    this.menuFor.set(null);
    void this.dialogs.open<boolean, UserRolesData>(UserRolesDialog, {
      data: { userId: u.id, userName: u.name, roles: this.roles() }, label: this.i18n.t('settings.center.users.editRoles'), size: 'm',
    });
  }

  /** «الملف الشخصي»: the name and the photo (and «بموافقة المدرس») — its own chunk, loaded on click; the row follows each change. */
  async profile(u: UserRow) {
    this.menuFor.set(null);
    const { UserProfileDialog } = await import('./user-profile.dialog');
    void this.dialogs.open<void, UserProfileData>(UserProfileDialog, {
      data: {
        userId: u.id, userName: u.name,
        changed: (p) => this.users.update((list) => list.map((x) => (x.id === p.id ? { ...x, name: p.name, avatarPath: p.avatar } : x))),
      },
      label: this.i18n.t('settings.center.users.profileTitle'), size: 'm',
    });
  }

  /** A user's «الأجهزة» (Phase 8, P8-W): sessions, app devices, kiosk pairing — its own chunk, loaded on click. */
  async devices(u: UserRow) {
    this.menuFor.set(null);
    await this.ready;
    const { UserDevicesDialog } = await import('../devices/user-devices.dialog');
    void this.dialogs.open<void, UserDevicesData>(UserDevicesDialog, {
      data: { userId: u.id, userName: u.name, roles: this.roles() }, label: this.i18n.t('settings.devices.userTitle'), size: 'm',
    });
  }

  async resetPassword(u: UserRow) {
    this.menuFor.set(null);
    const ok = await this.confirm.ask({ title: this.i18n.t('settings.center.users.resetTitle'), message: this.i18n.t('settings.center.users.resetConfirm'), icon: 'key-round' });
    if (!ok) return;
    try {
      const creds = await firstValueFrom(this.api.resetPassword(u.id));
      this.showCredentials(this.i18n.t('settings.center.users.resetTitle'), { ...creds, login: creds.login || u.login });
    } catch (e) {
      this.toast.error(e);
    }
  }

  async setActive(u: UserRow, active: boolean) {
    this.menuFor.set(null);
    if (!active) {
      const ok = await this.confirm.ask({ title: this.i18n.t('settings.center.users.deactivate'), message: this.i18n.t('settings.center.users.deactivateConfirm'), danger: true, icon: 'ban' });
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
    void this.dialogs.open<void, CredentialsData>(CredentialsDialog, {
      data: { title, login: creds.login, password: creds.password }, label: title, size: 's',
      // a one-time password must not be lost to a stray Esc / overlay click
      dismissible: !creds.password, closable: !creds.password,
    });
  }
}
