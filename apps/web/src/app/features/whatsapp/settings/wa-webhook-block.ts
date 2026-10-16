import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { WA_ERRORS, WA_TID, type WaErrorCode } from '@ecms/shared';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { AppDatePipe } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import { CopyButton } from '../../../core/ui/copy-button';
import { WaSettingsStore } from '../wa-settings.store';

/**
 * OWNER: W1 (Phase 5). «الاستقبال» (Meta's webhook): «رابط الاستقبال» and «رمز التحقق من الاستقبال» with copy buttons (the
 * manual setup), «ضبط الاستقبال تلقائيًا» (POST WA_PATHS.webhook: the app's subscription + the WABA's subscribed_apps),
 * the handshake «تم التحقق من رابط الاستقبال», the last event Meta delivered, and «تغيير الرابط» (asked first: the old
 * URL stops at once). An app whose webhook goes to ANOTHER system (wa_app_webhook_in_use {host}) is never taken over by
 * «ضبط الاستقبال تلقائيًا»: the refusal names the host, and «استبدال العنوان» (asked first, naming it) sends the setup
 * again with `replace`. The manual URL / verify token stay as they are.
 */
@Component({
  selector: 'ecms-wa-webhook-block',
  imports: [TranslocoPipe, TuiButton, TuiButtonLoading, TuiIcon, AppDatePipe, CopyButton],
  template: `
    @if (store.settings(); as s) {
      @if (!s.configured || !s.webhook.url) {
        <p class="notice muted"><tui-icon icon="@tui.info" /><span>{{ 'whatsapp.webhook.needsCreds' | transloco }}</span></p>
      } @else {
        @let w = s.webhook;
        <div class="state" [class.ok]="!!w.verifiedAt" role="status" [attr.data-verified]="!!w.verifiedAt" [attr.data-testid]="TID.webhookUrl + '-state'">
          <tui-icon [icon]="w.verifiedAt ? '@tui.shield-check' : '@tui.shield-question'" />
          <span>
            <strong>{{ (w.verifiedAt ? 'whatsapp.webhook.verified' : 'whatsapp.webhook.notVerified') | transloco }}</strong>
            @if (w.verifiedAt) { <small>{{ 'whatsapp.webhook.verifiedAt' | transloco: { when: (w.verifiedAt | appDate: 'datetime') } }}</small> }
            @if (w.subscribedAt) { <small>{{ 'whatsapp.webhook.subscribed' | transloco: { when: (w.subscribedAt | appDate: 'datetime') } }}</small> }
            <small>{{ w.lastEventAt ? ('whatsapp.webhook.lastEvent' | transloco: { when: (w.lastEventAt | appDate: 'datetime') }) : ('whatsapp.webhook.noEvents' | transloco) }}</small>
          </span>
        </div>

        <div class="pair">
          <span class="field-label" id="wa-hook-url">{{ 'whatsapp.webhook.url' | transloco }}</span>
          <div class="value" aria-labelledby="wa-hook-url">
            <bdi dir="ltr" class="text" [attr.data-testid]="TID.webhookUrl">{{ w.url }}</bdi>
            <ecms-copy-button [value]="w.url ?? ''" [testId]="TID.webhookUrl + '-copy'" />
          </div>
        </div>
        @if (w.verifyToken) {
          <div class="pair">
            <span class="field-label" id="wa-hook-token">{{ 'whatsapp.webhook.verifyToken' | transloco }}</span>
            <div class="value" aria-labelledby="wa-hook-token">
              <bdi dir="ltr" class="text mono" [attr.data-testid]="TID.verifyToken">{{ w.verifyToken }}</bdi>
              <ecms-copy-button [value]="w.verifyToken" [testId]="TID.verifyToken + '-copy'" />
            </div>
          </div>
        }

        <div class="actions">
          <button tuiButton type="button" size="m" [appearance]="w.verifiedAt ? 'secondary' : 'accent'" iconStart="@tui.radio-tower"
                  [disabled]="!!store.busy() && !store.isBusy('webhook')" [loading]="store.isBusy('webhook')" (click)="auto()"
                  [attr.data-testid]="TID.webhookAuto">{{ 'whatsapp.webhook.auto' | transloco }}</button>
          <button tuiButton type="button" size="m" appearance="flat" iconStart="@tui.refresh-ccw" [disabled]="!!store.busy() && !store.isBusy('rotate')"
                  [loading]="store.isBusy('rotate')" (click)="rotate()" [attr.data-testid]="TID.rotateHook">{{ 'whatsapp.webhook.rotate' | transloco }}</button>
        </div>
        @if (autoError(); as e) {
          <p class="notice bad" role="alert" [attr.data-testid]="TID.webhookAuto + '-error'"><tui-icon icon="@tui.circle-alert" /><span>{{ e }}</span></p>
          @if (foreignHost(); as host) {
            <div class="actions">
              <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.repeat" [disabled]="!!store.busy()"
                      [loading]="store.isBusy('webhook')" (click)="replace(host)" [attr.data-testid]="TID.webhookReplace">{{ 'whatsapp.webhook.replace' | transloco }}</button>
            </div>
          }
        }
        <p class="hint">{{ 'whatsapp.webhook.autoHint' | transloco }} {{ 'whatsapp.webhook.manual' | transloco }}</p>
      }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-3); min-inline-size: 0; }
    .notice { margin: 0; }
    .state { display: flex; align-items: flex-start; gap: var(--ecms-space-2); color: var(--ecms-text-2); line-height: 1.6;
      tui-icon { font-size: 20px; flex: none; margin-block-start: 2px; }
      strong { display: block; font-weight: 600; }
      small { display: block; font: var(--ecms-font-caption); color: var(--ecms-text-3); } }
    .state.ok { tui-icon, strong { color: var(--ecms-ok); } }
    .pair { display: flex; flex-direction: column; min-inline-size: 0; }
    .pair .field-label { margin-block-end: 4px; }
    .value { display: flex; align-items: center; gap: var(--ecms-space-2); padding: var(--ecms-space-2) var(--ecms-space-3); border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); min-inline-size: 0; }
    .text { flex: 1; min-inline-size: 0; overflow-wrap: anywhere; font: var(--ecms-font-caption); font-weight: 500; text-align: start; }
    .mono { font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .hint { margin: 0; color: var(--ecms-text-3); font: var(--ecms-font-caption); line-height: 1.6; }
    @media (max-width: 599.98px) { .actions button { inline-size: 100%; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WaWebhookBlock {
  protected readonly TID = WA_TID;
  protected readonly store = inject(WaSettingsStore);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);

  /** the automatic setup's refusal (Meta's answer: WA_ERRORS' text; `{host}` / `{app}` filled from its details) */
  protected readonly autoError = computed(() => {
    const r = this.store.webhookResult();
    if (!r || r.ok) return null;
    const code = r.code as WaErrorCode;
    if (!(code in WA_ERRORS)) return this.i18n.t('errors.generic');
    // {host}: the other system's host; ({app}): the webhook app's name — left out when Meta did not say it
    const app = r.details?.app;
    return this.i18n.l(WA_ERRORS[code].message).replace('{host}', r.details?.host ?? '-').replace(/ ?\(\{app\}\)/, app ? ` (${app})` : '');
  });

  /** the app's webhook goes to ANOTHER system (wa_app_webhook_in_use): its host — «استبدال العنوان» is offered then only */
  protected readonly foreignHost = computed(() => {
    const r = this.store.webhookResult();
    return r && !r.ok && r.code === 'wa_app_webhook_in_use' ? (r.details?.host ?? '-') : null;
  });

  /** «استبدال العنوان»: asked first, naming the host that stops receiving; then the setup again with `replace` */
  async replace(host: string): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('whatsapp.webhook.replaceTitle'), message: this.i18n.t('whatsapp.webhook.replaceMessage', { host }),
      confirmText: this.i18n.t('whatsapp.webhook.replace'), danger: true, icon: 'repeat', confirmTestId: WA_TID.webhookReplaceOk,
    });
    if (!ok) return;
    try {
      const r = await this.store.setupWebhook(true);
      if (r?.ok) this.toast.success(this.i18n.t('whatsapp.webhook.replaced'));
    } catch (e) {
      this.toast.error(e);
    }
  }

  async auto(): Promise<void> {
    try {
      const r = await this.store.setupWebhook();
      if (r?.ok) this.toast.success(this.i18n.t('whatsapp.webhook.autoDone'));
    } catch (e) {
      this.toast.error(e);
    }
  }

  async rotate(): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('whatsapp.webhook.rotateTitle'), message: this.i18n.t('whatsapp.webhook.rotateMessage'),
      confirmText: this.i18n.t('whatsapp.webhook.rotate'), danger: true, icon: 'refresh-ccw', confirmTestId: WA_TID.rotateOk,
    });
    if (!ok) return;
    try {
      if (await this.store.rotateHook()) this.toast.success(this.i18n.t('whatsapp.webhook.rotated'));
    } catch (e) {
      this.toast.error(e);
    }
  }
}
