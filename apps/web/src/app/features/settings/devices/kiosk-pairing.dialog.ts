import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { APP_WEB_TID, formatPairingCode, type KioskPairingCreateResponse, type StaffDeviceDto } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { Toast } from '../../../core/feedback/toast.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { appQr } from '../../app-landing/app-qr';
import { SETTINGS_SCOPE } from '../center/center-section.base';
import { DevicesApi } from './devices-api';
import { deviceName, mmss, pairedDevice, secondsLeft } from './devices.model';

export interface KioskPairingData {
  userId: number;
  userName: string;
  /** the user's device ids before this code: a new kiosk device among them is the paired tablet */
  before: readonly string[];
}

/** While the code is open: how often the user's devices are asked again (the tablet's sign-in shows up there). */
const POLL_MS = 3000;

type State = 'creating' | 'open' | 'paired' | 'expired' | 'failed';

/**
 * OWNER: P8-W (Phase 8, plan §2.5). «ربط جهاز حضور ذاتي»: a new pairing code for a self check-in device account (POST
 * DEVICE_PATHS.kioskPairing — the API refuses any other account: 409 pairing_not_kiosk), shown ONCE as a QR (its `url`,
 * `https://<primary host>/app/pair#c=<code>`) and as text (XXXX-XXXX-XXXX-XXXX), with the minutes left. The tablet scans
 * it in the «ECMS Pro» app; meanwhile the user's devices are asked every few seconds, and the new tablet closes the
 * dialog with «تم ربط الجهاز» (closes with true). «إلغاء» — or closing the dialog any other way before the tablet paired
 * — ends the code at once (DELETE). The code is never kept after the dialog.
 */
@Component({
  selector: 'ecms-kiosk-pairing-dialog',
  imports: [TranslocoPipe, TuiButton, TuiIcon, TuiSkeleton],
  providers: [SETTINGS_SCOPE],
  template: `
    <div class="pairing" [attr.data-testid]="TID.dialog" [attr.data-state]="state()">
      <p class="who"><tui-icon icon="@tui.tablet" /><bdi>{{ ctx.data.userName }}</bdi></p>
      @switch (state()) {
        @case ('creating') {
          <div class="qr-box" aria-busy="true"><span class="qr-sk" [tuiSkeleton]="true"></span></div>
        }
        @case ('open') {
          <ol class="steps">
            <li>{{ 'settings.devices.pairing.step1' | transloco }}</li>
            <li>{{ 'settings.devices.pairing.step2' | transloco }}</li>
            <li>{{ 'settings.devices.pairing.step3' | transloco }}</li>
          </ol>
          <div class="qr-box">
            <img [src]="qr()?.src" width="232" height="232" [alt]="'settings.devices.pairing.qrAlt' | transloco" [attr.data-testid]="TID.qr" />
          </div>
          <p class="code-label">{{ 'settings.devices.pairing.orCode' | transloco }}</p>
          <p class="code"><bdi dir="ltr" [attr.data-testid]="TID.code">{{ code() }}</bdi></p>
          <p class="expires" [attr.data-testid]="TID.expires" role="timer" aria-live="off">
            <tui-icon icon="@tui.timer" />{{ 'settings.devices.pairing.expires' | transloco }} <bdi dir="ltr" class="num">{{ left() }}</bdi>
          </p>
          <p class="waiting" role="status"><span class="pulse" aria-hidden="true"></span>{{ 'settings.devices.pairing.waiting' | transloco }}</p>
          <p class="once">{{ 'settings.devices.pairing.once' | transloco }}</p>
        }
        @case ('paired') {
          <div class="result ok" role="status" [attr.data-testid]="TID.done">
            <tui-icon icon="@tui.circle-check" />
            <div><strong>{{ 'settings.devices.pairing.paired' | transloco }}</strong>
              @if (pairedName(); as n) { <span><bdi>{{ n }}</bdi></span> }
            </div>
          </div>
        }
        @case ('expired') {
          <div class="result warn" role="status"><tui-icon icon="@tui.clock" /><span>{{ 'settings.devices.pairing.expired' | transloco }}</span></div>
        }
        @case ('failed') {
          <div class="result bad" role="alert"><tui-icon icon="@tui.circle-alert" /><span>{{ error() }}</span></div>
        }
      }
      <div class="dialog-actions">
        @if (state() === 'paired') {
          <button tuiButton type="button" appearance="accent" (click)="ctx.close(true)">{{ 'common.close' | transloco }}</button>
        } @else {
          <button tuiButton type="button" appearance="secondary" [disabled]="cancelling()" (click)="cancel()" [attr.data-testid]="TID.cancel">
            {{ 'common.cancel' | transloco }}
          </button>
          @if (state() === 'expired' || state() === 'failed') {
            <button tuiButton type="button" appearance="accent" iconStart="@tui.refresh-cw" (click)="create()">{{ 'settings.devices.pairing.again' | transloco }}</button>
          }
        }
      </div>
    </div>
  `,
  styles: `
    .pairing { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .who { display: flex; align-items: center; gap: 8px; margin: 0; color: var(--ecms-text-2); tui-icon { font-size: 18px; } }
    .steps { margin: 0; padding-inline-start: 1.4em; display: flex; flex-direction: column; gap: 4px; color: var(--ecms-text); line-height: 1.6; }
    .qr-box { display: grid; place-items: center; padding: var(--ecms-space-3); border-radius: var(--ecms-radius-l); background: #fff;
      box-shadow: inset 0 0 0 1px var(--ecms-border); align-self: center; }
    .qr-box img { display: block; inline-size: 232px; block-size: 232px; max-inline-size: 100%; image-rendering: pixelated; }
    .qr-sk { display: block; inline-size: 232px; block-size: 232px; border-radius: var(--ecms-radius-m); }
    .code-label { margin: 0; text-align: center; color: var(--ecms-text-2); font-size: 13px; }
    .code { margin: 0; text-align: center; font: 600 22px / 1.3 ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace; letter-spacing: 0.06em;
      overflow-wrap: anywhere; user-select: all; }
    .expires { display: flex; justify-content: center; align-items: center; gap: 6px; margin: 0; color: var(--ecms-text-2); font-size: 13px;
      tui-icon { font-size: 16px; } }
    .num { font-variant-numeric: tabular-nums; }
    .waiting { display: flex; align-items: center; justify-content: center; gap: 8px; margin: 0; color: var(--ecms-text-2); font-size: 13px; }
    .pulse { inline-size: 8px; block-size: 8px; border-radius: 50%; background: var(--ecms-ok); animation: pulse 1.6s var(--ecms-ease) infinite; }
    @keyframes pulse { 50% { opacity: 0.25; } }
    @media (prefers-reduced-motion: reduce) { .pulse { animation: none; } }
    .once { margin: 0; text-align: center; color: var(--ecms-text-3); font-size: 12px; }
    .result { display: flex; align-items: flex-start; gap: var(--ecms-space-2); padding: var(--ecms-space-3); border-radius: var(--ecms-radius-m);
      tui-icon { flex: none; font-size: 20px; } div { display: flex; flex-direction: column; gap: 2px; } }
    .result.ok { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .result.warn { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
    .result.bad { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    .dialog-actions { flex-wrap: wrap; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KioskPairingDialog {
  protected readonly TID = APP_WEB_TID.kioskPairing;
  protected readonly ctx = dialogContext<KioskPairingData, boolean>();
  private api = inject(DevicesApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);

  protected readonly state = signal<State>('creating');
  private readonly pairing = signal<KioskPairingCreateResponse | null>(null);
  protected readonly paired = signal<StaffDeviceDto | null>(null);
  protected readonly error = signal('');
  protected readonly cancelling = signal(false);
  private readonly now = signal(Date.now());

  protected readonly qr = computed(() => {
    const p = this.pairing();
    return p ? appQr(p.url) : null;
  });
  protected readonly code = computed(() => formatPairingCode(this.pairing()?.code ?? ''));
  protected readonly left = computed(() => mmss(secondsLeft(this.pairing()?.expiresAt ?? '', this.now())));
  protected readonly pairedName = computed(() => {
    const d = this.paired();
    return d ? deviceName(d, this.i18n.lang(), this.i18n.t('settings.devices.browser')) : '';
  });

  private tick: ReturnType<typeof setInterval> | null = null;
  private poll: ReturnType<typeof setTimeout> | null = null;
  private polling = false;

  constructor() {
    void this.create();
    inject(DestroyRef).onDestroy(() => {
      this.stop();
      // closed (Esc, ×, «إلغاء») before the tablet paired: the code ends at once
      if (this.state() === 'open') void this.api.cancelPairing(this.ctx.data.userId).catch(() => undefined);
      this.pairing.set(null);
    });
  }

  async create(): Promise<void> {
    this.stop();
    this.state.set('creating');
    this.pairing.set(null);
    try {
      const p = await this.api.createPairing(this.ctx.data.userId);
      this.pairing.set(p);
      this.now.set(Date.now());
      this.state.set('open');
      this.tick = setInterval(() => {
        this.now.set(Date.now());
        if (this.state() === 'open' && secondsLeft(p.expiresAt, this.now()) === 0) this.expire();
      }, 1000);
      this.schedulePoll();
    } catch (e) {
      this.error.set(this.toast.message(e));
      this.state.set('failed');
    }
  }

  protected async cancel(): Promise<void> {
    if (this.state() !== 'open') {
      this.ctx.close(false);
      return;
    }
    this.cancelling.set(true);
    this.stop();
    this.state.set('expired'); // nothing more to cancel on destroy
    await this.api.cancelPairing(this.ctx.data.userId).catch(() => undefined);
    this.ctx.close(false);
  }

  private expire(): void {
    this.stop();
    this.state.set('expired');
    this.pairing.set(null);
  }

  private schedulePoll(): void {
    this.poll = setTimeout(() => void this.check(), POLL_MS);
  }

  private async check(): Promise<void> {
    if (this.state() !== 'open' || this.polling) return;
    this.polling = true;
    try {
      const list = await this.api.user(this.ctx.data.userId);
      const d = pairedDevice(list, new Set(this.ctx.data.before));
      if (d && this.state() === 'open') {
        this.stop();
        this.paired.set(d);
        this.pairing.set(null);
        this.state.set('paired');
        return;
      }
    } catch {
      /* the next look tries again */
    } finally {
      this.polling = false;
    }
    if (this.state() === 'open') this.schedulePoll();
  }

  private stop(): void {
    if (this.tick) clearInterval(this.tick);
    if (this.poll) clearTimeout(this.poll);
    this.tick = null;
    this.poll = null;
  }
}
