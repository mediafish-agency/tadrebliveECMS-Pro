import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiStatus } from '@taiga-ui/kit';
import { WA_TID } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { NumPipe } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TEMPLATE_APPEARANCE, type WaTemplateRow } from '../wa-settings.model';
import { WaSettingsStore } from '../wa-settings.store';

/**
 * OWNER: W1 (Phase 5). «قوالب الرسائل»: every template of the set the code ships (WA_TEMPLATE_SET: the six reminder kinds,
 * the portal link, «بدء محادثة», and the verification code in Arabic and English) with Meta's status — «لم يُرسل بعد» /
 * «قيد المراجعة» / «معتمد» / «مرفوض» (+ Meta's reason) / «متوقف مؤقتًا» / «معطّل» —, a category change flagged (MARKETING
 * in amber), «إرسال القوالب للمراجعة» (the missing / rejected ones) and «تحديث حالة القوالب». Rows stack on phones.
 */
@Component({
  selector: 'ecms-wa-templates-block',
  imports: [TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiIcon, TuiStatus, NumPipe],
  template: `
    <div class="bar">
      <span class="summary" [attr.data-testid]="TID.templates + '-summary'">
        {{ 'whatsapp.templates.approved' | transloco: { n: (store.summary().approved | num), total: (store.summary().total | num) } }}
        <span class="sep" aria-hidden="true">·</span>
        <span class="set">{{ 'whatsapp.templates.set' | transloco: { v: ((store.templates()?.setVersion ?? 1) | num) } }}</span>
      </span>
      <span class="actions">
        <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.send" [disabled]="!configured() || !!store.busy()"
                [loading]="store.isBusy('submit')" (click)="submit()" [attr.data-testid]="TID.templatesSubmit">{{ 'whatsapp.templates.submit' | transloco }}</button>
        <button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.refresh-cw" [disabled]="!configured() || !!store.busy()"
                [loading]="store.isBusy('sync')" (click)="sync()" [attr.data-testid]="TID.templatesSync">{{ 'whatsapp.templates.sync' | transloco }}</button>
      </span>
    </div>
    @if (!configured()) {
      <p class="notice muted"><tui-icon icon="@tui.info" /><span>{{ 'whatsapp.templates.needsCreds' | transloco }}</span></p>
    }
    @if (store.templatesFailed()) {
      <div class="notice bad" role="alert">
        <tui-icon icon="@tui.cloud-off" /><span class="grow">{{ 'whatsapp.templates.loadError' | transloco }}</span>
        <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.refresh-cw" (click)="store.loadTemplates()">{{ 'common.retry' | transloco }}</button>
      </div>
    }
    <ul class="list" [attr.data-testid]="TID.templates">
      @for (r of store.rows(); track r.kind + r.language) {
        <li class="tpl" [attr.data-testid]="TID.template(r.language === 'ar' ? r.kind : r.kind + '-' + r.language)" [attr.data-status]="r.status">
          <div class="main">
            <span class="kind">{{ 'whatsapp.templates.kind.' + r.kind | transloco }}
              @if (r.kind === 'otp') { <small class="lang">{{ 'whatsapp.templates.lang.' + r.language | transloco }}</small> }</span>
            <bdi dir="ltr" class="name">{{ r.name }}</bdi>
          </div>
          <span tuiBadge tuiStatus size="m" class="status" [appearance]="appearance(r)">{{ 'whatsapp.templates.status.' + r.status | transloco }}</span>
          @if (r.reason && (r.status === 'rejected' || r.status === 'paused' || r.status === 'disabled')) {
            <p class="reason"><span>{{ 'whatsapp.templates.reason' | transloco }}</span> <bdi>{{ r.reason }}</bdi></p>
          }
          @if (r.marketing) {
            <p class="flag warn" role="note"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'whatsapp.templates.marketing' | transloco }}</span></p>
          } @else if (r.categoryChangedTo) {
            <p class="flag"><tui-icon icon="@tui.info" /><span>{{ 'whatsapp.templates.categoryChanged' | transloco: { category: ('whatsapp.templates.category.' + r.categoryChangedTo | transloco) } }}</span></p>
          }
        </li>
      }
    </ul>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: var(--ecms-space-3); min-inline-size: 0; }
    .bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--ecms-space-2) var(--ecms-space-3); }
    .summary { color: var(--ecms-text-2); font: var(--ecms-font-caption); font-weight: 500; }
    .sep { margin-inline: 4px; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .notice { margin: 0; }
    .grow { flex: 1; align-self: center; }
    .list { list-style: none; margin: 0; padding: 0; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .tpl { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 4px var(--ecms-space-3); padding: 10px var(--ecms-space-4); }
    .tpl + .tpl { border-block-start: 1px solid var(--ecms-border); }
    .main { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px var(--ecms-space-3); min-inline-size: 0; }
    .kind { font-weight: 500; }
    .lang { color: var(--ecms-text-3); font: var(--ecms-font-caption); margin-inline-start: 4px; }
    .name { color: var(--ecms-text-3); font: var(--ecms-font-caption); font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace; overflow-wrap: anywhere; }
    .status { justify-self: end; }
    .reason, .flag { grid-column: 1 / -1; margin: 0; font: var(--ecms-font-caption); line-height: 1.6; color: var(--ecms-text-2); }
    .reason { color: var(--ecms-bad); bdi { margin-inline-start: 4px; } }
    .flag { display: flex; align-items: flex-start; gap: 6px; tui-icon { font-size: 16px; flex: none; margin-block-start: 1px; } }
    .flag.warn { color: var(--ecms-warn); }
    @media (max-width: 599.98px) {
      .actions, .actions button { inline-size: 100%; }
      .tpl { padding-inline: var(--ecms-space-3); }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WaTemplatesBlock {
  /** the connection is saved (Meta's WABA is known): the two actions need it */
  readonly configured = input(false);
  protected readonly TID = WA_TID;
  protected readonly store = inject(WaSettingsStore);
  private toast = inject(Toast);
  private i18n = inject(I18nService);

  protected appearance(r: WaTemplateRow): string {
    return TEMPLATE_APPEARANCE[r.status];
  }

  async submit(): Promise<void> {
    try {
      if (await this.store.submitTemplates()) this.toast.success(this.i18n.t('whatsapp.templates.submitted'));
    } catch (e) {
      this.toast.error(e);
    }
  }

  async sync(): Promise<void> {
    try {
      if (await this.store.syncTemplates()) this.toast.success(this.i18n.t('whatsapp.templates.synced'));
    } catch (e) {
      this.toast.error(e);
    }
  }
}
