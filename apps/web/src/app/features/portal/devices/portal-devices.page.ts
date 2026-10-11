import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import { TID, type PortalSessionDto } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { PortalApi } from '../portal-api';
import { loadProblem, portalMessage, type LoadProblem, type PortalMessage } from '../portal-errors';
import { PortalSession } from '../portal-session';
import { PortalMessagePipe } from '../ui/portal-message.pipe';
import { PortalProblem } from '../ui/portal-problem';

/** A device's icon from its label («Chrome على Android», «Safari على iPhone», «Edge على Windows»). */
export function deviceIcon(label: string | null): string {
  return label && /windows|mac|linux|chrome ?os/i.test(label) && !/android|iphone|ipad/i.test(label) ? '@tui.monitor' : '@tui.smartphone';
}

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

      @if (done(); as msg) { <p class="note ok" role="status"><tui-icon icon="@tui.circle-check" />{{ t(msg) }}</p> }
      @if (error(); as err) { <p class="note bad" role="alert"><tui-icon icon="@tui.circle-alert" />{{ err | portalMessage }}</p> }

      @switch (state()) {
        @case ('loading') {
          <div class="box list" aria-busy="true">@for (i of [0, 1]; track i) { <span class="sk sk-row" [tuiSkeleton]="true"></span> }</div>
        }
        @case ('failed') { <div class="box"><ecms-portal-problem [problem]="problem()" (retry)="load()" /></div> }
        @default {
          <ul class="box list" role="list">
            @for (d of sessions(); track d.id) {
              <li class="device" [attr.data-testid]="TID.portal.device(d.id)" [attr.data-current]="d.current || null">
                <span class="dev-ico" aria-hidden="true"><tui-icon [icon]="iconOf(d)" /></span>
                <div class="dev-main">
                  <span class="dev-name">{{ d.deviceLabel || t('portal.devices.unknown') }}
                    @if (d.current) { <span class="current">{{ t('portal.devices.current') }}</span> }
                  </span>
                  <span class="dev-sub">{{ t('portal.devices.since') }} <bdi>{{ d.createdAt | appDate: 'datetime' }}</bdi></span>
                  @if (d.lastUsedAt) { <span class="dev-sub">{{ t('portal.devices.lastUsed') }} <bdi>{{ d.lastUsedAt | appDate: 'datetime' }}</bdi></span> }
                </div>
                @if (!d.current) {
                  <button tuiButton type="button" appearance="secondary-destructive" size="s" [loading]="busy() === d.id" [disabled]="busy() !== null"
                          (click)="endOne(d)" [attr.data-testid]="TID.portal.deviceEnd(d.id)">{{ t('portal.logout') }}</button>
                }
              </li>
            }
          </ul>

          <div class="actions">
            @if (others().length) {
              @if (confirming()) {
                <div class="confirm" role="group" aria-labelledby="portal-end-others-q">
                  <p id="portal-end-others-q">{{ t('portal.devices.confirm') }}</p>
                  <div class="confirm-actions">
                    <button tuiButton type="button" appearance="primary-destructive" size="m" [loading]="busy() === 'others'" (click)="endOthers()"
                            [attr.data-testid]="TID.portal.endOthers">{{ t('portal.devices.confirmAction') }}</button>
                    <button tuiButton type="button" appearance="flat" size="m" [disabled]="busy() !== null" (click)="confirming.set(false)">{{ t('portal.cancel') }}</button>
                  </div>
                </div>
              } @else {
                <button tuiButton type="button" appearance="secondary" size="m" iconStart="@tui.log-out" [disabled]="busy() !== null" (click)="confirming.set(true)"
                        [attr.data-testid]="TID.portal.endOthers">{{ t('portal.devices.endOthers') }}</button>
              }
            }
            <button tuiButton type="button" appearance="flat" size="m" iconStart="@tui.log-out" [disabled]="busy() !== null" (click)="logout()">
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
    .actions { display: flex; flex-direction: column; align-items: stretch; gap: 8px; }
    @media (min-width: 600px) { .actions { flex-direction: row; flex-wrap: wrap; align-items: center; } }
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
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalDevicesPage {
  protected readonly TID = TID;
  protected readonly session = inject(PortalSession);
  private readonly api = inject(PortalApi);

  protected readonly state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected readonly problem = signal<LoadProblem>('error');
  protected readonly sessions = signal<PortalSessionDto[]>([]);
  protected readonly others = computed(() => this.sessions().filter((s) => !s.current));
  /** the action in flight: a device id, 'others', or none */
  protected readonly busy = signal<number | 'others' | null>(null);
  protected readonly confirming = signal(false);
  protected readonly error = signal<PortalMessage | null>(null);
  /** the confirmation of the last action (an i18n key) */
  protected readonly done = signal<string | null>(null);

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.state.set(this.sessions().length ? 'ready' : 'loading');
    try {
      this.sessions.set(await this.api.sessions());
      this.state.set('ready');
    } catch (e) {
      this.problem.set(loadProblem(e));
      this.state.set('failed');
    }
  }

  protected iconOf(d: PortalSessionDto): string {
    return deviceIcon(d.deviceLabel);
  }

  protected async endOne(d: PortalSessionDto): Promise<void> {
    if (this.busy() !== null) return;
    this.busy.set(d.id);
    this.error.set(null);
    this.done.set(null);
    try {
      await this.api.endSession(d.id);
      this.sessions.update((all) => all.filter((s) => s.id !== d.id));
      this.done.set('portal.devices.endedOne');
    } catch (e) {
      this.error.set(portalMessage(e));
    } finally {
      this.busy.set(null);
    }
  }

  protected async endOthers(): Promise<void> {
    if (this.busy() !== null) return;
    this.busy.set('others');
    this.error.set(null);
    this.done.set(null);
    try {
      await this.api.endOtherSessions();
      this.sessions.update((all) => all.filter((s) => s.current));
      this.confirming.set(false);
      this.done.set('portal.devices.endedOthers');
    } catch (e) {
      this.error.set(portalMessage(e));
    } finally {
      this.busy.set(null);
    }
  }

  protected async logout(): Promise<void> {
    await this.session.logout();
  }
}
