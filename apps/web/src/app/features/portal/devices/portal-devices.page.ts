import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import { TID, type PortalSessionDto } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { PortalSession } from '../portal-session';
import { PortalMessagePipe } from '../ui/portal-message.pipe';
import { PortalProblem } from '../ui/portal-problem';
import { PortalDevicesStore, deviceIcon } from './portal-devices.store';

/**
 * OWNER: W6 (Phase 4). /portal/devices «الأجهزة»: the devices signed in with this number (one per refresh family; at
 * most PORTAL_LIMITS.maxSessionsPerIdentity, the oldest is signed out by a new sign-in), newest first, «هذا الجهاز» on
 * this one. «تسجيل الخروج» ends one other device; «تسجيل الخروج من الأجهزة الأخرى» (a confirmation first) ends every
 * other one; «تسجيل الخروج» at the bottom signs this device out.
 */
@Component({
  selector: 'ecms-portal-devices',
  imports: [RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiIcon, TuiSkeleton, PortalMessagePipe, PortalProblem, ...I18N_PIPES],
  template: `
    <section class="devices enter" *transloco="let t" [attr.data-testid]="TID.portal.devices">
      <a class="back" routerLink="/portal"><tui-icon icon="@tui.chevron-right" class="back-ico" aria-hidden="true" />{{ t('portal.home.title') }}</a>
      <header class="page-head">
        <h1>{{ t('portal.devices.title') }}</h1>
        @if (session.me(); as me) {
          <p>{{ t('portal.devices.lead') }} <bdi dir="ltr" class="num">{{ me.phoneMasked }}</bdi></p>
        }
      </header>

      @if (store.done(); as msg) { <p class="note ok" role="status"><tui-icon icon="@tui.circle-check" />{{ t(msg) }}</p> }
      @if (store.error(); as err) { <p class="note bad" role="alert"><tui-icon icon="@tui.circle-alert" />{{ err | portalMessage }}</p> }

      @switch (store.state()) {
        @case ('loading') {
          <div class="box list" aria-busy="true">@for (i of [0, 1]; track i) { <span class="sk sk-row" [tuiSkeleton]="true"></span> }</div>
        }
        @case ('failed') { <div class="box"><ecms-portal-problem [problem]="store.problem()" (retry)="store.load()" /></div> }
        @default {
          <ul class="box list" role="list" [attr.data-testid]="TID.portal.deviceList">
            @for (d of store.sessions(); track d.id) {
              <li class="device" [attr.data-testid]="TID.portal.device(d.id)" [attr.data-current]="d.current || null">
                <span class="dev-ico" aria-hidden="true"><tui-icon [icon]="iconOf(d)" /></span>
                <div class="dev-main">
                  <span class="dev-name">{{ (d.deviceLabel | deviceLabel) || t('portal.devices.unknown') }}
                    @if (d.current) { <span class="current">{{ t('portal.devices.current') }}</span> }
                  </span>
                  <span class="dev-sub">{{ t('portal.devices.since') }} <bdi>{{ d.createdAt | appDate: 'datetime' }}</bdi></span>
                  @if (d.lastUsedAt) { <span class="dev-sub">{{ t('portal.devices.lastUsed') }} <bdi>{{ d.lastUsedAt | appDate: 'datetime' }}</bdi></span> }
                </div>
                @if (!d.current) {
                  <button tuiButton type="button" appearance="secondary-destructive" size="s" [loading]="store.busy() === d.id" [disabled]="store.busy() !== null"
                          (click)="store.endOne(d.id)" [attr.data-testid]="TID.portal.deviceEnd(d.id)">{{ t('portal.logout') }}</button>
                }
              </li>
            }
          </ul>

          <div class="btns">
            @if (store.others().length) {
              @if (confirming()) {
                <div class="confirm" role="group" aria-labelledby="portal-end-others-q">
                  <p id="portal-end-others-q">{{ t('portal.devices.confirm') }}</p>
                  <div class="confirm-actions">
                    <button tuiButton type="button" appearance="primary-destructive" size="m" [loading]="store.busy() === 'others'" (click)="endOthers()"
                            [attr.data-testid]="TID.portal.endOthers">{{ t('portal.devices.confirmAction') }}</button>
                    <button tuiButton type="button" appearance="flat" size="m" [disabled]="store.busy() !== null" (click)="confirming.set(false)">{{ t('portal.cancel') }}</button>
                  </div>
                </div>
              } @else {
                <button tuiButton type="button" appearance="secondary" size="m" iconStart="@tui.log-out" [disabled]="store.busy() !== null" (click)="confirming.set(true)"
                        [attr.data-testid]="TID.portal.endOthers">{{ t('portal.devices.endOthers') }}</button>
              }
            }
            <button tuiButton type="button" appearance="flat" size="m" iconStart="@tui.log-out" [disabled]="store.busy() !== null" (click)="store.logout()"
                    [attr.data-testid]="TID.portal.logoutHere">
              {{ t('portal.devices.logoutHere') }}</button>
          </div>
        }
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .devices { display: flex; flex-direction: column; gap: 14px; max-inline-size: 720px; margin-inline: auto; }
    .back { position: relative; display: inline-flex; align-items: center; gap: 4px; align-self: flex-start; color: var(--ecms-link); font-size: 14px; font-weight: 500;
      text-decoration: none; }
    .back::after { content: ''; position: absolute; inset: 50% auto auto 50%; inline-size: 100%; block-size: 44px; transform: translate(-50%, -50%); }
    .back-ico { font-size: 18px; transform: scaleX(calc(-1 * var(--tui-inline, 1))); }
    h1 { margin: 0; font: var(--ecms-font-title); }
    .page-head p { margin: 4px 0 0; color: var(--ecms-text-2); }
    .num { font-variant-numeric: tabular-nums; }
    .box { background: var(--ecms-surface); border-radius: var(--portal-card-radius, var(--ecms-radius-l)); box-shadow: var(--portal-card-shadow, var(--ecms-elevation-1)); }
    .list { list-style: none; margin: 0; padding: 4px 16px; }
    .device { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 12px; padding: 14px 0; border-block-end: 1px solid var(--ecms-border); }
    .device:last-child { border-block-end: 0; }
    .dev-ico { display: grid; place-items: center; flex: none; inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2);
      color: var(--ecms-text-2); tui-icon { font-size: 20px; } }
    .dev-main { flex: 1 1 12rem; min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .dev-name { font-weight: 600; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .current { padding: 0 8px; border-radius: 999px; font-size: 11px; font-weight: 600; line-height: 20px; background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .dev-sub { color: var(--ecms-text-2); font-size: 12px; }
    .btns { display: flex; flex-direction: column; align-items: stretch; gap: 8px; }
    @media (min-width: 600px) { .btns { flex-direction: row; flex-wrap: wrap; align-items: center; } }
    .confirm { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; border-radius: var(--ecms-radius-m); background: var(--ecms-bad-bg); }
    .confirm p { margin: 0; color: var(--ecms-text); font-weight: 500; }
    .confirm-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .note { display: flex; align-items: center; gap: 8px; margin: 0; padding: 10px 12px; border-radius: var(--ecms-radius-m); font-size: 13px;
      tui-icon { flex: none; font-size: 18px; } }
    .note.ok { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .note.bad { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .sk { display: block; border-radius: var(--ecms-radius-s); }
    .sk-row { block-size: 44px; margin-block: 14px; }
  `,
  providers: [PortalDevicesStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalDevicesPage {
  protected readonly TID = TID;
  protected readonly session = inject(PortalSession);
  protected readonly store = inject(PortalDevicesStore);
  protected readonly confirming = signal(false);

  constructor() {
    void this.store.load();
  }

  protected iconOf(d: PortalSessionDto): string {
    return deviceIcon(d.deviceLabel);
  }

  protected async endOthers(): Promise<void> {
    if (await this.store.endOthers()) this.confirming.set(false);
  }
}
