import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiStatus } from '@taiga-ui/kit';
import { firstValueFrom } from 'rxjs';
import type { SaasBillingReadiness } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { isMissingEndpoint } from '../admin-api';
import { ADMIN_TID } from '../admin-tid';
import { BillingApi } from './billing-api';
import { readinessRows } from './billing-view';

/**
 * «جاهزية الفوترة» — the billing readiness checklist (GET API.platform.billing.readiness, `integrations:test`; B1 computes
 * it, docs/BILLING.md §3): Odoo configured, the keys and the callback secret, a ping now, the billing addon, journal,
 * tax 14 % included, outstanding accounts, portal payment, the providers (production: every one enabled), the prices,
 * the products (informative), TOTP for every owner / accounting account (→ «التحقق بخطوتين»), the clock, a callback seen
 * (informative). In production every required item must pass before billing may be switched on (the settings PUT
 * refuses it: 422 readiness_failed). It pings Odoo, so it runs on «فحص الجاهزية» (and once when the section opens).
 */
@Component({
  selector: 'ecms-billing-readiness',
  imports: [RouterLink, TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiIcon, TuiStatus, ...I18N_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="readiness" [attr.data-testid]="TID.readiness" [attr.data-ready]="result()?.ready ?? null">
      <div class="row-actions">
        <button tuiButton type="button" appearance="secondary" iconStart="@tui.list-checks" (click)="check()" [loading]="checking()"
                [attr.data-testid]="TID.readiness + '-check'">{{ 'platform.billing.readiness.check' | transloco }}</button>
        @if (result(); as r) {
          <span tuiBadge tuiStatus size="m" [appearance]="r.ready ? 'positive' : 'negative'">
            {{ (r.ready ? 'platform.billing.readiness.ready' : 'platform.billing.readiness.notReady') | transloco }}
          </span>
          <span tuiBadge appearance="neutral" size="m">{{ 'platform.settings.odoo.env.' + r.environment | transloco }}</span>
          <span class="muted">{{ r.checkedAt | appDate: 'datetime' }}</span>
        }
      </div>
      @if (rows().length) {
        <ul class="checks">
          @for (c of rows(); track c.key) {
            <li class="check" [attr.data-ok]="c.status === 'ok' ? 'true' : c.status === 'fail' ? 'false' : 'na'" [attr.data-testid]="TID.readinessItem(c.key)">
              <tui-icon [icon]="c.status === 'ok' ? '@tui.circle-check' : c.status === 'fail' ? '@tui.circle-x' : '@tui.info'" />
              <span class="check-label">
                {{ 'platform.billing.readiness.items.' + c.key | transloco }}
                @if (!c.required) { <span class="opt">{{ 'platform.billing.readiness.informative' | transloco }}</span> }
              </span>
              <span class="check-value">
                @if (c.detail) { <bdi dir="ltr" class="mono code">{{ c.detail }}</bdi> }
                @if (c.detailAt) { <span class="code">{{ c.detailAt | appDate: 'datetime' }}</span> }
                @if (c.link) { <a class="fix" [routerLink]="c.link">{{ 'platform.billing.readiness.fix.' + c.key | transloco }}</a> }
              </span>
            </li>
          }
        </ul>
        @if (result() && !result()!.ready) {
          <p class="muted hint"><tui-icon icon="@tui.info" />{{ 'platform.billing.readiness.gateHint' | transloco }}</p>
        }
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .readiness { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .row-actions { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .muted { color: var(--ecms-text-3); }
    .checks { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .check { display: grid; grid-template-columns: 24px minmax(0, 1fr) auto; align-items: center; gap: var(--ecms-space-3); padding: 10px var(--ecms-space-3); }
    .check + .check { border-block-start: 1px solid var(--ecms-border); }
    .check tui-icon { font-size: 18px; }
    .check[data-ok='true'] tui-icon { color: var(--ecms-ok); }
    .check[data-ok='false'] tui-icon { color: var(--ecms-bad); }
    .check[data-ok='na'] tui-icon { color: var(--ecms-text-3); }
    .check-label { color: var(--ecms-text); }
    .opt { margin-inline-start: 6px; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .check-value { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; color: var(--ecms-text-2); font-size: 13px; text-align: end; overflow-wrap: anywhere; }
    .code { color: var(--ecms-text-3); font-size: 12px; }
    .mono { font-family: ui-monospace, monospace; }
    .fix { color: var(--ecms-link); text-decoration: none; font-weight: 500; } .fix:hover { text-decoration: underline; }
    .hint { display: flex; align-items: flex-start; gap: 6px; margin: 0; font: var(--ecms-font-caption); tui-icon { font-size: 14px; margin-block-start: 2px; } }
    @media (max-width: 599.98px) {
      .check { grid-template-columns: 24px minmax(0, 1fr); }
      .check-value { grid-column: 2; align-items: flex-start; text-align: start; }
    }
  `,
})
export class BillingReadinessCard {
  protected readonly TID = ADMIN_TID;
  private api = inject(BillingApi);
  private toast = inject(Toast);
  readonly result = signal<SaasBillingReadiness | null>(null);
  readonly checking = signal(false);
  /** each answer (the billing settings section uses it to explain the gate) */
  readonly checked = output<SaasBillingReadiness>();
  protected readonly rows = computed(() => {
    const r = this.result();
    return r ? readinessRows(r) : [];
  });

  constructor() {
    void this.check();
  }

  async check(): Promise<void> {
    if (this.checking()) return;
    this.checking.set(true);
    try {
      const r = await firstValueFrom(this.api.readiness());
      this.result.set(r);
      this.checked.emit(r);
    } catch (e) {
      if (!isMissingEndpoint(e)) this.toast.error(e);
    } finally {
      this.checking.set(false);
    }
  }
}
