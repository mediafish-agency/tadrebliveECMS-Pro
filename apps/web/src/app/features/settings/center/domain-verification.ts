import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TuiIcon } from '@taiga-ui/core';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import type { TenantDomainInfo } from '@ecms/shared';
import { AppDatePipe } from '../../../core/i18n/pipes';
import { CopyButton } from '../../../core/ui/copy-button';

/**
 * DNS records that verify one pending custom domain, as sent by the API with the domain
 * (GET/POST /api/settings/domains, /api/platform/tenants/:id/domains). The TXT token binds the claim to this center.
 */
export interface DomainVerification {
  /** `_ecms-verify.<domain>` */
  txtName: string;
  /** `ecms-verify=<token>` */
  txtValue: string;
  /** the center's own primary subdomain */
  cnameTarget: string;
  /** platform IP, for root domains that cannot have a CNAME */
  aValue: string;
  /** the pending claim is dropped after this instant (ISO) */
  expiresAt: string;
}

export type DomainWithVerification = TenantDomainInfo & { verification?: DomainVerification | null };

/** Custom domains still waiting for DNS that come with verification instructions. */
export const pendingVerifications = (domains: readonly DomainWithVerification[]): DomainWithVerification[] =>
  domains.filter((d) => d.kind === 'custom' && !d.verifiedAt && !!d.verification);

/**
 * Step-by-step DNS instructions for one pending custom domain: the TXT ownership record, then the CNAME
 * (or A record for a root domain), then Verify. Every name and value has a copy button.
 * Used by the center settings page and by the platform console's center page.
 */
@Component({
  selector: 'ecms-domain-verification',
  imports: [TuiIcon, TranslocoPipe, AppDatePipe, CopyButton],
  providers: [provideTranslocoScope('settings')],
  template: `
    @if (records(); as v) {
      <section class="verify" [attr.data-testid]="'domain-verification-' + domain().domain">
        <header class="head">
          <span class="head-ico" aria-hidden="true"><tui-icon icon="@tui.server" /></span>
          <div class="head-text">
            <div class="title">{{ 'settings.center.domain.verify.title' | transloco }} <bdi dir="ltr" class="ltr">{{ domain().domain }}</bdi></div>
            <div class="muted small">{{ 'settings.center.domain.verify.validUntil' | transloco }} {{ v.expiresAt | appDate: 'datetime' }}</div>
          </div>
        </header>

        <ol class="steps">
          <li>
            <div class="step-title">{{ 'settings.center.domain.verify.step1' | transloco }}</div>
            <div class="record">
              <span class="type">TXT</span>
              <dl>
                <div class="cell">
                  <dt>{{ 'settings.center.domain.verify.name' | transloco }}</dt>
                  <dd><code class="ltr" dir="ltr">{{ v.txtName }}</code><ecms-copy-button [value]="v.txtName" [testId]="'domain-txt-name-' + domain().id" /></dd>
                </div>
                <div class="cell">
                  <dt>{{ 'settings.center.domain.verify.value' | transloco }}</dt>
                  <dd><code class="ltr" dir="ltr">{{ v.txtValue }}</code><ecms-copy-button [value]="v.txtValue" [testId]="'domain-txt-value-' + domain().id" /></dd>
                </div>
              </dl>
            </div>
          </li>

          <li>
            <div class="step-title">{{ 'settings.center.domain.verify.step2' | transloco }}</div>
            <div class="record">
              <span class="type">CNAME</span>
              <dl>
                <div class="cell">
                  <dt>{{ 'settings.center.domain.verify.name' | transloco }}</dt>
                  <dd><code class="ltr" dir="ltr">{{ domain().domain }}</code><ecms-copy-button [value]="domain().domain" /></dd>
                </div>
                <div class="cell">
                  <dt>{{ 'settings.center.domain.verify.target' | transloco }}</dt>
                  <dd><code class="ltr" dir="ltr">{{ v.cnameTarget }}</code><ecms-copy-button [value]="v.cnameTarget" [testId]="'domain-cname-' + domain().id" /></dd>
                </div>
              </dl>
            </div>
            @if (v.aValue) {
              <div class="alt">
                <span class="muted small">{{ 'settings.center.domain.verify.orA' | transloco }}</span>
                <div class="record compact">
                  <span class="type">A</span>
                  <dl>
                    <div class="cell">
                      <dt>{{ 'settings.center.domain.verify.value' | transloco }}</dt>
                      <dd><code class="ltr" dir="ltr">{{ v.aValue }}</code><ecms-copy-button [value]="v.aValue" [testId]="'domain-a-' + domain().id" /></dd>
                    </div>
                  </dl>
                </div>
              </div>
            }
          </li>

          <li><div class="step-title">{{ 'settings.center.domain.verify.step3' | transloco }}</div></li>
        </ol>

        <p class="muted small foot"><tui-icon icon="@tui.info" /><span>{{ 'settings.center.domain.verify.panelHint' | transloco }} {{ 'settings.center.domain.verify.expiryHint' | transloco }}</span></p>
      </section>
    }
  `,
  styles: `
    :host { display: block; container-type: inline-size; }
    .verify {
      margin-block-start: var(--ecms-space-3); padding: var(--ecms-space-4); border-radius: var(--ecms-radius-m);
      border: 1px solid var(--ecms-border); border-inline-start: 4px solid var(--ecms-warn); background: var(--ecms-surface);
    }
    .head { display: flex; gap: var(--ecms-space-3); align-items: flex-start; }
    .head-ico { display: grid; place-items: center; flex: none; inline-size: 32px; block-size: 32px; border-radius: var(--ecms-radius-s); background: var(--ecms-warn-bg); color: var(--ecms-warn); }
    .head-ico tui-icon { font-size: 18px; }
    .head-text { min-inline-size: 0; display: flex; flex-direction: column; gap: 2px; }
    .title { font-weight: 600; overflow-wrap: anywhere; }
    .steps { margin: var(--ecms-space-3) 0 0; padding-inline-start: 22px; display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .steps > li::marker { font-weight: 600; color: var(--ecms-text-2); }
    .step-title { font-weight: 600; margin-block-end: var(--ecms-space-2); }
    .record {
      display: flex; gap: var(--ecms-space-3); align-items: flex-start; padding: var(--ecms-space-2) var(--ecms-space-3);
      border-radius: var(--ecms-radius-s); background: var(--ecms-surface-2);
    }
    .type {
      flex: none; min-inline-size: 52px; text-align: center; padding: 2px 8px; margin-block-start: 6px; border-radius: var(--ecms-radius-pill);
      font: 600 12px/20px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; background: var(--ecms-ink-soft); color: var(--ecms-text);
    }
    dl { margin: 0; flex: 1; min-inline-size: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr)); gap: var(--ecms-space-1) var(--ecms-space-4); }
    .cell { min-inline-size: 0; }
    dt { font-size: 12px; color: var(--ecms-text-2); }
    dd { margin: 0; display: flex; align-items: center; gap: 2px; min-inline-size: 0; }
    code {
      flex: 1; min-inline-size: 0; word-break: break-all; padding: 4px 8px; border-radius: 6px; font-size: 13px;
      background: var(--ecms-surface); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    .alt { margin-block-start: var(--ecms-space-2); display: flex; flex-direction: column; gap: var(--ecms-space-1); }
    .foot { display: flex; gap: var(--ecms-space-2); align-items: flex-start; margin: var(--ecms-space-3) 0 0; }
    .foot tui-icon { font-size: 18px; flex: none; }
    /* narrow hosts (phone, or the platform console's side column): record type above its fields */
    @container (max-width: 520px) {
      .verify { padding: var(--ecms-space-3); }
      .steps { padding-inline-start: 18px; }
      .record { flex-direction: column; align-items: stretch; gap: var(--ecms-space-1); }
      .type { margin-block-start: 0; align-self: flex-start; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DomainVerificationSteps {
  readonly domain = input.required<DomainWithVerification>();
  protected readonly records = computed(() => {
    const d = this.domain();
    return d.kind === 'custom' && !d.verifiedAt ? (d.verification ?? null) : null;
  });
}
