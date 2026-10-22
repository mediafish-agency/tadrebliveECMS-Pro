import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { APP_WEB_TID, type StaffDeviceDto } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppContext } from '../../../core/context/app-context';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { SETTINGS_SCOPE } from '../center/center-section.base';
import { DevicesApi } from './devices-api';
import { DevicesList } from './devices-list';
import { visibleDevices } from './devices.model';

/**
 * OWNER: P8-W (Phase 8). «أجهزتي» on /settings/me (center hosts): where the signed-in user is signed in — each browser
 * session and, while the platform made the «ECMS Pro» app available to the center (AppContext.app()), each app device
 * and paired tablet — with «تسجيل الخروج» per device and «تسجيل الخروج من الأجهزة الأخرى» (asked first). The API ends
 * an app device's access at once (A1's revocation matrix).
 */
@Component({
  selector: 'ecms-my-devices',
  imports: [TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, DevicesList],
  providers: [SETTINGS_SCOPE],
  template: `
    <section class="card" [attr.data-testid]="TID.panel" aria-labelledby="my-devices-title">
      <header class="section-header">
        <span class="section-icon"><tui-icon icon="@tui.monitor-smartphone" /></span>
        <div class="heads">
          <h2 id="my-devices-title">{{ 'settings.devices.title' | transloco }}</h2>
          <p class="card-hint">{{ (appOn() ? 'settings.devices.hintApp' : 'settings.devices.hint') | transloco }}</p>
        </div>
      </header>
      @if (failed()) {
        <div class="notice bad" role="alert">
          <tui-icon icon="@tui.circle-alert" /><span>{{ 'settings.devices.loadError' | transloco }}</span>
          <button tuiButton type="button" appearance="flat" size="s" (click)="load()">{{ 'common.retry' | transloco }}</button>
        </div>
      } @else {
        <ecms-devices-list [devices]="rows()" [loading]="loading()" [busy]="busy()" (end)="endOne($event)" />
        @if (others()) {
          <div class="actions">
            <button tuiButton type="button" appearance="secondary" size="m" iconStart="@tui.log-out" [loading]="busy() === 'others'"
                    [disabled]="busy() !== null" (click)="endOthers()" [attr.data-testid]="TID.revokeOthers">
              {{ 'settings.devices.endOthers' | transloco }}
            </button>
          </div>
        }
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .heads { min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .card-hint { margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); padding-block-start: var(--ecms-space-3); border-block-start: 1px solid var(--ecms-border); }
    .notice { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m);
      background: var(--ecms-bad-bg); color: var(--ecms-bad); tui-icon { flex: none; font-size: 18px; } span { flex: 1 1 12rem; } }
    @media (max-width: 599.98px) { .actions button { inline-size: 100%; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MyDevices {
  protected readonly TID = APP_WEB_TID.devices;
  private api = inject(DevicesApi);
  private ctx = inject(AppContext);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);

  protected readonly appOn = computed(() => this.ctx.app() !== null);
  private readonly all = signal<StaffDeviceDto[]>([]);
  protected readonly rows = computed(() => visibleDevices(this.all(), this.appOn()));
  /** «الأجهزة الأخرى» acts on every other family the API knows (app ones too) — offered while one is listed here */
  protected readonly others = computed(() => this.rows().some((d) => !d.current));
  protected readonly loading = signal(true);
  protected readonly failed = signal(false);
  protected readonly busy = signal<string | null>(null);

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.failed.set(false);
    try {
      this.all.set(await this.api.mine());
    } catch {
      this.failed.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  protected async endOne(d: StaffDeviceDto): Promise<void> {
    this.busy.set(d.id);
    try {
      await this.api.endMine(d.id);
      this.all.update((list) => list.filter((x) => x.id !== d.id));
      this.toast.success(this.i18n.t('settings.devices.ended'));
    } catch (e) {
      this.toast.error(e);
      void this.load();
    } finally {
      this.busy.set(null);
    }
  }

  protected async endOthers(): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('settings.devices.endOthersTitle'), message: this.i18n.t('settings.devices.endOthersMessage'),
      confirmText: this.i18n.t('settings.devices.endOthersConfirm'), danger: true, icon: 'log-out', confirmTestId: this.TID.confirm,
    });
    if (!ok) return;
    this.busy.set('others');
    try {
      await this.api.endOthers();
      this.all.update((list) => list.filter((x) => x.current));
      this.toast.success(this.i18n.t('settings.devices.endedOthers'));
    } catch (e) {
      this.toast.error(e);
      void this.load();
    } finally {
      this.busy.set(null);
    }
  }
}
