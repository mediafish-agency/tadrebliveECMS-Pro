import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslocoPipe } from '@jsverse/transloco';

const KNOWN = ['tenant_not_found', 'tenant_suspended', 'tenant_unavailable', 'network', 'boot_failed'] as const;
const ICONS: Record<(typeof KNOWN)[number], string> = {
  tenant_not_found: 'travel_explore',
  tenant_suspended: 'pause_circle',
  tenant_unavailable: 'construction',
  network: 'wifi_off',
  boot_failed: 'error',
};

/** Full-page friendly message when the host could not boot (unknown/suspended/provisioning center, network). */
@Component({
  selector: 'ecms-boot-error',
  imports: [MatButtonModule, MatIconModule, TranslocoPipe],
  template: `
    <section class="boot-error" role="alert" data-testid="boot-error" [attr.data-code]="key()">
      <span class="icon" [class.warn]="key() === 'tenant_suspended' || key() === 'tenant_unavailable'">
        <mat-icon>{{ icon() }}</mat-icon>
      </span>
      <h1>{{ 'auth.boot.' + key() + '.title' | transloco }}</h1>
      <p class="muted">{{ 'auth.boot.' + key() + '.message' | transloco }}</p>
      @if (retryable()) {
        <button mat-flat-button type="button" (click)="reload()"><mat-icon>refresh</mat-icon>{{ 'common.reload' | transloco }}</button>
      }
    </section>
  `,
  styles: `
    .boot-error { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 12px; max-inline-size: 440px; margin-inline: auto; }
    .icon {
      display: grid; place-items: center; inline-size: 88px; block-size: 88px; border-radius: 28px; margin-block-end: 8px;
      background: var(--ecms-bad-bg); color: var(--ecms-bad);
      mat-icon { font-size: 44px; inline-size: 44px; block-size: 44px; }
    }
    .icon.warn { background: var(--ecms-warn-bg); color: var(--ecms-warn); }
    h1 { font-size: 24px; }
    p { font-size: 15px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BootError {
  readonly code = input.required<string>();
  readonly key = computed(() => ((KNOWN as readonly string[]).includes(this.code()) ? this.code() : 'boot_failed') as (typeof KNOWN)[number]);
  readonly icon = computed(() => ICONS[this.key()]);
  readonly retryable = computed(() => this.key() !== 'tenant_not_found');

  reload() {
    location.reload();
  }
}
