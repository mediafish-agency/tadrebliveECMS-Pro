import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiButton, TuiDataList, TuiDropdown, TuiIcon, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiChevron, TuiSelect, TuiStatus } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { OTP_PREFER, normalizeEgMobile, type OdooPingResult, type OdooTestOtpResponse, type OtpPrefer, type SaasBillingReadiness } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { egMobileValidator } from '../../../core/forms/eg-validators';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import { PhoneInput } from '../../../shared/ui/phone-input';
import { SettingsSection } from '../../settings/center/settings-section';
import { AdminApi, isMissingEndpoint } from '../admin-api';
import { ADMIN_TID } from '../admin-tid';
import { PlatformAccess } from '../platform-access';
import { BillingReadinessCard } from '../billing/readiness-card';
import { odooChecklist, odooCodeKey, type CheckRow } from './odoo-checklist';
import { LabelFor } from '../../../engine/form/label-for';

/**
 * «التكاملات» → Odoo (docs/SAAS-DESIGN.md §3, §5.6): the connection is configured on the server (ODOO_API_URL,
 * ODOO_ENV, the credentials through the CLI over stdin: never shown here). «اختبار الاتصال» runs `ping` and shows the
 * readiness checklist (billing needs every item, including online payment in the portal); «إرسال رمز تجريبي» sends a
 * random code to a staff phone through `send_otp` (the code is never shown, stored or logged). Phase 2 (W4): «جاهزية
 * الفوترة» (billing/readiness-card.ts, integrations:test) and the last signed callback Odoo sent.
 */
@Component({
  selector: 'ecms-platform-integrations-section',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiChevron, TuiDataList, TuiDropdown, TuiIcon, TuiLabel, LabelFor, TuiSelect,
    TuiStatus, TuiTextfield, PhoneInput, SettingsSection, BillingReadinessCard, ...I18N_PIPES,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ecms-settings-section icon="plug" [title]="'platform.settings.sections.integrations' | transloco" [hint]="'platform.settings.hints.integrations' | transloco"
                           [savable]="false">
      <div class="notice muted"><tui-icon icon="@tui.server-cog" /><span>{{ 'platform.settings.odoo.configured' | transloco }}</span></div>
      @if (server(); as sv) {
        <dl class="kv server" [attr.data-testid]="TID.health('odoo')">
          <dt>{{ 'platform.health.odooEnv' | transloco }}</dt>
          <dd>@if (sv.env === 'test' || sv.env === 'production') { {{ 'platform.settings.odoo.env.' + sv.env | transloco }} }
              @else if (sv.env) { <bdi dir="ltr" class="mono">{{ sv.env }}</bdi> }
              @else { {{ 'platform.settings.odoo.errors.not_configured' | transloco }} }</dd>
          @if (sv.host) {
            <dt>{{ 'platform.health.odooHost' | transloco }}</dt>
            <dd><bdi dir="ltr" class="mono">{{ sv.host }}</bdi></dd>
          }
          @if (sv.delivery) {
            <dt>{{ 'platform.health.otpDelivery' | transloco }}</dt>
            <dd>@if (sv.delivery === 'off' || sv.delivery === 'log' || sv.delivery === 'odoo') { {{ 'platform.health.delivery.' + sv.delivery | transloco }} }
                @else { <bdi dir="ltr" class="mono">{{ sv.delivery }}</bdi> }</dd>
          }
        </dl>
      }

      <h3 class="sub-title">{{ 'platform.settings.odoo.ping' | transloco }}</h3>
      <div class="row-actions">
        <button tuiButton type="button" appearance="secondary" iconStart="@tui.plug-zap" (click)="ping()" [loading]="pinging()" [disabled]="!canTest()"
                [attr.data-testid]="TID.odooPing">{{ 'platform.settings.odoo.pingButton' | transloco }}</button>
        @if (result(); as r) {
          <span tuiBadge tuiStatus size="m" [appearance]="r.billingReady ? 'positive' : r.ok ? 'warning' : 'negative'">
            {{ (r.billingReady ? 'platform.settings.odoo.ready' : r.ok ? 'platform.settings.odoo.notReady' : 'platform.settings.odoo.failed') | transloco }}
          </span>
          <span class="muted">{{ r.checkedAt | appDate: 'datetime' }}</span>
        }
      </div>
      @if (rows().length) {
        <ul class="checks" [attr.data-testid]="TID.odooPingResult">
          @for (c of rows(); track c.key) {
            <li class="check" [attr.data-ok]="c.ok === null ? 'na' : c.ok">
              <tui-icon [icon]="c.ok === null ? '@tui.info' : c.ok ? '@tui.circle-check' : '@tui.circle-x'" />
              <span class="check-label">{{ 'platform.settings.odoo.checks.' + c.key | transloco }}</span>
              <span class="check-value">
                @if (c.explain) { <span class="explain">{{ c.explain | transloco }}</span> }
                @if (c.value) {
                  @if (c.text) { <bdi dir="auto" class="code">{{ c.value }}</bdi> } @else { <bdi dir="ltr" class="mono code">{{ c.value }}</bdi> }
                }
              </span>
            </li>
          }
        </ul>
      }

      <hr class="divider" />
      <h3 class="sub-title">{{ 'platform.settings.odoo.testOtp' | transloco }}</h3>
      <p class="muted">{{ 'platform.settings.odoo.testOtpHint' | transloco }}</p>
      <div class="form-grid">
        <ecms-phone-input [formControl]="phone" [label]="'platform.settings.odoo.testPhone' | transloco" [required]="true" [testId]="TID.odooTestPhone" />
        <tui-textfield tuiChevron [stringify]="preferLabel">
          <label tuiLabel>{{ 'platform.settings.odoo.prefer' | transloco }}</label>
          <input tuiSelect [formControl]="prefer" />
          <tui-data-list *tuiDropdown>
            @for (p of preferOptions; track p) { <button tuiOption type="button" [value]="p">{{ preferLabel(p) }}</button> }
          </tui-data-list>
        </tui-textfield>
      </div>
      <div class="row-actions">
        <button tuiButton type="button" appearance="secondary" iconStart="@tui.send" (click)="testOtp()" [loading]="sending()" [disabled]="!canTest()"
                [attr.data-testid]="TID.odooTestOtp">{{ 'platform.settings.odoo.testOtpButton' | transloco }}</button>
        @if (otpResult(); as o) {
          <span class="result" [attr.data-testid]="TID.odooTestResult">
            <span tuiBadge tuiStatus size="m" [appearance]="o.sent ? 'positive' : 'negative'">
              {{ (o.sent ? 'platform.settings.odoo.sent' : 'platform.settings.odoo.notSent') | transloco }}
            </span>
            @if (o.channel) { <span>{{ 'platform.settings.otp.channel.' + o.channel | transloco }}</span> }
            @if (o.reasonCode) {
              @if (codeKey(o.reasonCode); as k) { <span>{{ k | transloco }}</span> }
              <bdi dir="ltr" class="mono muted">{{ o.reasonCode }}</bdi>
            }
          </span>
        }
      </div>

      @if (canTest()) {
        <hr class="divider" />
        <h3 class="sub-title">{{ 'platform.billing.readiness.title' | transloco }}</h3>
        <p class="muted">{{ 'platform.billing.readiness.hint' | transloco }}</p>
        <ecms-billing-readiness (checked)="lastCallback.set(callbackOf($event))" />
      }

      <hr class="divider" />
      <h3 class="sub-title">{{ 'platform.settings.odoo.lastCallback' | transloco }}</h3>
      @if (lastCallback(); as at) {
        <p class="muted" [attr.data-testid]="'admin-odoo-last-callback'">{{ 'platform.settings.odoo.lastCallbackAt' | transloco: { at: (at | appDate: 'datetime') } }}</p>
      } @else {
        <p class="muted">{{ 'platform.settings.odoo.noCallback' | transloco }}</p>
      }
    </ecms-settings-section>
  `,
  styleUrl: './settings-sections.scss',
})
export class PlatformIntegrationsSection {
  protected readonly TID = ADMIN_TID;
  protected readonly preferOptions = OTP_PREFER;
  private api = inject(AdminApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private access = inject(PlatformAccess);
  protected readonly canTest = computed(() => this.access.can('integrations:test'));
  readonly result = signal<OdooPingResult | null>(null);
  /** the last signed callback Odoo sent (the readiness item `callback_seen`), ISO */
  readonly lastCallback = signal<string | null>(null);
  readonly otpResult = signal<OdooTestOtpResponse | null>(null);
  readonly pinging = signal(false);
  readonly sending = signal(false);
  protected readonly rows = computed<CheckRow[]>(() => {
    const r = this.result();
    return r ? odooChecklist(r) : [];
  });
  readonly phone = new FormControl<string | null>(null, { validators: [Validators.required, egMobileValidator] });
  readonly prefer = new FormControl<OtpPrefer>('sms_first', { nonNullable: true });
  protected readonly codeKey = odooCodeKey;
  /** the server's Odoo environment, Odoo host and OTP delivery (read-only, from env), through «الحالة» (ops-alert:read) */
  readonly server = signal<{ env: string | null; host: string | null; delivery: string | null } | null>(null);

  constructor() {
    if (this.access.can('ops-alert:read')) void this.loadServer();
  }

  private async loadServer(): Promise<void> {
    try {
      const h = await firstValueFrom(this.api.health());
      this.server.set({ env: h.odooEnvironment, host: h.odooHost ?? null, delivery: h.otpDelivery || null });
    } catch {
      this.server.set(null); // not served yet: the note above says where it is configured
    }
  }
  protected callbackOf(r: SaasBillingReadiness): string | null {
    const i = r.items.find((x) => x.key === 'callback_seen');
    return i?.ok && i.detail && !Number.isNaN(Date.parse(i.detail)) ? i.detail : null;
  }
  protected readonly preferLabel = (p: unknown): string => this.i18n.t(`platform.settings.odoo.preferOptions.${String(p)}`);

  async ping(): Promise<void> {
    this.pinging.set(true);
    try {
      this.result.set(await firstValueFrom(this.api.odooPing()));
    } catch (e) {
      if (isMissingEndpoint(e)) this.toast.info(this.i18n.t('platform.notAvailable'));
      else this.toast.error(e);
    } finally {
      this.pinging.set(false);
    }
  }

  async testOtp(): Promise<void> {
    const phone = normalizeEgMobile(this.phone.value);
    if (this.phone.invalid || !phone) {
      this.phone.markAsTouched();
      return;
    }
    this.sending.set(true);
    this.otpResult.set(null);
    try {
      this.otpResult.set(await firstValueFrom(this.api.odooTestOtp({ phone, lang: this.i18n.lang(), prefer: this.prefer.value })));
    } catch (e) {
      if (isMissingEndpoint(e)) this.toast.info(this.i18n.t('platform.notAvailable'));
      else this.toast.error(e);
    } finally {
      this.sending.set(false);
    }
  }
}
