import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import { APP_WEB_TID, isKioskOnly, type StaffDeviceDto } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppContext } from '../../../core/context/app-context';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { EcmsDialogs, dialogContext } from '../../../core/ui/dialogs';
import { SETTINGS_SCOPE } from '../center/center-section.base';
import type { RoleRow } from '../center/roles.model';
import { SettingsApi } from '../settings-api';
import { DevicesApi } from './devices-api';
import { DevicesList } from './devices-list';
import { visibleDevices } from './devices.model';
import { KioskPairingDialog, type KioskPairingData } from './kiosk-pairing.dialog';

export interface UserDevicesData {
  userId: number;
  userName: string;
  /** the center's roles (the users section has them): a self check-in device account holds only kiosk:checkin */
  roles: readonly RoleRow[];
}

/**
 * OWNER: P8-W (Phase 8). A center user's «الأجهزة» (Settings → المستخدمون → the row's actions; users:manage): the user's
 * browser sessions and, while the platform made the «ECMS Pro» app available to the center (AppContext.app()), the app
 * devices and paired self check-in tablets — «تسجيل الخروج» per device and «تسجيل الخروج من كل الأجهزة» (asked first).
 * For a self check-in device account (pos.ts isKioskOnly over the user's roles) while the app is available: «ربط جهاز
 * حضور ذاتي» (the pairing dialog's QR). Lazy: the users section imports it on click.
 */
@Component({
  selector: 'ecms-user-devices-dialog',
  imports: [TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, DevicesList],
  providers: [SETTINGS_SCOPE],
  template: `
    <div class="body" [attr.data-testid]="TID.panel">
      <p class="who"><tui-icon icon="@tui.user" /><bdi>{{ ctx.data.userName }}</bdi></p>
      @if (pairedNote()) {
        <div class="note ok" role="status" [attr.data-testid]="PTID.done"><tui-icon icon="@tui.circle-check" /><span>{{ 'settings.devices.pairing.paired' | transloco }}</span></div>
      }
      @if (canPair()) {
        <div class="pair">
          <div class="pair-text">
            <strong>{{ 'settings.devices.pairing.title' | transloco }}</strong>
            <span>{{ 'settings.devices.pairing.hint' | transloco }}</span>
          </div>
          <button tuiButton type="button" appearance="accent" size="m" iconStart="@tui.qr-code" [disabled]="busy() !== null" (click)="pair()"
                  [attr.data-testid]="PTID.open">{{ 'settings.devices.pairing.open' | transloco }}</button>
        </div>
      }
      @if (failed()) {
        <div class="note bad" role="alert">
          <tui-icon icon="@tui.circle-alert" /><span>{{ 'settings.devices.loadError' | transloco }}</span>
          <button tuiButton type="button" appearance="flat" size="s" (click)="load()">{{ 'common.retry' | transloco }}</button>
        </div>
      } @else {
        <ecms-devices-list [devices]="rows()" [loading]="loading()" [busy]="busy()" emptyKey="settings.devices.emptyUser" (end)="endOne($event)" />
      }
      <div class="dialog-actions">
        @if (rows().length) {
          <button tuiButton type="button" appearance="secondary-destructive" class="danger" iconStart="@tui.log-out" [loading]="busy() === 'all'" [disabled]="busy() !== null"
                  (click)="endAll()" [attr.data-testid]="TID.revokeAll">{{ 'settings.devices.endAll' | transloco }}</button>
        }
        <button tuiButton type="button" appearance="secondary" (click)="ctx.dismiss()">{{ 'common.close' | transloco }}</button>
      </div>
    </div>
  `,
  styles: `
    .body { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .who { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--ecms-text-2); tui-icon { font-size: 18px; } }
    .pair { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4);
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .pair-text { flex: 1 1 14rem; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px;
      span { color: var(--ecms-text-2); font-size: 13px; line-height: 1.5; } }
    .note { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m);
      tui-icon { flex: none; font-size: 18px; } span { flex: 1 1 12rem; } }
    .note.ok { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .note.bad { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .dialog-actions { flex-wrap: wrap; }
    .danger[data-appearance='secondary-destructive'] { color: var(--ecms-bad); }
    @media (max-width: 599.98px) { .pair button, .dialog-actions button { inline-size: 100%; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UserDevicesDialog {
  protected readonly TID = APP_WEB_TID.devices;
  protected readonly PTID = APP_WEB_TID.kioskPairing;
  protected readonly ctx = dialogContext<UserDevicesData, void>();
  private api = inject(DevicesApi);
  private settings = inject(SettingsApi);
  private app = inject(AppContext);
  private dialogs = inject(EcmsDialogs);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);

  private readonly appOn = computed(() => this.app.app() !== null);
  private readonly all = signal<StaffDeviceDto[]>([]);
  protected readonly rows = computed(() => visibleDevices(this.all(), this.appOn()));
  protected readonly loading = signal(true);
  protected readonly failed = signal(false);
  protected readonly busy = signal<string | null>(null);
  /** the account holds only kiosk:checkin (its roles' permissions) */
  private readonly kioskOnly = signal(false);
  protected readonly canPair = computed(() => this.appOn() && this.kioskOnly() && !this.loading());
  protected readonly pairedNote = signal(false);

  constructor() {
    void this.load();
    void this.loadRoles();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.failed.set(false);
    try {
      this.all.set(await this.api.user(this.ctx.data.userId));
    } catch {
      this.failed.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  private async loadRoles(): Promise<void> {
    try {
      const ids = new Set(await firstValueFrom(this.settings.userRoleIds(this.ctx.data.userId)));
      const perms = this.ctx.data.roles.filter((r) => ids.has(r.id)).flatMap((r) => r.permissions ?? []);
      this.kioskOnly.set(isKioskOnly({ isOwner: false, roles: [], perms }));
    } catch {
      this.kioskOnly.set(false);
    }
  }

  protected async pair(): Promise<void> {
    this.pairedNote.set(false);
    const data: KioskPairingData = { userId: this.ctx.data.userId, userName: this.ctx.data.userName, before: this.all().map((d) => d.id) };
    const paired = await this.dialogs.open<boolean, KioskPairingData>(KioskPairingDialog, {
      data, label: this.i18n.t('settings.devices.pairing.title'), size: 's',
    });
    if (paired) this.pairedNote.set(true);
    void this.load();
  }

  protected async endOne(d: StaffDeviceDto): Promise<void> {
    if (d.mode === 'kiosk') {
      const ok = await this.confirm.ask({
        title: this.i18n.t('settings.devices.endKioskTitle'), message: this.i18n.t('settings.devices.endKioskMessage'),
        confirmText: this.i18n.t('settings.devices.end'), danger: true, icon: 'tablet', confirmTestId: this.TID.confirm,
      });
      if (!ok) return;
    }
    this.busy.set(d.id);
    try {
      await this.api.endUserDevice(this.ctx.data.userId, d.id);
      this.all.update((list) => list.filter((x) => x.id !== d.id));
      this.toast.success(this.i18n.t('settings.devices.ended'));
    } catch (e) {
      this.toast.error(e);
      void this.load();
    } finally {
      this.busy.set(null);
    }
  }

  protected async endAll(): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('settings.devices.endAllTitle'), message: this.i18n.t('settings.devices.endAllMessage'),
      confirmText: this.i18n.t('settings.devices.endAllConfirm'), danger: true, icon: 'log-out', confirmTestId: this.TID.confirm,
    });
    if (!ok) return;
    this.busy.set('all');
    try {
      await this.api.endUserAll(this.ctx.data.userId);
      this.all.set([]);
      this.toast.success(this.i18n.t('settings.devices.endedAll'));
    } catch (e) {
      this.toast.error(e);
      void this.load();
    } finally {
      this.busy.set(null);
    }
  }
}
