import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import { APP_WEB_TID, type StaffDeviceDto } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe } from '../../../core/i18n/pipes';
import { SETTINGS_SCOPE } from '../center/center-section.base';
import { deviceIcon, deviceName, platformName } from './devices.model';

/**
 * OWNER: P8-W (Phase 8). The rows of a «الأجهزة» panel — «أجهزتي» (my settings) and a user's devices (the users
 * section's dialog): a browser or an «ECMS Pro» device (its label, platform, version, a self check-in tablet, push),
 * when it signed in and was last used, «هذا الجهاز», and «تسجيل الخروج» on every other row. The parent filters the rows
 * (devices.model.ts visibleDevices) and does the calls.
 */
@Component({
  selector: 'ecms-devices-list',
  imports: [TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, TuiSkeleton, AppDatePipe],
  providers: [SETTINGS_SCOPE],
  template: `
    @if (loading()) {
      <div class="list" aria-busy="true">
        @for (i of [0, 1]; track i) { <span class="sk" [tuiSkeleton]="true"></span> }
      </div>
    } @else {
      <ul class="list" role="list">
        @for (d of devices(); track d.id) {
          <li class="device" [attr.data-testid]="TID.row" [attr.data-kind]="d.kind" [attr.data-mode]="d.mode" [attr.data-current]="d.current || null">
            <span class="dev-ico" aria-hidden="true"><tui-icon [icon]="'@tui.' + icon(d)" /></span>
            <div class="dev-main">
              <span class="dev-name">
                <bdi>{{ name(d) }}</bdi>
                @if (d.current) { <span class="current" [attr.data-testid]="TID.current">{{ 'settings.devices.current' | transloco }}</span> }
                @if (d.mode === 'kiosk') { <span class="tag">{{ 'settings.devices.kiosk' | transloco }}</span> }
              </span>
              @if (d.kind === 'app') {
                <span class="dev-sub">
                  <span>{{ 'settings.devices.app' | transloco }}</span>
                  @if (platform(d); as p) { <span class="sep" aria-hidden="true">·</span><bdi dir="ltr">{{ p }}</bdi> }
                  @if (d.appVersion) {
                    <span class="sep" aria-hidden="true">·</span>
                    <span>{{ 'settings.devices.version' | transloco }} <bdi dir="ltr" class="num">{{ d.appVersion }}</bdi></span>
                  }
                  <span class="sep" aria-hidden="true">·</span>
                  <span>{{ (d.push ? 'settings.devices.pushOn' : 'settings.devices.pushOff') | transloco }}</span>
                </span>
              } @else {
                <span class="dev-sub">{{ 'settings.devices.web' | transloco }}</span>
              }
              <span class="dev-sub">
                <span>{{ 'settings.devices.since' | transloco }} <bdi>{{ d.createdAt | appDate: 'datetime' }}</bdi></span>
                @if (d.lastSeenAt) {
                  <span class="sep" aria-hidden="true">·</span>
                  <span>{{ 'settings.devices.lastUsed' | transloco }} <bdi>{{ d.lastSeenAt | appDate: 'datetime' }}</bdi></span>
                }
              </span>
            </div>
            @if (!d.current && canEnd()) {
              <button tuiButton type="button" appearance="secondary-destructive" size="s" class="end danger" [loading]="busy() === d.id" [disabled]="busy() !== null"
                      (click)="end.emit(d)" [attr.data-testid]="TID.revoke">{{ 'settings.devices.end' | transloco }}</button>
            }
          </li>
        } @empty {
          <li class="empty" [attr.data-testid]="TID.empty"><tui-icon icon="@tui.monitor-off" />{{ emptyKey() | transloco }}</li>
        }
      </ul>
    }
  `,
  styles: `
    :host { display: block; }
    .list { list-style: none; margin: 0; padding: 0; }
    .device { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-3); padding-block: var(--ecms-space-3);
      border-block-end: 1px solid var(--ecms-border); }
    .device:last-child { border-block-end: 0; }
    .dev-ico { display: grid; place-items: center; flex: none; inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); color: var(--ecms-text-2); tui-icon { font-size: 20px; } }
    .dev-main { flex: 1 1 14rem; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .dev-name { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-weight: 600; overflow-wrap: anywhere; }
    .current, .tag { padding-inline: 8px; border-radius: var(--ecms-radius-pill); font-size: 11px; font-weight: 600; line-height: 20px; }
    .current { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .tag { background: var(--ecms-info-bg); color: var(--ecms-info); }
    .dev-sub { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px; color: var(--ecms-text-2); font-size: 12px; }
    .sep { color: var(--ecms-text-3); }
    .num { font-variant-numeric: tabular-nums; }
    .end { flex: none; }
    /* Taiga's negative text on the neutral fill is under 4.5:1 at 13px: the app's red (the learning pages' recipe) */
    .danger[data-appearance='secondary-destructive'] { color: var(--ecms-bad); }
    .empty { display: flex; align-items: center; gap: var(--ecms-space-2); padding-block: var(--ecms-space-3); color: var(--ecms-text-2);
      tui-icon { font-size: 18px; } }
    .sk { display: block; block-size: 44px; margin-block: var(--ecms-space-3); border-radius: var(--ecms-radius-s); }
    @media (max-width: 599.98px) { .end { margin-inline-start: 52px; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DevicesList {
  protected readonly TID = APP_WEB_TID.devices;
  private i18n = inject(I18nService);

  readonly devices = input.required<readonly StaffDeviceDto[]>();
  readonly loading = input(false);
  /** the id whose «تسجيل الخروج» is running ('all' / 'others' while a bulk one runs) */
  readonly busy = input<string | null>(null);
  readonly canEnd = input(true);
  /** the empty state's key (`settings` scope) */
  readonly emptyKey = input('settings.devices.empty');
  readonly end = output<StaffDeviceDto>();

  protected icon(d: StaffDeviceDto): string {
    return deviceIcon(d);
  }

  protected name(d: StaffDeviceDto): string {
    return deviceName(d, this.i18n.lang(), this.i18n.t('settings.devices.browser'));
  }

  protected platform(d: StaffDeviceDto): string | null {
    return platformName(d.platform);
  }
}
