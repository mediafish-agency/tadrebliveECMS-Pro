import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { TuiIcon } from '@taiga-ui/core';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { KIOSK_REASONS, TID } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageTitle } from '../../core/layout/page-title.service';
import { Beeper } from '@ecms/client/pos/beep';
import { KioskState } from '@ecms/client/pos/kiosk.state';
import { PosApi } from '@ecms/client/pos/pos-api';
import { ScanRouter } from '@ecms/client/pos/scan-router';
import { ScreenWakeLock, browserWakeLock } from '@ecms/client/pos/wake-lock';
import { AutoFullscreen } from './auto-fullscreen';

/** The kiosk reasons with their own line under «راجع الاستقبال» (an excused student included); any other: a generic line. */
const KNOWN_REASONS: ReadonlySet<string> = new Set(KIOSK_REASONS);

/** Hold the logo this long to leave the device (then a confirmation, then sign-out). */
export const KIOSK_EXIT_HOLD_MS = 3000;

/**
 * /kiosk — «جهاز الحضور الذاتي»: students scan their own card at the door. The center's logo and name, a giant
 * «امسح بطاقتك», then for 4 s the whitelisted greeting («أهلًا يوسف — تم تسجيل حضورك: رياضيات (أ) ٤:٠٠ م», «متأخر»,
 * «تم تسجيل حضورك مسبقًا») or «راجع الاستقبال». Never money, never marks, no links. A hidden input keeps the focus (the
 * scanner's keys are routed by ScanRouter, never typed into it); scans queue; a beep per result; a network notice. The
 * only way out: hold the logo for 3 s → confirm → sign out. Logic: KioskState (unit-tested).
 */
@Component({
  selector: 'ecms-kiosk',
  imports: [TuiIcon, TranslocoDirective, ...I18N_PIPES],
  providers: [provideTranslocoScope('pos')],
  template: `
    <div class="kiosk" *transloco="let t; read: 'pos.kiosk'" [attr.data-testid]="TID.kiosk.page" (pointerup)="refocus()">
      <header class="head">
        <div class="logo" role="img" [attr.aria-label]="centerName()" [attr.data-testid]="TID.kiosk.logo" [class.holding]="holding()"
             (pointerdown)="holdStart($event)" (pointerup)="holdEnd()" (pointerleave)="holdEnd()" (pointercancel)="holdEnd()"
             (contextmenu)="$event.preventDefault()">
          @if (logo(); as src) { <img [src]="src" alt="" draggable="false" /> } @else { <img src="brand/mark.svg" alt="" draggable="false" /> }
        </div>
        <h1 class="center" dir="auto">{{ centerName() }}</h1>
        <time class="clock num">{{ now() | appDate: 'time' }}</time>
      </header>

      <main class="stage">
        @if (state.view(); as v) {
          <section class="result" [attr.data-kind]="v.kind" role="status" aria-live="assertive" [attr.data-testid]="TID.kiosk.result">
            @switch (v.kind) {
              @case ('ok') {
                <div class="ico ok"><tui-icon [icon]="v.status === 'late' ? '@tui.clock-alert' : '@tui.circle-check-big'" /></div>
                <h2 class="greeting" [attr.data-testid]="TID.kiosk.greeting">{{ t('hello', { name: v.firstName }) }}</h2>
                <p class="session" [attr.data-testid]="TID.kiosk.session">
                  {{ t('checkedIn', { group: v.groupName, time: (v.startTime | appDate: 'time') }) }}
                </p>
                @if (v.status === 'late') { <p class="late">{{ t('late') }}</p> }
              }
              @case ('already') {
                <div class="ico info"><tui-icon icon="@tui.user-check" /></div>
                <h2 class="greeting" [attr.data-testid]="TID.kiosk.greeting">{{ t('hello', { name: v.firstName }) }}</h2>
                <p class="session" [attr.data-testid]="TID.kiosk.session">{{ t('already') }}</p>
              }
              @case ('error') {
                <div class="ico bad"><tui-icon icon="@tui.wifi-off" /></div>
                <h2 class="greeting">{{ t('seeDesk') }}</h2>
                <p class="session" [attr.data-testid]="TID.kiosk.reason">{{ t('error') }}</p>
              }
              @default {
                <div class="ico bad"><tui-icon icon="@tui.hand" /></div>
                <h2 class="greeting">{{ t('seeDesk') }}</h2>
                <p class="session" [attr.data-testid]="TID.kiosk.reason">{{ t('reason.' + reasonKey(v.kind)) }}</p>
              }
            }
          </section>
        } @else {
          <section class="prompt" [attr.data-testid]="TID.kiosk.prompt">
            <div class="scan-art" [class.busy]="state.busy()" aria-hidden="true"><tui-icon icon="@tui.scan-line" /></div>
            <h2>{{ t('prompt') }}</h2>
            <p>{{ t('hint') }}</p>
          </section>
        }
      </main>

      @if (state.offline()) {
        <div class="offline" role="alert" [attr.data-testid]="TID.kiosk.offline"><tui-icon icon="@tui.wifi-off" />{{ t('offline') }}</div>
      }

      <input #input class="sink" type="text" inputmode="none" autocomplete="off" tabindex="-1" aria-hidden="true"
             [attr.data-testid]="TID.kiosk.input" (blur)="refocusSoon()" />
    </div>
  `,
  styles: `
    :host { display: block; min-block-size: 100dvh; background: var(--ecms-canvas); color: var(--ecms-text); user-select: none; -webkit-user-select: none; }
    .kiosk { display: grid; grid-template-rows: auto 1fr auto; min-block-size: 100dvh; }
    .num { font-variant-numeric: tabular-nums; }
    .head { display: flex; align-items: center; gap: var(--ecms-space-4); padding: var(--ecms-space-5) var(--ecms-space-6); }
    .logo {
      flex: none; display: grid; place-items: center; inline-size: 88px; block-size: 88px; border-radius: var(--ecms-radius-l);
      background: var(--ecms-surface); box-shadow: var(--ecms-elevation-1); touch-action: none; -webkit-touch-callout: none;
      img { max-inline-size: 72px; max-block-size: 72px; object-fit: contain; pointer-events: none; }
      transition: transform 3s linear;
      &.holding { transform: scale(0.92); }
    }
    .center { flex: 1 1 auto; margin: 0; font: var(--ecms-font-display); font-size: 32px; min-inline-size: 0; overflow-wrap: anywhere; }
    .clock { font: var(--ecms-font-display); font-size: 32px; color: var(--ecms-text-2); }
    .stage { display: grid; place-items: center; padding: var(--ecms-space-6); }
    .prompt, .result { display: flex; flex-direction: column; align-items: center; gap: var(--ecms-space-4); text-align: center; }
    .prompt h2 { margin: 0; font: 700 clamp(48px, 8vw, 104px) / 1.2 var(--ecms-font); }
    .prompt p { margin: 0; font-size: clamp(18px, 2.2vw, 28px); color: var(--ecms-text-2); }
    .scan-art {
      display: grid; place-items: center; inline-size: clamp(140px, 18vw, 220px); aspect-ratio: 1; border-radius: 48px;
      background: var(--ecms-surface); box-shadow: var(--ecms-elevation-2);
      tui-icon { font-size: clamp(72px, 9vw, 120px); }
      animation: breathe 2.4s var(--ecms-ease) infinite alternate;
      &.busy { animation-duration: 0.5s; }
    }
    @keyframes breathe { to { transform: scale(1.05); box-shadow: var(--ecms-elevation-3); } }
    .result { animation: pop 220ms var(--ecms-ease); }
    @keyframes pop { from { opacity: 0; transform: scale(0.96); } }
    .ico {
      display: grid; place-items: center; inline-size: clamp(120px, 14vw, 180px); aspect-ratio: 1; border-radius: 50%;
      tui-icon { font-size: clamp(64px, 8vw, 100px); }
      &.ok { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
      &.info { background: var(--ecms-info-bg); color: var(--ecms-info); }
      &.bad { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    }
    .greeting { margin: 0; font: 700 clamp(44px, 7vw, 96px) / 1.2 var(--ecms-font); }
    .session { margin: 0; font: 500 clamp(22px, 3vw, 40px) / 1.4 var(--ecms-font); color: var(--ecms-text-2); }
    .late {
      margin: 0; padding: 6px 28px; border-radius: var(--ecms-radius-pill); background: var(--ecms-warn-bg); color: var(--ecms-warn);
      font: 700 clamp(24px, 3vw, 40px) / 1.3 var(--ecms-font);
    }
    .result:not([data-kind='ok']):not([data-kind='already']) .greeting { color: var(--ecms-bad); }
    .offline {
      display: flex; align-items: center; justify-content: center; gap: var(--ecms-space-2); padding: var(--ecms-space-3);
      background: var(--ecms-bad-bg); color: var(--ecms-bad); font: var(--ecms-font-heading); font-size: 20px;
    }
    .sink { position: fixed; inset-block-start: 0; inset-inline-start: 0; inline-size: 1px; block-size: 1px; opacity: 0; border: 0; padding: 0; pointer-events: none; }
    @media (max-width: 599.98px) { .head { padding: var(--ecms-space-3); } .center, .clock { font-size: 20px; } .logo { inline-size: 64px; block-size: 64px; } }
    @media (prefers-reduced-motion: reduce) { .scan-art, .result { animation: none; } .logo { transition: none; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KioskPage {
  private readonly auth = inject(AuthService);
  private readonly ctx = inject(AppContext);
  private readonly i18n = inject(I18nService);
  private readonly confirm = inject(ConfirmService);
  private readonly doc = inject(DOCUMENT);
  private readonly api = inject(PosApi);
  protected readonly TID = TID;

  private readonly beeper = new Beeper();
  protected readonly state = new KioskState({ checkIn: (code) => this.api.kioskCheckIn(code), beep: (k) => this.beeper.play(k) });
  readonly centerName = computed(() => this.i18n.l(this.ctx.displayName()));
  readonly logo = computed(() => this.ctx.logoUrl());
  readonly now = signal(new Date());
  readonly holding = signal(false);
  private readonly input = viewChild<ElementRef<HTMLInputElement>>('input');
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  private exiting = false;
  private readonly wakeLock = new ScreenWakeLock(browserWakeLock(inject(DOCUMENT).defaultView));
  /** always full screen: leaving it (Esc) is undone by the next touch or scan; signing out leaves it */
  private readonly autoFullscreen = new AutoFullscreen(inject(DOCUMENT), { sticky: true });

  constructor() {
    inject(PageTitle).setKey('pos.kiosk.title');
    const scans = new ScanRouter({
      onScan: (code) => this.state.scan(code),
      captureIn: (t) => t === this.input()?.nativeElement,
    });
    const detach = scans.attach(this.doc);
    const win = this.doc.defaultView;
    const online = () => this.state.setOnline(true);
    const offline = () => this.state.setOnline(false);
    win?.addEventListener('online', online);
    win?.addEventListener('offline', offline);
    if (win?.navigator && win.navigator.onLine === false) this.state.setOnline(false);
    const clock = setInterval(() => this.now.set(new Date()), 15_000);
    const onVisible = () => {
      if (this.doc.visibilityState === 'visible') void this.wakeLock.request();
    };
    this.doc.addEventListener('visibilitychange', onVisible);
    void this.wakeLock.request();
    this.autoFullscreen.start();
    // the hidden input exists once the texts are loaded (*transloco): focus it as soon as it is there
    effect(() => {
      if (this.input()) untracked(() => this.refocus());
    });

    inject(DestroyRef).onDestroy(() => {
      detach();
      win?.removeEventListener('online', online);
      win?.removeEventListener('offline', offline);
      this.doc.removeEventListener('visibilitychange', onVisible);
      clearInterval(clock);
      this.holdEnd();
      this.state.dispose();
      this.beeper.close();
      this.wakeLock.release();
      this.autoFullscreen.stop();
    });
  }

  /** A reason the device knows has its own line; any other (a newer server) says only «لا يمكن تسجيل حضورك من هنا». */
  protected reasonKey(kind: string): string {
    return KNOWN_REASONS.has(kind) ? kind : 'other';
  }

  /** The hidden input keeps the focus (outside a dialog), so no key ever lands on anything else. */
  protected refocus() {
    if (this.exiting) return;
    if (this.doc.activeElement?.closest('tui-dialog')) return;
    this.input()?.nativeElement.focus({ preventScroll: true });
  }

  protected refocusSoon() {
    setTimeout(() => this.refocus(), 0);
  }

  protected holdStart(e: PointerEvent) {
    if (e.button !== 0 || this.exiting) return;
    this.holdEnd();
    this.holding.set(true);
    this.holdTimer = setTimeout(() => {
      this.holdTimer = null;
      this.holding.set(false);
      void this.askExit();
    }, KIOSK_EXIT_HOLD_MS);
  }

  protected holdEnd() {
    if (this.holdTimer) clearTimeout(this.holdTimer);
    this.holdTimer = null;
    this.holding.set(false);
  }

  private async askExit() {
    this.exiting = true;
    try {
      const ok = await this.confirm.ask({
        title: this.i18n.t('pos.kiosk.exitTitle'), message: this.i18n.t('pos.kiosk.exitBody'), confirmText: this.i18n.t('pos.kiosk.exitConfirm'),
        icon: 'log-out', confirmTestId: TID.kiosk.exitConfirm,
      });
      if (ok) await this.auth.logout();
    } finally {
      this.exiting = false;
      this.refocusSoon();
    }
  }

}
