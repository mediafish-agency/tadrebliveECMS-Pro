import { ChangeDetectionStrategy, Component, DOCUMENT, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule, NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCheckbox, TuiError, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiInputNumber, TuiPassword, TuiStatus, TuiSwitch } from '@taiga-ui/kit';
import { map, startWith } from 'rxjs';
import { WA_LIMITS, WA_TID, WHATSAPP_PROCESSOR_NOTICE, type WaSettingsDto } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { AppContext } from '../../../core/context/app-context';
import { platformUrl } from '../../../core/context/host-guards';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { WaHelpPanel } from '../../whatsapp/settings/wa-help-panel';
import { WaNoticeText } from '../../whatsapp/settings/wa-notice-text';
import { WaRegisterDialog, type WaRegisterDialogData } from '../../whatsapp/settings/wa-register.dialog';
import { WaTemplatesBlock } from '../../whatsapp/settings/wa-templates-block';
import { WaTestResultView } from '../../whatsapp/settings/wa-test-result';
import { WaWebhookBlock } from '../../whatsapp/settings/wa-webhook-block';
import { WaSettingsApi } from '../../whatsapp/wa-settings-api';
import {
  CONN_APPEARANCE, WA_HELP_PATH, canTest, settingsForm, settingsProblems, settingsWrite, type WaProblem, type WaSettingsForm, type WaStepKey,
} from '../../whatsapp/wa-settings.model';
import { WaSettingsStore } from '../../whatsapp/wa-settings.store';
import { WHATSAPP_SCOPE } from '../../whatsapp/whatsapp.scope';
import { SettingsSection } from './settings-section';

/** The block each setup step scrolls to. */
const STEP_BLOCK: Record<WaStepKey, string> = { creds: 'wa-creds', webhook: 'wa-webhook', templates: 'wa-templates', notice: 'wa-notice', enable: 'wa-enable' };

/**
 * OWNER: W1 (web: settings + send). /settings/center/whatsapp-business «واتساب للأعمال» — an extra section
 * (extra-sections.ts `whatsapp-business`): canManageWhatsApp (admin, owner; never a teacher-limited user), only once the
 * platform made WhatsApp Business available (AppContext.whatsapp()). From top to bottom:
 *  - the pause banner (Meta refused the token / the account: why, since when, «إلغاء الربط»), the setup steps and
 *    «كيف أربط رقم المركز؟» (the short guide + the full one);
 *  - «بيانات الربط»: the ids, the permanent token and the App Secret — WRITE-ONLY (never prefilled: «محفوظ» + its last
 *    characters, «تغيير»); «اختبار الاتصال» with what is typed (the checks, the number's name / quality / limit, the
 *    token's expiry and permissions); «تسجيل الرقم» (a PIN dialog) when the number is not registered. A save of new
 *    credentials is tested by the server before anything is sealed;
 *  - «الاستقبال» (the URL + the verify token to copy, «ضبط الاستقبال تلقائيًا», «تم التحقق من رابط الاستقبال», a new URL);
 *  - «قوالب الرسائل» (Meta's statuses, the reasons, a category change, submit / refresh);
 *  - «إشعار معالجة البيانات» (WHATSAPP_PROCESSOR_NOTICE; the OWNER accepts it, others read «يقبله مالك المركز»);
 *  - «تفعيل واتساب للأعمال»: locked until the notice + a token + a phone number id (what is missing is listed); asked
 *    first; the boot reloads (the send buttons follow);
 *  - «الإرسال» (codes from the center's number, automatic sends + their delays, to students too, the daily cap and
 *    today's count), «محادثات واتساب» (the inbox, read receipts) and «إلغاء الربط».
 * Lazy-only routes: WA_PATHS (whatsapp.ts), through WaSettingsApi / WaSettingsStore.
 */
@Component({
  selector: 'ecms-whatsapp-business-section',
  imports: [
    FormsModule, ReactiveFormsModule, TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiCheckbox, TuiError, TuiIcon, TuiInput, TuiInputNumber, TuiLabel,
    TuiLoader, TuiPassword, TuiStatus, TuiSwitch, TuiTextfield, SettingsSection, WaHelpPanel, WaNoticeText, WaTemplatesBlock, WaTestResultView,
    WaWebhookBlock, ...I18N_PIPES,
  ],
  providers: [WaSettingsApi, WaSettingsStore, WHATSAPP_SCOPE],
  template: `
    <ecms-settings-section icon="message-circle-more" [title]="'settings.center.sections.whatsapp-business' | transloco"
                           [hint]="'settings.center.hints.whatsapp-business' | transloco" [savable]="!!settings()" [dirty]="dirty()"
                           [saving]="store.isBusy('save')" [saveTestId]="TID.save" (save)="save()" (discard)="discard()" [attr.data-testid]="TID.section">
      @if (settings(); as s) {
        <span sectionActions>
          <span tuiBadge tuiStatus size="m" [appearance]="connAppearance[store.state()]" [attr.data-conn]="store.state()" [attr.data-testid]="TID.section + '-state'">{{ 'whatsapp.state.' + store.state() | transloco }}</span>
        </span>
      }

      @if (store.loading() && !settings()) {
        <tui-loader size="m" class="loading" />
      } @else if (store.loadFailed() && !settings()) {
        <div class="notice bad" role="alert">
          <tui-icon icon="@tui.cloud-off" />
          <span class="grow">{{ 'whatsapp.section.loadError' | transloco }}</span>
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.refresh-cw" (click)="load()">{{ 'common.retry' | transloco }}</button>
        </div>
      } @else if (settings(); as s) {
        @if (s.pausedReason) {
          <div class="notice warn paused" role="alert" [attr.data-testid]="TID.paused" [attr.data-reason]="s.pausedReason">
            <tui-icon icon="@tui.circle-pause" />
            <div class="grow">
              <strong>{{ 'whatsapp.paused.title' | transloco }}</strong>
              @if (s.pausedAt) { <span class="since">{{ 'whatsapp.paused.since' | transloco: { when: (s.pausedAt | appDate: 'datetime') } }}</span> }
              <p>{{ 'whatsapp.paused.reason.' + s.pausedReason | transloco }}</p>
              <p class="fix-line"><tui-icon icon="@tui.wrench" />{{ 'whatsapp.paused.fix.' + s.pausedReason | transloco }}</p>
              <p class="muted">{{ 'whatsapp.paused.fallback' | transloco }}</p>
              @if (s.pausedReason === 'token_invalid' && s.hasToken) {
                <button tuiButton type="button" size="s" appearance="secondary" iconStart="@tui.key-round" class="fix" (click)="change('token')"
                        [attr.data-testid]="TID.paused + '-token'">{{ 'whatsapp.creds.changeToken' | transloco }}</button>
              }
              <button tuiButton type="button" size="s" appearance="secondary-destructive" iconStart="@tui.unplug" (click)="disconnect()"
                      [loading]="store.isBusy('disconnect')" [disabled]="!!store.busy() && !store.isBusy('disconnect')"
                      [attr.data-testid]="TID.disconnect + '-paused'">{{ 'whatsapp.disconnect.action' | transloco }}</button>
            </div>
          </div>
        }

        <form class="wa-form" [formGroup]="form" (ngSubmit)="save()" novalidate>
          <!-- the way there: the steps (while one is left) and the short guide -->
          <section class="block intro" aria-labelledby="wa-steps-title" [attr.data-testid]="TID.part('steps')">
            @if (!allDone()) {
              <h3 class="block-title" id="wa-steps-title"><tui-icon icon="@tui.list-checks" />{{ 'whatsapp.steps.title' | transloco }}</h3>
              <ol class="steps">
                @for (st of store.steps(); track st.key; let i = $index) {
                  <li [class.done]="st.done" [attr.data-step]="st.key" [attr.data-done]="st.done">
                    <button type="button" class="step" (click)="goTo(st.key)">
                      <span class="mark" aria-hidden="true">@if (st.done) { <tui-icon icon="@tui.check" /> } @else { {{ i + 1 | num }} }</span>
                      <span class="step-text">{{ 'whatsapp.steps.' + st.key | transloco }}</span>
                      <span class="sr-only">— {{ (st.done ? 'whatsapp.steps.done' : 'whatsapp.steps.todo') | transloco }}</span>
                    </button>
                  </li>
                }
              </ol>
            } @else {
              <h3 class="sr-only" id="wa-steps-title">{{ 'whatsapp.help.toggle' | transloco }}</h3>
            }
            <button tuiButton type="button" appearance="flat" size="s" class="toggle" iconStart="@tui.circle-help" [attr.aria-expanded]="showHelp()"
                    aria-controls="wa-help" (click)="helpOpen.set(!showHelp())">{{ (showHelp() ? 'whatsapp.help.hide' : 'whatsapp.help.toggle') | transloco }}</button>
            @if (showHelp()) { <ecms-wa-help-panel [guideUrl]="guideUrl()" panelId="wa-help" /> }
          </section>

          <!-- «بيانات الربط»: ids, the write-only token and App Secret, the test -->
          <section class="block" id="wa-creds" aria-labelledby="wa-creds-title" [attr.data-testid]="TID.part('creds')">
            <h3 class="block-title" id="wa-creds-title"><tui-icon icon="@tui.key-round" />{{ 'whatsapp.creds.title' | transloco }}</h3>
            <p class="block-hint">{{ 'whatsapp.creds.hint' | transloco }}</p>
            <div class="form-grid">
              @for (f of idFields; track f) {
                <div class="field" [class.span-2]="f === 'appId'">
                  <tui-textfield>
                    <label tuiLabel [for]="'wa-' + f">{{ 'whatsapp.creds.' + f | transloco }}</label>
                    <input tuiInput [id]="'wa-' + f" [formControlName]="f" dir="ltr" inputmode="numeric" class="ltr mono" autocomplete="off" spellcheck="false"
                           maxlength="25" [attr.data-testid]="TID.field(f)" />
                  </tui-textfield>
                  @if (has(f)) { <tui-error [error]="'whatsapp.creds.invalid.metaId' | transloco" /> }
                  @else { <small class="field-hint">{{ 'whatsapp.creds.' + f + 'Hint' | transloco }}</small> }
                </div>
              }

              <!-- the token: write-only -->
              <div class="field">
                @if (!s.hasToken || changingToken()) {
                  <tui-textfield>
                    <label tuiLabel for="wa-token">{{ (s.hasToken ? 'whatsapp.creds.newToken' : 'whatsapp.creds.token') | transloco }}</label>
                    <input #tokenInput tuiInput id="wa-token" type="password" formControlName="token" dir="ltr" class="ltr mono" autocomplete="new-password"
                           spellcheck="false" maxlength="1024" [attr.data-testid]="TID.field('token')" />
                    <tui-icon tuiPassword />
                  </tui-textfield>
                  @if (has('token')) { <tui-error [error]="'whatsapp.creds.invalid.token' | transloco" /> }
                  @else if (s.hasToken) {
                    <button tuiButton type="button" appearance="flat" size="xs" class="keep" (click)="keep('token')">{{ 'whatsapp.creds.keep' | transloco }}</button>
                  } @else { <small class="field-hint">{{ 'whatsapp.creds.tokenHint' | transloco }}</small> }
                } @else {
                  <span class="field-label">{{ 'whatsapp.creds.token' | transloco }}</span>
                  <div class="secret-saved" [attr.data-testid]="TID.field('token') + '-saved'">
                    <tui-icon icon="@tui.lock-keyhole" class="lock" />
                    <span class="grow">
                      {{ 'whatsapp.creds.tokenSaved' | transloco }}
                      @if (s.tokenHint) { <small class="when">{{ 'whatsapp.creds.tokenEnds' | transloco }} <bdi dir="ltr" class="mono">…{{ s.tokenHint }}</bdi></small> }
                      <small class="when">{{ s.tokenExpiresAt ? ('whatsapp.creds.tokenExpires' | transloco: { when: (s.tokenExpiresAt | appDate) }) : ('whatsapp.creds.tokenNoExpiry' | transloco) }}</small>
                    </span>
                    <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.pencil" (click)="change('token')"
                            [attr.data-testid]="TID.field('token') + '-change'">{{ 'whatsapp.creds.changeToken' | transloco }}</button>
                  </div>
                }
              </div>

              <!-- the App Secret: write-only -->
              <div class="field">
                @if (!s.appSecretSet || changingSecret()) {
                  <tui-textfield>
                    <label tuiLabel for="wa-app-secret">{{ (s.appSecretSet ? 'whatsapp.creds.newAppSecret' : 'whatsapp.creds.appSecret') | transloco }}</label>
                    <input #secretInput tuiInput id="wa-app-secret" type="password" formControlName="appSecret" dir="ltr" class="ltr mono"
                           autocomplete="new-password" spellcheck="false" maxlength="32" [attr.data-testid]="TID.field('appSecret')" />
                    <tui-icon tuiPassword />
                  </tui-textfield>
                  @if (has('appSecret')) { <tui-error [error]="'whatsapp.creds.invalid.appSecret' | transloco" /> }
                  @else if (s.appSecretSet) {
                    <button tuiButton type="button" appearance="flat" size="xs" class="keep" (click)="keep('appSecret')">{{ 'whatsapp.creds.keep' | transloco }}</button>
                  } @else { <small class="field-hint">{{ 'whatsapp.creds.appSecretHint' | transloco }}</small> }
                } @else {
                  <span class="field-label">{{ 'whatsapp.creds.appSecret' | transloco }}</span>
                  <div class="secret-saved" [attr.data-testid]="TID.field('appSecret') + '-saved'">
                    <tui-icon icon="@tui.lock-keyhole" class="lock" />
                    <span class="grow">{{ 'whatsapp.creds.appSecretSaved' | transloco }}</span>
                    <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.pencil" (click)="change('appSecret')"
                            [attr.data-testid]="TID.field('appSecret') + '-change'">{{ 'whatsapp.creds.changeAppSecret' | transloco }}</button>
                  </div>
                }
              </div>
            </div>
            <p class="small"><tui-icon icon="@tui.eye-off" />{{ 'whatsapp.creds.writeOnly' | transloco }}</p>

            <div class="test-row">
              <button tuiButton type="button" appearance="secondary" iconStart="@tui.plug-zap" [loading]="store.isBusy('test')"
                      [disabled]="!testable() || (!!store.busy() && !store.isBusy('test'))" (click)="test()" [attr.data-testid]="TID.test">{{ 'whatsapp.test.run' | transloco }}</button>
              @if (!store.test()) {
                @if (s.lastTest; as lt) {
                  <span class="last-test" [class.bad]="!lt.ok">
                    <tui-icon [icon]="lt.ok ? '@tui.circle-check' : '@tui.circle-alert'" />
                    {{ (lt.ok ? 'whatsapp.test.last' : 'whatsapp.test.lastFail') | transloco: { when: (lt.at | appDate: 'datetime') } }}
                  </span>
                } @else if (!testable()) {
                  <span class="last-test">{{ 'whatsapp.test.needs' | transloco }}</span>
                }
              }
              @if (store.needsRegistration()) {
                <button tuiButton type="button" appearance="accent" iconStart="@tui.badge-check" [disabled]="!!store.busy()" (click)="register()"
                        [attr.data-testid]="TID.register">{{ 'whatsapp.register.action' | transloco }}</button>
              }
            </div>
            @if (store.test(); as t) { <ecms-wa-test-result [view]="t" /> }
            @else if (s.configured && s.displayPhone) {
              <dl class="kv saved-phone">
                <dt>{{ 'whatsapp.test.displayPhone' | transloco }}</dt><dd><bdi dir="ltr">{{ s.displayPhone }}</bdi></dd>
                @if (s.verifiedName) { <dt>{{ 'whatsapp.test.verifiedName' | transloco }}</dt><dd><bdi>{{ s.verifiedName }}</bdi></dd> }
                @if (s.quality) { <dt>{{ 'whatsapp.test.quality' | transloco }}</dt><dd>{{ 'whatsapp.quality.' + s.quality | transloco }}</dd> }
              </dl>
            }
            @if (store.needsRegistration()) {
              <p class="notice warn"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'whatsapp.register.needed' | transloco }}</span></p>
            }
          </section>

          <!-- «الاستقبال» -->
          <section class="block" id="wa-webhook" aria-labelledby="wa-webhook-title" [attr.data-testid]="TID.part('webhook')">
            <h3 class="block-title" id="wa-webhook-title"><tui-icon icon="@tui.webhook" />{{ 'whatsapp.webhook.title' | transloco }}</h3>
            <p class="block-hint">{{ 'whatsapp.webhook.hint' | transloco }}</p>
            <ecms-wa-webhook-block />
          </section>

          <!-- «قوالب الرسائل» -->
          <section class="block" id="wa-templates" aria-labelledby="wa-templates-title" [attr.data-testid]="TID.part('templates')">
            <h3 class="block-title" id="wa-templates-title"><tui-icon icon="@tui.file-text" />{{ 'whatsapp.templates.title' | transloco }}</h3>
            <p class="block-hint">{{ 'whatsapp.templates.hint' | transloco }}</p>
            <ecms-wa-templates-block [configured]="s.configured" />
          </section>

          <!-- the processor notice: the gate of the switch -->
          <section class="block" id="wa-notice" aria-labelledby="wa-notice-title" [attr.data-testid]="TID.notice" [attr.data-state]="store.notice()">
            <h3 class="block-title" id="wa-notice-title"><tui-icon icon="@tui.file-check" />{{ 'whatsapp.notice.title' | transloco }}</h3>
            <p class="block-hint">{{ 'whatsapp.notice.intro' | transloco }}</p>
            @switch (store.notice()) {
              @case ('accepted') {
                <p class="state ok">
                  <tui-icon icon="@tui.circle-check" />
                  <span>{{ 'whatsapp.notice.accepted' | transloco: { v: (s.notice.version! | num), at: (s.notice.acceptedAt | appDate: 'datetime') } }}
                    @if (s.notice.acceptedBy) { <small class="by">{{ 'whatsapp.notice.acceptedBy' | transloco: { name: s.notice.acceptedBy } }}</small> }</span>
                </p>
              }
              @case ('outdated') {
                <p class="state warn"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'whatsapp.notice.outdated' | transloco: { v: (s.notice.current | num) } }}</span></p>
              }
              @default {
                <p class="state none"><tui-icon icon="@tui.circle-dashed" /><span>{{ 'whatsapp.notice.none' | transloco }}</span></p>
              }
            }
            <button tuiButton type="button" appearance="flat" size="s" class="toggle" [iconStart]="showNotice() ? '@tui.chevron-up' : '@tui.chevron-down'"
                    [attr.aria-expanded]="showNotice()" aria-controls="wa-notice-text" (click)="noticeOpen.set(!showNotice())">
              {{ (showNotice() ? 'whatsapp.notice.hide' : 'whatsapp.notice.read') | transloco }}</button>
            @if (showNotice()) {
              <ecms-wa-notice-text [notice]="processorNotice" [centerName]="centerName()" textId="wa-notice-text" />
              <p class="meta">{{ 'whatsapp.notice.version' | transloco: { v: (processorNotice.version | num) } }}</p>
            }
            @if (store.notice() !== 'accepted') {
              @if (s.canAcceptNotice) {
                <div class="accept-row">
                  <label class="agree">
                    <input tuiCheckbox type="checkbox" [ngModel]="agreed()" (ngModelChange)="agreed.set($event)" [ngModelOptions]="{ standalone: true }"
                           [attr.data-testid]="TID.acceptNotice + '-agree'" />
                    <span>{{ 'whatsapp.notice.agree' | transloco }}</span>
                  </label>
                  <button tuiButton type="button" appearance="accent" size="m" iconStart="@tui.file-check" [disabled]="!agreed() || (!!store.busy() && !store.isBusy('accept'))"
                          [loading]="store.isBusy('accept')" (click)="accept()" [attr.data-testid]="TID.acceptNotice">{{ 'whatsapp.notice.accept' | transloco }}</button>
                </div>
              } @else {
                <p class="notice muted owner-only"><tui-icon icon="@tui.lock" /><span>{{ 'whatsapp.notice.ownerOnly' | transloco }}</span></p>
              }
            }
          </section>

          <!-- «تفعيل واتساب للأعمال»: locked until the notice + a token + a phone number id -->
          <section class="block" id="wa-enable" aria-labelledby="wa-enable-title" [attr.data-testid]="TID.part('enable')">
            <h3 class="sr-only" id="wa-enable-title">{{ 'whatsapp.enable.label' | transloco }}</h3>
            <label class="enable" [class.on]="v().enabled" [class.locked]="form.controls.enabled.disabled">
              <input tuiSwitch type="checkbox" formControlName="enabled" [attr.data-testid]="TID.enable" />
              <span class="enable-text">
                <strong>{{ 'whatsapp.enable.label' | transloco }}</strong>
                <small>{{ (v().enabled ? 'whatsapp.enable.on' : 'whatsapp.enable.off') | transloco }}</small>
              </span>
            </label>
            @if (!store.canEnable() && !s.enabled) {
              <div class="needs" [attr.data-testid]="TID.enable + '-needs'">
                <span>{{ 'whatsapp.enable.locked' | transloco }}</span>
                <ul>
                  @for (n of needKeys; track n) {
                    <li [class.done]="store.needs()[n]" [attr.data-need]="n" [attr.data-done]="store.needs()[n]">
                      <tui-icon [icon]="store.needs()[n] ? '@tui.circle-check' : '@tui.circle'" />{{ 'whatsapp.enable.needs.' + n | transloco }}
                    </li>
                  }
                </ul>
              </div>
            }
          </section>

          <!-- «الإرسال» -->
          <section class="block" aria-labelledby="wa-options-title" [attr.data-testid]="TID.part('options')">
            <h3 class="block-title" id="wa-options-title"><tui-icon icon="@tui.send-horizontal" class="rtl-flip" />{{ 'whatsapp.options.title' | transloco }}</h3>
            <p class="block-hint">{{ 'whatsapp.options.hint' | transloco }}</p>
            <label class="switch">
              <input tuiSwitch type="checkbox" formControlName="otpEnabled" [attr.data-testid]="TID.toggle('otpEnabled')" />
              <span class="sw-text">{{ 'whatsapp.options.otp' | transloco }}<small>{{ 'whatsapp.options.otpHint' | transloco }}</small></span>
            </label>

            <h4 class="sub-title">{{ 'whatsapp.options.autoTitle' | transloco }}</h4>
            <p class="block-hint">{{ 'whatsapp.options.autoHint' | transloco }}</p>
            <div class="auto-list">
              @for (a of autoRows; track a.toggle) {
                <div class="auto" [class.on]="v()[a.toggle]">
                  <label class="switch">
                    <input tuiSwitch type="checkbox" [formControlName]="a.toggle" [attr.data-testid]="TID.toggle(a.toggle)" />
                    <span class="sw-text">{{ 'whatsapp.options.' + a.toggle | transloco }}</span>
                  </label>
                  @if (a.delay && v()[a.toggle]) {
                    <div class="field delay">
                      <tui-textfield>
                        <label tuiLabel>{{ 'whatsapp.options.delay' | transloco }}</label>
                        <input tuiInputNumber [formControlName]="a.delay" [min]="0" [max]="delayMax" [attr.data-testid]="TID.field(a.delay)" />
                      </tui-textfield>
                      @if (has(a.delay)) { <tui-error [error]="'whatsapp.options.delayInvalid' | transloco: { max: (delayMax | num) }" /> }
                    </div>
                  }
                </div>
              }
            </div>
            <label class="switch">
              <input tuiSwitch type="checkbox" formControlName="autoToStudents" [attr.data-testid]="TID.toggle('autoToStudents')" />
              <span class="sw-text">{{ 'whatsapp.options.toStudents' | transloco }}<small>{{ 'whatsapp.options.toStudentsHint' | transloco }}</small></span>
            </label>

            <div class="field cap">
              <tui-textfield>
                <label tuiLabel>{{ 'whatsapp.options.cap' | transloco }}</label>
                <input tuiInputNumber formControlName="dailyCap" [min]="0" [max]="capMax" [attr.data-testid]="TID.field('dailyCap')" />
              </tui-textfield>
              @if (has('dailyCap')) { <tui-error [error]="'whatsapp.options.capInvalid' | transloco: { max: (capMax | num) }" /> }
              @else { <small class="field-hint">{{ 'whatsapp.options.capHint' | transloco }}</small> }
              <small class="today" [attr.data-testid]="TID.sentToday">{{ 'whatsapp.options.sentToday' | transloco: { n: (s.sentToday | num) } }}</small>
            </div>
          </section>

          <!-- «محادثات واتساب» -->
          <section class="block" aria-labelledby="wa-chat-title" [attr.data-testid]="TID.part('chat')">
            <h3 class="block-title" id="wa-chat-title"><tui-icon icon="@tui.messages-square" />{{ 'whatsapp.chat.title' | transloco }}</h3>
            <div class="switches">
              <label class="switch">
                <input tuiSwitch type="checkbox" formControlName="chatEnabled" [attr.data-testid]="TID.toggle('chatEnabled')" />
                <span class="sw-text">{{ 'whatsapp.chat.enabled' | transloco }}<small>{{ 'whatsapp.chat.enabledHint' | transloco }}</small></span>
              </label>
              <label class="switch">
                <input tuiSwitch type="checkbox" formControlName="readReceipts" [attr.data-testid]="TID.toggle('readReceipts')" />
                <span class="sw-text">{{ 'whatsapp.chat.readReceipts' | transloco }}<small>{{ 'whatsapp.chat.readReceiptsHint' | transloco }}</small></span>
              </label>
            </div>
          </section>

          @if (s.configured) {
            <section class="block danger" aria-labelledby="wa-disconnect-title">
              <h3 class="block-title" id="wa-disconnect-title"><tui-icon icon="@tui.unplug" />{{ 'whatsapp.disconnect.title' | transloco }}</h3>
              <p class="block-hint">{{ 'whatsapp.disconnect.hint' | transloco }}</p>
              <button tuiButton type="button" appearance="secondary-destructive" size="m" iconStart="@tui.unplug" class="end" (click)="disconnect()"
                      [loading]="store.isBusy('disconnect')" [disabled]="!!store.busy() && !store.isBusy('disconnect')"
                      [attr.data-testid]="TID.disconnect">{{ 'whatsapp.disconnect.action' | transloco }}</button>
            </section>
          }
        </form>
      }
    </ecms-settings-section>
  `,
  styles: `
    .loading { padding-block: var(--ecms-space-6); }
    .grow { flex: 1; min-inline-size: 0; }
    .notice.paused { margin-block-end: var(--ecms-space-4);
      strong { display: block; font-weight: 600; }
      .since { display: block; font: var(--ecms-font-caption); opacity: .85; }
      p { margin: var(--ecms-space-1) 0 0; color: var(--ecms-text); }
      p.muted { color: var(--ecms-text-2); font: var(--ecms-font-caption); }
      button { margin-block-start: var(--ecms-space-2); }
      .fix { margin-inline-end: var(--ecms-space-2); }
      .fix-line { display: flex; align-items: flex-start; gap: 6px; font-weight: 600; tui-icon { font-size: 16px; flex: none; margin-block-start: 3px; } } }
    .wa-form { display: flex; flex-direction: column; gap: var(--ecms-space-5); }
    .block { display: flex; flex-direction: column; gap: var(--ecms-space-3); min-inline-size: 0; scroll-margin-block-start: var(--ecms-space-6); }
    .block + .block { padding-block-start: var(--ecms-space-5); border-block-start: 1px solid var(--ecms-border); }
    .block-title { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; font: var(--ecms-font-subheading); font-weight: 600;
      tui-icon { font-size: 18px; color: var(--ecms-text-3); } }
    .block-hint { margin: -4px 0 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); line-height: 1.6; }
    .sub-title { margin: var(--ecms-space-2) 0 0; font: var(--ecms-font-label); font-weight: 600; }
    .toggle { align-self: flex-start; }
    .steps { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: var(--ecms-space-2); }
    .step { inline-size: 100%; block-size: 100%; display: flex; align-items: center; gap: var(--ecms-space-2); padding: var(--ecms-space-2) var(--ecms-space-3);
      border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); background: var(--ecms-surface); color: var(--ecms-text); cursor: pointer;
      font: var(--ecms-font-caption); font-weight: 500; text-align: start; min-block-size: 44px;
      transition: background-color var(--ecms-dur) var(--ecms-ease);
      &:hover { background: var(--ecms-surface-2); }
      &:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; } }
    .mark { flex: none; display: grid; place-items: center; inline-size: 24px; block-size: 24px; border-radius: 50%; border: 1px solid var(--ecms-border-strong);
      color: var(--ecms-text-2); font-variant-numeric: tabular-nums; tui-icon { font-size: 14px; } }
    .steps li.done .mark { background: var(--ecms-ok); border-color: transparent; color: var(--ecms-on-ink); }
    .steps li.done .step-text { color: var(--ecms-text-2); }
    .step-text { min-inline-size: 0; line-height: 1.4; }
    .mono { font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace; font-size: 13px; }
    .keep { align-self: flex-start; }
    .secret-saved {
      display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-3); padding: 10px 12px; min-block-size: 56px; box-sizing: border-box;
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); border: 1px solid var(--ecms-border); color: var(--ecms-text-2);
      .grow { flex: 1 1 180px; }
      .lock { font-size: 18px; color: var(--ecms-ok); flex: none; }
      .when { display: block; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    }
    .small { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--ecms-text-3); font: var(--ecms-font-caption); tui-icon { font-size: 14px; flex: none; } }
    .test-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); }
    .last-test { display: inline-flex; align-items: center; gap: 6px; font: var(--ecms-font-caption); color: var(--ecms-text-2);
      tui-icon { font-size: 16px; flex: none; color: var(--ecms-ok); } }
    .last-test.bad tui-icon { color: var(--ecms-bad); }
    .saved-phone { font: var(--ecms-font-body); }
    .notice { margin: 0; }
    .state { display: flex; align-items: flex-start; gap: var(--ecms-space-2); margin: 0; font-weight: 500; line-height: 1.6;
      tui-icon { font-size: 18px; flex: none; margin-block-start: 2px; } }
    .state.ok { color: var(--ecms-ok); }
    .state.warn { color: var(--ecms-warn); }
    .state.none { color: var(--ecms-text-2); }
    .by { display: block; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .meta { margin: 0; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .accept-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4);
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .agree { flex: 1 1 260px; display: flex; align-items: flex-start; gap: var(--ecms-space-2); cursor: pointer; font-weight: 500; line-height: 1.6;
      input { flex: none; margin-block-start: 3px; } }
    .owner-only { align-self: flex-start; }
    .enable {
      display: flex; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4); cursor: pointer;
      border-radius: var(--ecms-radius-m); border: 1px solid var(--ecms-border); background: var(--ecms-surface);
      transition: background-color var(--ecms-dur) var(--ecms-ease), border-color var(--ecms-dur) var(--ecms-ease);
    }
    .enable.on { background: var(--ecms-ok-bg); border-color: transparent; }
    .enable.locked { cursor: not-allowed; background: var(--ecms-surface-2); }
    .enable-text { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0;
      small { color: var(--ecms-text-2); font: var(--ecms-font-caption); line-height: 1.5; } }
    .needs { display: flex; flex-direction: column; gap: var(--ecms-space-2); color: var(--ecms-text-2); font: var(--ecms-font-caption);
      ul { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--ecms-space-2) var(--ecms-space-4); }
      li { display: inline-flex; align-items: center; gap: 6px; tui-icon { font-size: 16px; color: var(--ecms-text-3); } }
      li.done { color: var(--ecms-ok); tui-icon { color: var(--ecms-ok); } } }
    .switches { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-3) var(--ecms-space-5); }
    .switch { display: flex; align-items: flex-start; gap: var(--ecms-space-2); cursor: pointer; min-block-size: 32px; }
    .sw-text { display: flex; flex-direction: column; gap: 2px; font-weight: 500; min-inline-size: 0;
      small { color: var(--ecms-text-2); font: var(--ecms-font-caption); font-weight: 400; line-height: 1.5; } }
    .auto-list { display: flex; flex-direction: column; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .auto { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--ecms-space-2) var(--ecms-space-4);
      padding: var(--ecms-space-3) var(--ecms-space-4); min-block-size: 56px; box-sizing: border-box;
      .switch { flex: 1 1 260px; align-items: center; } }
    .auto + .auto { border-block-start: 1px solid var(--ecms-border); }
    .delay { flex: 0 1 200px; }
    .cap { max-inline-size: 360px; }
    .today { color: var(--ecms-text-2); font: var(--ecms-font-caption); font-weight: 500; }
    .danger .end { align-self: flex-start; }
    @media (max-width: 959.98px) {
      .steps { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 719.98px) {
      .switches { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 599.98px) {
      .secret-saved button, .test-row > button, .accept-row button, .danger .end { inline-size: 100%; }
      .delay, .cap { flex: 1 1 100%; max-inline-size: none; }
      .auto { padding-inline: var(--ecms-space-3); }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WhatsappBusinessSection {
  protected readonly TID = WA_TID;
  protected readonly store = inject(WaSettingsStore);
  private auth = inject(AuthService);
  private app = inject(AppContext);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private dialogs = inject(EcmsDialogs);
  private injector = inject(Injector);
  private doc = inject(DOCUMENT);
  private tokenInput = viewChild<ElementRef<HTMLInputElement>>('tokenInput');
  private secretInput = viewChild<ElementRef<HTMLInputElement>>('secretInput');

  protected readonly processorNotice = WHATSAPP_PROCESSOR_NOTICE;
  protected readonly connAppearance = CONN_APPEARANCE;
  protected readonly idFields = ['phoneNumberId', 'wabaId', 'appId'] as const;
  protected readonly needKeys = ['notice', 'token', 'phone', 'registered'] as const;
  protected readonly autoRows = [
    { toggle: 'autoAbsence', delay: 'autoAbsenceDelayMin' },
    { toggle: 'autoResults', delay: 'autoResultsDelayMin' },
    { toggle: 'autoExams', delay: null },
  ] as const;
  protected readonly delayMax = WA_LIMITS.autoDelayMaxMin;
  protected readonly capMax = WA_LIMITS.dailyCapMax;
  protected readonly settings = this.store.settings;

  readonly form = inject(NonNullableFormBuilder).group({
    phoneNumberId: [''],
    wabaId: [''],
    appId: [''],
    token: [''],
    appSecret: [''],
    enabled: [false],
    otpEnabled: [false],
    autoAbsence: [false],
    autoAbsenceDelayMin: [WA_LIMITS.autoDelayMin.absence as number | null],
    autoResults: [false],
    autoResultsDelayMin: [WA_LIMITS.autoDelayMin.results as number | null],
    autoExams: [false],
    autoToStudents: [false],
    chatEnabled: [false],
    readReceipts: [false],
    dailyCap: [WA_LIMITS.dailyCapDefault as number | null],
  });
  /** the form's whole value (disabled controls included), as a signal */
  protected readonly v = toSignal(this.form.valueChanges.pipe(startWith(null), map(() => this.formValue())), { requireSync: true });

  protected readonly changingToken = signal(false);
  protected readonly changingSecret = signal(false);
  protected readonly helpOpen = signal<boolean | null>(null);
  /** the guide: open while nothing is connected yet, folded afterwards (until asked) */
  protected readonly showHelp = computed(() => this.helpOpen() ?? this.settings()?.configured === false);
  protected readonly noticeOpen = signal<boolean | null>(null);
  /** the notice's text: open while it still has to be accepted, folded once accepted (until asked) */
  protected readonly showNotice = computed(() => this.noticeOpen() ?? this.store.notice() !== 'accepted');
  protected readonly agreed = signal(false);
  protected readonly allDone = computed(() => this.store.steps().every((s) => s.done));
  protected readonly centerName = computed(() => this.i18n.l(this.app.displayName()));
  protected readonly guideUrl = computed(() => platformUrl(this.app.platformHost(), WA_HELP_PATH));
  protected readonly dirty = computed(() => {
    const s = this.settings();
    return !!s && Object.keys(settingsWrite(this.v(), s)).length > 0;
  });
  private readonly submitted = signal(false);
  protected readonly problems = computed<WaProblem[]>(() => (this.submitted() || this.dirty() ? settingsProblems(this.v()) : []));
  protected readonly testable = computed(() => {
    const s = this.settings();
    return !!s && canTest(this.v(), s);
  });

  constructor() {
    void this.load();
    // the switch can be turned ON only once the lock opens (an enabled connection can always be turned off)
    effect(() => {
      const s = this.settings();
      const locked = !!s && !this.store.canEnable() && !this.v().enabled;
      untracked(() => {
        const c = this.form.controls.enabled;
        if (locked && c.enabled) c.disable({ emitEvent: false });
        else if (!locked && c.disabled) c.enable({ emitEvent: false });
      });
    });
  }

  private formValue(): WaSettingsForm {
    return this.form.getRawValue() as WaSettingsForm;
  }

  protected has(p: WaProblem): boolean {
    return this.problems().includes(p);
  }

  async load(): Promise<void> {
    try {
      await this.store.load();
      this.reset();
    } catch {
      /* the section shows the retry */
    }
  }

  private reset(s: WaSettingsDto | null = this.settings()): void {
    if (!s) return;
    this.form.reset(settingsForm(s) as never);
    this.changingToken.set(false);
    this.changingSecret.set(false);
    this.submitted.set(false);
  }

  discard(): void {
    this.reset();
  }

  protected goTo(step: WaStepKey): void {
    this.doc.getElementById(STEP_BLOCK[step])?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  protected change(field: 'token' | 'appSecret'): void {
    (field === 'token' ? this.changingToken : this.changingSecret).set(true);
    afterNextRender(() => {
      const input = (field === 'token' ? this.tokenInput() : this.secretInput())?.nativeElement;
      input?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      input?.focus({ preventScroll: true });
    }, { injector: this.injector });
  }

  protected keep(field: 'token' | 'appSecret'): void {
    this.form.controls[field].reset('');
    (field === 'token' ? this.changingToken : this.changingSecret).set(false);
  }

  async test(): Promise<void> {
    try {
      await this.store.runTest(this.formValue());
    } catch (e) {
      this.toast.error(e);
    }
  }

  async register(): Promise<void> {
    const data: WaRegisterDialogData = {
      register: (pin) => this.store.register(pin).then((r) => {
        if (!r) throw new Error('busy');
        return r;
      }),
      message: (e) => this.toast.message(e),
    };
    const done = await this.dialogs.open<boolean, WaRegisterDialogData>(WaRegisterDialog, {
      data, label: this.i18n.t('whatsapp.register.title'), size: 's', injector: this.injector,
    });
    if (done) this.toast.success(this.i18n.t('whatsapp.register.done'));
  }

  async accept(): Promise<void> {
    if (!this.agreed()) return;
    try {
      const next = await this.store.acceptNotice();
      if (!next) return;
      this.agreed.set(false);
      this.noticeOpen.set(null);
      // keep what is being edited; the switch unlocks by itself (the effect above)
      this.toast.success(this.i18n.t('whatsapp.notice.acceptedToast'));
    } catch (e) {
      this.toast.error(e);
    }
  }

  async save(): Promise<void> {
    const s = this.settings();
    if (!s) return;
    this.submitted.set(true);
    const f = this.formValue();
    if (settingsProblems(f).length) {
      this.form.markAllAsTouched();
      this.toast.error(null, 'whatsapp.section.invalid');
      return;
    }
    if (f.enabled !== s.enabled) {
      const on = f.enabled;
      const ok = await this.confirm.ask({
        title: this.i18n.t(on ? 'whatsapp.enable.confirmOnTitle' : 'whatsapp.enable.confirmOffTitle'),
        message: this.i18n.t(on ? 'whatsapp.enable.confirmOnMessage' : 'whatsapp.enable.confirmOffMessage'),
        confirmText: this.i18n.t(on ? 'whatsapp.enable.confirmOn' : 'whatsapp.enable.confirmOff'),
        icon: on ? 'message-circle-more' : 'power-off', danger: !on, confirmTestId: WA_TID.confirmEnable,
      });
      if (!ok) return;
    }
    try {
      const out = await this.store.save(f);
      switch (out) {
        case 'saved':
          this.reset();
          this.toast.success(this.i18n.t('whatsapp.section.saved'));
          return;
        case 'test_failed':
          this.toast.error(null, 'whatsapp.test.failed');
          return;
        case 'notice_required':
          this.toast.error(null, 'whatsapp.section.noticeRequired');
          return;
        case 'not_configured':
          this.toast.error(null, 'whatsapp.section.notConfigured');
          return;
        case 'unregistered':
          this.toast.error(null, 'whatsapp.section.unregistered');
          return;
        case 'invalid':
          this.toast.error(null, 'whatsapp.section.invalid');
          return;
        default:
          this.form.markAsPristine();
      }
    } catch (e) {
      this.toast.error(e);
    }
  }

  async disconnect(): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('whatsapp.disconnect.confirmTitle'), message: this.i18n.t('whatsapp.disconnect.confirmMessage'),
      confirmText: this.i18n.t('whatsapp.disconnect.action'), danger: true, icon: 'unplug', confirmTestId: WA_TID.disconnectOk,
    });
    if (!ok) return;
    try {
      if (await this.store.disconnect()) {
        this.reset();
        this.toast.success(this.i18n.t('whatsapp.disconnect.done'));
      }
    } catch (e) {
      this.toast.error(e);
    }
  }
}
