import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { TuiButton, TuiDataList, TuiDropdown, TuiHint, TuiIcon } from '@taiga-ui/core';
import { TuiAvatar, TuiBadge, TuiSkeleton, TuiStatus } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { PLATFORM_ROLE_LABELS, isPlatformRole, type PlatformRole } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { AdminApi, isMissingEndpoint } from '../admin-api';
import { ADMIN_TID } from '../admin-tid';
import { PLATFORM_SCOPE } from '../platform-api';
import { PlatformAccess } from '../platform-access';
import { StaffCreateDialog, StaffPasswordDialog, StaffRoleDialog } from './staff-dialogs';
import { SECURITY_SCOPE, SecurityApi, staffTotpResetTid, totpRequiredRole } from '../security/security-api';

interface StaffRow {
  id: number;
  name: string;
  email: string;
  role: PlatformRole | string | null;
  phone: string | null;
  totpEnabled: boolean | null;
  lastLoginAt: string | null;
  active: boolean;
}

/**
 * initials for the avatar: the first letters of the first two words, skipping the Arabic article «ال» (and the joined
 * «لل») so «موظف المراجعة» reads «مم», not «ما»
 */
export const initials = (name: string): string =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => (/^(ال|لل)./.test(w) ? w.slice(2) : w)[0] ?? '').join('');

/**
 * /admin/staff «فريق المنصة» (docs/SAAS-DESIGN.md §5.6; owner only to change anything: `staff:manage`): the members
 * with their role, last sign-in and state; «إضافة عضو» (API.platform.staff.create: the one-time password is shown
 * once), «إعادة تعيين كلمة المرور» (a new one-time password; the member's sessions end), «تغيير الدور» and archive
 * through the engine model `platform-admin`. A member never archives or demotes themself here.
 */
@Component({
  selector: 'ecms-staff-page',
  imports: [
    TranslocoPipe, TuiAvatar, TuiBadge, TuiButton, TuiDataList, TuiDropdown, TuiHint, TuiIcon, TuiSkeleton, TuiStatus, PageHeader, EmptyState, ...I18N_PIPES,
  ],
  providers: [PLATFORM_SCOPE, SECURITY_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page enter">
      <ecms-page-header [title]="'platform.staff.title' | transloco" [subtitle]="'platform.staff.subtitle' | transloco">
        @if (canManage()) {
          <button tuiButton type="button" appearance="accent" iconStart="@tui.user-plus" (click)="create()" [attr.data-testid]="TID.staffCreate">
            {{ 'platform.staff.add' | transloco }}
          </button>
        }
      </ecms-page-header>

      <section class="card flush">
        @if (loading() && !rows().length) {
          <div class="sk-list">@for (i of [0, 1, 2]; track i) { <span class="sk" [tuiSkeleton]="true"></span> }</div>
        } @else if (failed()) {
          <ecms-empty-state icon="cloud-off" [title]="'errors.generic' | transloco" message="">
            <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" (click)="load()">{{ 'common.retry' | transloco }}</button>
          </ecms-empty-state>
        } @else if (!rows().length) {
          <ecms-empty-state icon="shield-user" [title]="'platform.staff.empty' | transloco" message="" />
        } @else {
          <div class="table-wrap stack-sm">
            <table class="simple">
              <thead>
                <tr>
                  <th>{{ 'platform.staff.name' | transloco }}</th>
                  <th>{{ 'platform.staff.role' | transloco }}</th>
                  <th>{{ 'platform.staff.lastLogin' | transloco }}</th>
                  <th>{{ 'platform.staff.state' | transloco }}</th>
                  @if (canManage()) { <th><span class="sr-only">{{ 'common.actions' | transloco }}</span></th> }
                </tr>
              </thead>
              <tbody>
                @for (r of rows(); track r.id) {
                  <tr [class.archived]="!r.active" [attr.data-testid]="TID.staffRow(r.id)">
                    <td class="c-who">
                      <div class="who">
                        <span tuiAvatar size="s" class="av">{{ initial(r.name) }}</span>
                        <div class="who-text">
                          <bdi class="name trunc">{{ r.name }}</bdi>
                          <bdi dir="ltr" class="email">{{ r.email }}</bdi>
                        </div>
                        @if (r.id === me()) { <span tuiBadge appearance="neutral" size="s">{{ 'platform.staff.you' | transloco }}</span> }
                      </div>
                    </td>
                    <td class="c-role">{{ roleLabel(r.role) }}</td>
                    <td class="num c-login" [attr.data-label]="'platform.staff.lastLogin' | transloco">{{ (r.lastLoginAt | appDate: 'datetime') || ('platform.staff.never' | transloco) }}</td>
                    <td class="c-state">
                      @if (r.active) { <span tuiBadge tuiStatus appearance="positive" size="s">{{ 'platform.staff.active' | transloco }}</span> }
                      @else { <span tuiBadge tuiStatus appearance="neutral" size="s">{{ 'platform.staff.archived' | transloco }}</span> }
                      @if (r.totpEnabled) { <tui-icon icon="@tui.shield-check" class="totp" [tuiHint]="'platform.staff.totp' | transloco" [attr.aria-label]="'security.staff.on' | transloco" /> }
                      @else if (r.active && needsTotp(r)) {
                        <tui-icon icon="@tui.shield-alert" class="totp missing" [tuiHint]="'security.staff.missing' | transloco"
                                  [attr.aria-label]="'security.staff.missing' | transloco" [attr.data-testid]="'admin-staff-totp-missing-' + r.id" />
                      }
                    </td>
                    @if (canManage()) {
                      <td class="actions c-actions">
                        <button tuiIconButton type="button" size="s" appearance="flat" iconStart="@tui.ellipsis-vertical" [tuiDropdown]="menu"
                                [tuiDropdownOpen]="menuFor() === r.id" (tuiDropdownOpenChange)="menuFor.set($event ? r.id : null)" tuiDropdownAlign="end"
                                [attr.data-testid]="TID.staffMenu(r.id)">{{ 'common.actions' | transloco }}</button>
                        <ng-template #menu>
                          <tui-data-list size="m">
                            <button tuiOption type="button" iconStart="@tui.key-round" (click)="reset(r)" [disabled]="!r.active"
                                    [attr.data-testid]="TID.staffReset(r.id)">{{ 'platform.staff.resetPassword' | transloco }}</button>
                            <button tuiOption type="button" iconStart="@tui.shield-off" (click)="resetTotp(r)" [disabled]="!r.totpEnabled || r.id === me()"
                                    [attr.data-testid]="totpResetTid(r.id)">{{ 'security.staff.reset' | transloco }}</button>
                            <button tuiOption type="button" iconStart="@tui.shield-user" (click)="changeRole(r)" [disabled]="r.id === me() || !r.active"
                                    [attr.data-testid]="TID.staffRoleChange(r.id)">{{ 'platform.staff.changeRole' | transloco }}</button>
                            <button tuiOption type="button" [iconStart]="r.active ? '@tui.archive' : '@tui.archive-restore'" (click)="setActive(r, !r.active)"
                                    [disabled]="r.id === me()" [attr.data-testid]="TID.staffArchive(r.id)">
                              {{ (r.active ? 'common.archive' : 'common.unarchive') | transloco }}
                            </button>
                          </tui-data-list>
                        </ng-template>
                      </td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </section>
    </div>
  `,
  styles: `
    .sk-list { display: flex; flex-direction: column; gap: 8px; padding: var(--ecms-space-4); }
    .sk { display: block; block-size: 52px; border-radius: var(--ecms-radius-m); }
    .who { display: flex; align-items: center; gap: var(--ecms-space-3); min-inline-size: 0; }
    .av { flex: none; background: var(--ecms-ink-soft); color: var(--ecms-text); font-weight: 600; }
    .who-text { display: flex; flex-direction: column; min-inline-size: 0; }
    .name { font-weight: 600; }
    .email { color: var(--ecms-text-2); font-size: 12px; }
    tr.archived td { color: var(--ecms-text-3); }
    .totp { margin-inline-start: 6px; font-size: 16px; color: var(--ecms-ok); vertical-align: middle; }
    .totp.missing { color: var(--ecms-warn); }
    .sr-only { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    /* the visually hidden header text is positioned inside the scrolling table, never beside it (a phone would scroll sideways) */
    .table-wrap { position: relative; }
    @media (max-width: 599.98px) {
      /* one row-card per member:  name and email · [⋮] / role · last sign-in · state */
      .table-wrap.stack-sm {
        overflow: visible;
        table, tbody { display: block; }
        thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
        tbody tr {
          display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 6px var(--ecms-space-3);
          padding: 12px 14px; border-block-start: 1px solid var(--ecms-border);
        }
        tbody tr:first-child { border-block-start: 0; }
        td { display: block; padding: 0; border: 0; white-space: normal; min-inline-size: 0; }
        .c-who { grid-column: 1; grid-row: 1; }
        .c-actions { grid-column: 2; grid-row: 1; }
        .c-role { grid-column: 1; grid-row: 2; font-weight: 500; }
        .c-state { grid-column: 2; grid-row: 2; justify-self: end; }
        .c-login { grid-column: 1 / -1; grid-row: 3; color: var(--ecms-text-2); font-size: 12px; }
        td[data-label]::before { content: attr(data-label) ': '; color: var(--ecms-text-3); }
      }
    }
  `,
})
export class StaffPage {
  protected readonly TID = ADMIN_TID;
  private models = inject(ModelApi);
  private api = inject(AdminApi);
  private dialogs = inject(EcmsDialogs);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private access = inject(PlatformAccess);
  private destroyRef = inject(DestroyRef);
  private security = inject(SecurityApi);
  protected readonly totpResetTid = staffTotpResetTid;
  readonly rows = signal<StaffRow[]>([]);
  readonly loading = signal(false);
  readonly failed = signal(false);
  readonly menuFor = signal<number | null>(null);
  protected readonly canManage = computed(() => this.access.can('staff:manage'));
  protected readonly me = this.access.userId;

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.failed.set(false);
    try {
      const r = await firstValueFrom(this.models.search<Omit<StaffRow, 'id'>>('platform-admin', {
        active: 'all', order: 'id asc', limit: 200, fields: ['name', 'email', 'role', 'phone', 'totpEnabled', 'lastLoginAt', 'active'],
      }));
      this.rows.set(r.records.map((x) => ({ ...x, active: x.active !== false })));
    } catch {
      this.failed.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  /** owner / accounting without two-step verification (A4): the readiness item `totp_enrolled` waits for them */
  protected needsTotp(row: StaffRow): boolean {
    return !row.totpEnabled && totpRequiredRole(row.role);
  }

  /** «إعادة ضبط التحقق بخطوتين» (A4): the member lost their device — their sessions end and they set it up again. */
  async resetTotp(row: StaffRow): Promise<void> {
    this.menuFor.set(null);
    const ok = await this.confirm.ask({
      title: this.i18n.t('security.staff.reset'), message: `${row.name}\n${this.i18n.t('security.staff.resetConfirm')}`,
      danger: true, icon: 'shield-off', confirmText: this.i18n.t('security.staff.reset'),
    });
    if (!ok) return;
    try {
      await this.security.resetStaff(row.id);
      this.toast.success(this.i18n.t('security.staff.resetDone'));
      await this.load();
    } catch (e) {
      if (isMissingEndpoint(e)) this.toast.info(this.i18n.t('platform.notAvailable'));
      else this.toast.error(e);
    }
  }

  protected initial(name: string): string {
    return initials(name);
  }

  protected roleLabel(role: string | null): string {
    return role && isPlatformRole(role) ? this.i18n.l(PLATFORM_ROLE_LABELS[role]) : (role ?? '—');
  }

  async create(): Promise<void> {
    const r = await this.dialogs.open<{ id: number; oneTimePassword: string; email: string } | null>(StaffCreateDialog, {
      label: this.i18n.t('platform.staff.add'), size: 'm', destroyRef: this.destroyRef,
    });
    if (!r) return;
    await this.showPassword(r.email, r.oneTimePassword);
    await this.load();
  }

  async reset(row: StaffRow): Promise<void> {
    this.menuFor.set(null);
    const ok = await this.confirm.ask({
      title: this.i18n.t('platform.staff.resetPassword'), message: `${row.name}\n${this.i18n.t('platform.staff.resetConfirm')}`,
      icon: 'key-round', confirmText: this.i18n.t('platform.staff.resetPassword'),
    });
    if (!ok) return;
    try {
      const r = await firstValueFrom(this.api.resetStaffPassword(row.id));
      await this.showPassword(row.email, r.oneTimePassword);
    } catch (e) {
      if (isMissingEndpoint(e)) this.toast.info(this.i18n.t('platform.notAvailable'));
      else this.toast.error(e);
    }
  }

  async changeRole(row: StaffRow): Promise<void> {
    this.menuFor.set(null);
    const role = await this.dialogs.open<PlatformRole | null, { name: string; role: PlatformRole | null }>(StaffRoleDialog, {
      label: this.i18n.t('platform.staff.changeRole'), size: 's', destroyRef: this.destroyRef,
      data: { name: row.name, role: row.role && isPlatformRole(row.role) ? row.role : null },
    });
    if (!role || role === row.role) return;
    try {
      await firstValueFrom(this.models.update('platform-admin', row.id, { role }));
      this.toast.success(this.i18n.t('common.saved'));
      await this.load();
    } catch (e) {
      this.toast.error(e);
    }
  }

  async setActive(row: StaffRow, active: boolean): Promise<void> {
    this.menuFor.set(null);
    if (!active) {
      const ok = await this.confirm.ask({
        title: this.i18n.t('platform.staff.archiveTitle'), message: `${row.name}\n${this.i18n.t('platform.staff.archiveConfirm')}`,
        danger: true, icon: 'archive', confirmText: this.i18n.t('common.archive'),
      });
      if (!ok) return;
    }
    try {
      await firstValueFrom(this.models.bulk('platform-admin', { ids: [row.id], action: active ? 'unarchive' : 'archive' }));
      this.toast.success(this.i18n.t(active ? 'platform.staff.restored' : 'platform.staff.archivedDone'));
      await this.load();
    } catch (e) {
      this.toast.error(e);
    }
  }

  private async showPassword(login: string, password: string): Promise<void> {
    await this.dialogs.open<void, { login: string; password: string }>(StaffPasswordDialog, {
      label: this.i18n.t('platform.staff.passwordTitle'), size: 'm', dismissible: false, destroyRef: this.destroyRef, data: { login, password },
    });
  }
}
