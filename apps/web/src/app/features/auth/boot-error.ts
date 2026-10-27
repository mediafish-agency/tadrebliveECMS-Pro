import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon, TuiLoader } from '@taiga-ui/core';
import { AppContext } from '../../core/context/app-context';
import { isResettingCode, resettingRetryMs } from '../../core/context/center-resetting';

const KNOWN = ['tenant_not_found', 'tenant_suspended', 'tenant_unavailable', 'tenant_resetting', 'tenant_reset_failed', 'network', 'boot_failed'] as const;
type Code = (typeof KNOWN)[number];
const ICONS: Record<Code, string> = {
  tenant_not_found: 'search-x',
  tenant_suspended: 'circle-pause',
  tenant_unavailable: 'construction',
  tenant_resetting: 'rotate-ccw',
  tenant_reset_failed: 'circle-alert',
  network: 'wifi-off',
  boot_failed: 'circle-alert',
};
const TONE: Record<Code, 'info' | 'warn' | 'bad'> = {
  tenant_not_found: 'info',
  tenant_suspended: 'warn',
  tenant_unavailable: 'warn',
  tenant_resetting: 'info',
  tenant_reset_failed: 'warn',
  network: 'bad',
  boot_failed: 'bad',
};

/**
 * Full-page friendly message when the host could not boot (unknown/suspended/provisioning center, network). A center
 * whose data is being reset (center-wipe.ts: `tenant_resetting`, `tenant_reset_failed`) is asked for again by itself —
 * every few seconds, every minute after a failure — and the page under it shows again once the center answers.
 */
@Component({
  selector: 'ecms-boot-error',
  imports: [TranslocoPipe, TuiButton, TuiIcon, TuiLoader],
  template: `
    <section class="boot-error" role="alert" data-testid="boot-error" [attr.data-code]="key()">
      <img class="mark" src="brand/mark.svg" alt="ECMS Pro" width="40" height="40" />
      <div class="card">
        <span class="icon" [class]="tone()"><tui-icon [icon]="'@tui.' + icon()" /></span>
        <h1>{{ 'auth.boot.' + key() + '.title' | transloco }}</h1>
        <p>{{ 'auth.boot.' + key() + '.message' | transloco }}</p>
        @if (key() === 'tenant_resetting') {
          <span class="waiting" role="status"><tui-loader size="s" />{{ 'auth.boot.tenant_resetting.waiting' | transloco }}</span>
        } @else if (retryable()) {
          <button tuiButton type="button" appearance="accent" iconStart="@tui.refresh-cw" (click)="reload()">
            {{ 'common.reload' | transloco }}
          </button>
        }
      </div>
    </section>
  `,
  styles: `
    :host { display: block; inline-size: 100%; max-inline-size: 480px; }
    .boot-error { display: flex; flex-direction: column; align-items: center; gap: var(--ecms-space-5); }
    .mark { inline-size: 40px; block-size: 40px; }
    .card {
      display: flex; flex-direction: column; align-items: center; text-align: center; gap: var(--ecms-space-3);
      inline-size: 100%; padding: var(--ecms-space-6) var(--ecms-space-5);
      background: var(--ecms-surface); border-radius: var(--ecms-radius-xl);
      box-shadow: var(--ecms-elevation-2);
    }
    .icon {
      display: grid; place-items: center; inline-size: 72px; block-size: 72px; border-radius: 20px; margin-block-end: var(--ecms-space-2);
      tui-icon { font-size: 32px; }
    }
    .icon.info { background: var(--ecms-info-bg); color: var(--ecms-info); }
    .icon.warn { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
    .icon.bad { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    h1 { font-size: 22px; font-weight: 600; }
    p { font-size: 15px; color: var(--ecms-text-2); max-inline-size: 36ch; line-height: 1.7; }
    button { margin-block-start: var(--ecms-space-3); }
    .waiting { display: inline-flex; align-items: center; gap: var(--ecms-space-2); color: var(--ecms-text-2); font-size: 14px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BootError {
  readonly code = input.required<string>();
  readonly key = computed<Code>(() => ((KNOWN as readonly string[]).includes(this.code()) ? (this.code() as Code) : 'boot_failed'));
  readonly icon = computed(() => ICONS[this.key()]);
  readonly tone = computed(() => TONE[this.key()]);
  readonly retryable = computed(() => this.key() !== 'tenant_not_found');
  private ctx = inject(AppContext);

  constructor() {
    // a center being reset: ask for the boot again until it answers (AppContext.load clears the error then)
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    inject(DestroyRef).onDestroy(stop);
    effect(() => {
      const code = this.code();
      stop();
      if (!isResettingCode(code)) return;
      const again = () => {
        // the same answer: wait again; another one (done, or failed now) re-runs this effect through the new code
        timer = setTimeout(() => void this.ctx.load().then(() => (this.ctx.error() === code ? again() : undefined)), resettingRetryMs(code));
      };
      again();
    });
  }

  reload() {
    location.reload();
  }
}
