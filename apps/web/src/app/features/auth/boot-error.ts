import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';

const KNOWN = ['tenant_not_found', 'tenant_suspended', 'tenant_unavailable', 'network', 'boot_failed'] as const;
type Code = (typeof KNOWN)[number];
const ICONS: Record<Code, string> = {
  tenant_not_found: 'travel_explore',
  tenant_suspended: 'pause_circle',
  tenant_unavailable: 'construction',
  network: 'wifi_off',
  boot_failed: 'error',
};
const TONE: Record<Code, 'info' | 'warn' | 'bad'> = {
  tenant_not_found: 'info',
  tenant_suspended: 'warn',
  tenant_unavailable: 'warn',
  network: 'bad',
  boot_failed: 'bad',
};

/** Full-page friendly message when the host could not boot (unknown/suspended/provisioning center, network). */
@Component({
  selector: 'ecms-boot-error',
  imports: [TranslocoPipe, TuiButton, TuiIcon],
  template: `
    <section class="boot-error" role="alert" data-testid="boot-error" [attr.data-code]="key()">
      <img class="mark" src="brand/mark.svg" alt="ECMS Pro" width="48" height="48" />
      <div class="card">
        <span class="icon" [class]="tone()"><tui-icon [icon]="'@font.' + icon()" /></span>
        <h1>{{ 'auth.boot.' + key() + '.title' | transloco }}</h1>
        <p>{{ 'auth.boot.' + key() + '.message' | transloco }}</p>
        @if (retryable()) {
          <button tuiButton type="button" appearance="accent" iconStart="@font.refresh" (click)="reload()">
            {{ 'common.reload' | transloco }}
          </button>
        }
      </div>
    </section>
  `,
  styles: `
    :host { display: block; inline-size: 100%; max-inline-size: 480px; }
    .boot-error { display: flex; flex-direction: column; align-items: center; gap: var(--ecms-space-5); }
    .mark { inline-size: 48px; block-size: 48px; border-radius: 12px; }
    .card {
      display: flex; flex-direction: column; align-items: center; text-align: center; gap: var(--ecms-space-3);
      inline-size: 100%; padding: var(--ecms-space-6) var(--ecms-space-5);
      background: var(--ecms-surface); border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-l);
      box-shadow: var(--ecms-elevation-2);
    }
    .icon {
      display: grid; place-items: center; inline-size: 72px; block-size: 72px; border-radius: 20px; margin-block-end: var(--ecms-space-2);
      tui-icon { font-size: 36px; }
    }
    .icon.info { background: var(--ecms-info-bg); color: var(--ecms-info); }
    .icon.warn { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
    .icon.bad { background: var(--ecms-bad-bg); color: var(--ecms-bad); }
    h1 { font-size: 22px; font-weight: 600; }
    p { font-size: 15px; color: var(--ecms-text-2); max-inline-size: 36ch; line-height: 1.7; }
    button { margin-block-start: var(--ecms-space-3); }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BootError {
  readonly code = input.required<string>();
  readonly key = computed<Code>(() => ((KNOWN as readonly string[]).includes(this.code()) ? (this.code() as Code) : 'boot_failed'));
  readonly icon = computed(() => ICONS[this.key()]);
  readonly tone = computed(() => TONE[this.key()]);
  readonly retryable = computed(() => this.key() !== 'tenant_not_found');

  reload() {
    location.reload();
  }
}
