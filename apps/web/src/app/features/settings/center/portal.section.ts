import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiCheckbox, TuiError, TuiIcon, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiInputNumber, TuiStatus, TuiSwitch } from '@taiga-ui/kit';
import { map, startWith } from 'rxjs';
import {
  PORTAL_LIMITS, PORTAL_PRIVACY_NOTICE, PORTAL_PROCESSOR_NOTICE, PORTAL_SECTIONS, PORTAL_STUDENT_STATUSES, PORTAL_TERMS_PATH, STUDENT_STATUS, TID,
  type PortalSections, type PortalSettingsDto, type PortalStudentStatus,
} from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { AppContext } from '../../../core/context/app-context';
import { platformUrl } from '../../../core/context/host-guards';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { CopyButton } from '../../../core/ui/copy-button';
import { type CheckChipOption, CheckChips } from '../../../core/ui/check-chips';
import { PORTAL_ADMIN_SCOPE } from '../../portal-admin/portal-admin.scope';
import { PortalNoticeText } from '../../portal-admin/portal-notice-text';
import { effectiveOtpCap, noOwnNumbers, settingsForm, settingsProblems, settingsWrite, type PortalSettingsForm } from '../../portal-admin/portal-settings.model';
import { PortalSettingsStore } from '../../portal-admin/portal-settings.store';
import { SettingsSection } from './settings-section';

/** one switch per section the center can turn off (PORTAL_SECTIONS; all on by default) */
const sectionsGroup = (fb: NonNullableFormBuilder) =>
  fb.group({ attendance: [true], marks: [true], results: [true], exams: [true], schedule: [true], lms: [true], books: [true] } satisfies Record<keyof PortalSections, [boolean]>);

/**
 * OWNER: W7 (Phase 4). /settings/center/portal «بوابة الطلاب وأولياء الأمور» — an extra section (extra-sections.ts
 * `portal`): portal:manage (admin; never a teacher-limited user), only once the platform made the portal available.
 *  - «إشعار معالجة البيانات»: its text (PORTAL_PROCESSOR_NOTICE, the version in force), accepted by the center OWNER
 *    only (a «قرأت…» check first); the acceptance (version, when, by whom) is shown afterwards;
 *  - «تفعيل البوابة»: OFF and locked until the current notice is accepted (the store refuses to send it too; the API's
 *    409 reloads); switching it asks first and reloads the boot (the student tab follows);
 *  - the portal's ABSOLUTE link `https://<center host>/portal` (opened in a new tab: another base, never a router link);
 *  - who signs in (guardians' / students' own numbers, the allowed statuses), what shows (the seven sections — «كتبي» among them; dues and
 *    receipts OFF by default with a warning), SMS when WhatsApp cannot deliver, the daily code cap (the platform's
 *    budget caps it), the privacy notice version guardians accept, «تسجيل الخروج من جميع الأجهزة».
 */
@Component({
  selector: 'ecms-portal-section',
  imports: [
    FormsModule, ReactiveFormsModule, TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiCheckbox, TuiError, TuiIcon, TuiInputNumber, TuiLabel,
    TuiLoader, TuiStatus, TuiSwitch, TuiTextfield, CheckChips, CopyButton, PortalNoticeText, SettingsSection, ...I18N_PIPES,
  ],
  providers: [PortalSettingsStore, PORTAL_ADMIN_SCOPE],
  template: `
    <ecms-settings-section icon="smartphone" [title]="'settings.center.sections.portal' | transloco" [hint]="'settings.center.hints.portal' | transloco"
                           [savable]="!!settings()" [dirty]="dirty()" [saving]="store.saving()" [saveTestId]="TID.portalAdmin.save"
                           (save)="save()" (discard)="discard()" [attr.data-testid]="TID.portalAdmin.section">
      @if (settings(); as s) {
        <span sectionActions>
          <span tuiBadge tuiStatus size="m" [appearance]="s.enabled ? 'positive' : 'neutral'" [attr.data-testid]="TID.portalAdmin.state">
            {{ (s.enabled ? 'portalAdmin.state.on' : 'portalAdmin.state.off') | transloco }}</span>
        </span>
      }

      @if (store.loading() && !settings()) {
        <tui-loader size="m" class="loading" />
      } @else if (store.loadFailed() && !settings()) {
        <div class="notice bad" role="alert">
          <tui-icon icon="@tui.cloud-off" />
          <span class="grow">{{ 'portalAdmin.section.loadError' | transloco }}</span>
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.refresh-cw" (click)="load()">{{ 'common.retry' | transloco }}</button>
        </div>
      } @else if (settings(); as s) {
        @if (!s.otpAvailable) {
          <div class="notice warn top" role="status"><tui-icon icon="@tui.message-square-off" /><span>{{ 'portalAdmin.section.otpOff' | transloco }}</span></div>
        }
        <form class="portal-form" [formGroup]="form" (ngSubmit)="save()" novalidate>
          <!-- the processor notice: the gate of the switch -->
          <section class="block" aria-labelledby="pa-notice-title" [attr.data-testid]="TID.portalAdmin.notice" [attr.data-state]="store.notice()">
            <h3 class="block-title" id="pa-notice-title"><tui-icon icon="@tui.file-check" />{{ 'portalAdmin.notice.title' | transloco }}</h3>
            <p class="block-hint">{{ 'portalAdmin.notice.intro' | transloco }}</p>
            @switch (store.notice()) {
              @case ('accepted') {
                <p class="state ok">
                  <tui-icon icon="@tui.circle-check" />
                  <span>{{ 'portalAdmin.notice.accepted' | transloco: { v: (s.processorNotice.acceptedVersion! | num), at: (s.processorNotice.acceptedAt | appDate: 'datetime') } }}
                    @if (s.processorNotice.acceptedBy) { <small class="by">{{ 'portalAdmin.notice.acceptedBy' | transloco: { name: s.processorNotice.acceptedBy } }}</small> }</span>
                </p>
              }
              @case ('outdated') {
                <p class="state warn"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'portalAdmin.notice.outdated' | transloco: { v: (s.processorNotice.current | num) } }}</span></p>
              }
              @default {
                <p class="state none"><tui-icon icon="@tui.circle-dashed" /><span>{{ 'portalAdmin.notice.none' | transloco }}</span></p>
              }
            }
            <button tuiButton type="button" appearance="flat" size="s" class="toggle" [iconStart]="showNotice() ? '@tui.chevron-up' : '@tui.chevron-down'"
                    [attr.aria-expanded]="showNotice()" aria-controls="pa-processor-text" (click)="noticeOpen.set(!showNotice())">
              {{ (showNotice() ? 'portalAdmin.notice.hide' : 'portalAdmin.notice.read') | transloco }}</button>
            @if (showNotice()) {
              <ecms-portal-notice-text [notice]="processorNotice" [centerName]="centerName()" textId="pa-processor-text" />
              <p class="meta">
                <span>{{ 'portalAdmin.notice.version' | transloco: { v: (processorNotice.version | num) } }}</span>
                <a [href]="termsUrl()" target="_blank" rel="noopener" class="link">{{ 'portalAdmin.notice.terms' | transloco }}<tui-icon icon="@tui.external-link" /></a>
              </p>
            }
            @if (store.notice() !== 'accepted') {
              @if (isOwner()) {
                <div class="accept-row">
                  <label class="agree">
                    <input tuiCheckbox type="checkbox" [ngModel]="agreed()" (ngModelChange)="agreed.set($event)" [ngModelOptions]="{ standalone: true }"
                           [attr.data-testid]="TID.portalAdmin.agree" />
                    <span>{{ 'portalAdmin.notice.agree' | transloco }}</span>
                  </label>
                  <button tuiButton type="button" appearance="accent" size="m" iconStart="@tui.file-check" [disabled]="!agreed()" [loading]="store.accepting()"
                          (click)="accept()" [attr.data-testid]="TID.portalAdmin.acceptNotice">{{ 'portalAdmin.notice.accept' | transloco }}</button>
                </div>
              } @else {
                <p class="notice muted"><tui-icon icon="@tui.lock" /><span>{{ 'portalAdmin.notice.ownerOnly' | transloco }}</span></p>
              }
            }
          </section>

          <!-- the switch and the portal's link -->
          <section class="block" aria-labelledby="pa-enable-title" [attr.data-testid]="TID.portalAdmin.part('enable')">
            <h3 class="sr-only" id="pa-enable-title">{{ 'portalAdmin.enable.label' | transloco }}</h3>
            <label class="enable" [class.on]="v().enabled" [class.locked]="form.controls.enabled.disabled">
              <input tuiSwitch type="checkbox" formControlName="enabled" [attr.data-testid]="TID.portalAdmin.enable" />
              <span class="enable-text">
                <strong>{{ 'portalAdmin.enable.label' | transloco }}</strong>
                <small>{{ enableHint() | transloco }}</small>
              </span>
            </label>
            <div class="url-row">
              <span class="field-label">{{ 'portalAdmin.url.label' | transloco }}</span>
              <div class="url">
                <a class="url-link" [href]="s.portalUrl" target="_blank" rel="noopener" [attr.data-testid]="TID.portalAdmin.portalUrl">
                  <bdi dir="ltr">{{ s.portalUrl }}</bdi><tui-icon icon="@tui.external-link" />
                </a>
                <ecms-copy-button [value]="s.portalUrl" />
              </div>
              <small class="field-hint">{{ (s.enabled ? 'portalAdmin.url.hint' : 'portalAdmin.url.offHint') | transloco }}</small>
            </div>
          </section>

          <!-- who signs in -->
          <section class="block" aria-labelledby="pa-who-title" [attr.data-testid]="TID.portalAdmin.part('who')">
            <h3 class="block-title" id="pa-who-title"><tui-icon icon="@tui.users-round" />{{ 'portalAdmin.who.title' | transloco }}</h3>
            <p class="block-hint">{{ 'portalAdmin.who.hint' | transloco }}</p>
            <div class="switches">
              <label class="switch">
                <input tuiSwitch type="checkbox" formControlName="allowGuardians" [attr.data-testid]="TID.portalAdmin.field('allowGuardians')" />
                <span class="sw-text">{{ 'portalAdmin.who.allowGuardians' | transloco }}<small>{{ 'portalAdmin.who.allowGuardiansHint' | transloco }}</small></span>
              </label>
              <label class="switch">
                <input tuiSwitch type="checkbox" formControlName="allowStudents" [attr.data-testid]="TID.portalAdmin.field('allowStudents')" />
                <span class="sw-text">{{ 'portalAdmin.who.allowStudents' | transloco }}<small>{{ 'portalAdmin.who.allowStudentsHint' | transloco }}</small></span>
              </label>
            </div>
            @if (noOwn()) {
              <p class="notice warn"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'portalAdmin.who.noneWarning' | transloco }}</span></p>
            }
            <p class="small"><tui-icon icon="@tui.user-round-plus" />{{ 'portalAdmin.who.contactsNote' | transloco }}</p>
            <div class="field">
              <span class="field-label" id="pa-statuses">{{ 'portalAdmin.who.statuses' | transloco }}</span>
              <ecms-check-chips formControlName="allowedStatuses" [options]="statusOptions()" [label]="'portalAdmin.who.statuses' | transloco" />
              @if (has('statuses')) {
                <tui-error [error]="'portalAdmin.who.statusesRequired' | transloco" />
              } @else {
                <small class="field-hint">{{ 'portalAdmin.who.statusesHint' | transloco }}</small>
              }
            </div>
          </section>

          <!-- what shows -->
          <section class="block" aria-labelledby="pa-show-title" [attr.data-testid]="TID.portalAdmin.part('show')">
            <h3 class="block-title" id="pa-show-title"><tui-icon icon="@tui.layout-grid" />{{ 'portalAdmin.show.title' | transloco }}</h3>
            <p class="block-hint">{{ 'portalAdmin.show.hint' | transloco }}</p>
            <div class="switches sections" formGroupName="sections">
              @for (k of sectionKeys; track k) {
                <label class="switch">
                  <input tuiSwitch type="checkbox" [formControlName]="k" [attr.data-testid]="TID.portalAdmin.sectionToggle(k)" />
                  <span class="sw-text">{{ 'portalAdmin.show.sections.' + k | transloco }}</span>
                </label>
              }
            </div>
            <label class="money" [class.on]="v().showMoney">
              <input tuiSwitch type="checkbox" formControlName="showMoney" [attr.data-testid]="TID.portalAdmin.field('showMoney')" />
              <span class="sw-text">
                <span>{{ 'portalAdmin.show.money' | transloco }} @if (!v().showMoney) { <span tuiBadge size="s" appearance="neutral">{{ 'portalAdmin.show.moneyOff' | transloco }}</span> }</span>
                <small>{{ 'portalAdmin.show.moneyHint' | transloco }}</small>
              </span>
            </label>
            <p class="notice warn money-warning" [class.strong]="v().showMoney" role="note" [attr.data-testid]="TID.portalAdmin.moneyWarning">
              <tui-icon icon="@tui.shield-alert" /><span>{{ 'portalAdmin.show.moneyWarning' | transloco }}</span>
            </p>
          </section>

          <!-- the code -->
          <section class="block" aria-labelledby="pa-otp-title" [attr.data-testid]="TID.portalAdmin.part('otp')">
            <h3 class="block-title" id="pa-otp-title"><tui-icon icon="@tui.message-square-lock" />{{ 'portalAdmin.otp.title' | transloco }}</h3>
            <p class="block-hint">{{ 'portalAdmin.otp.hint' | transloco }}</p>
            <label class="switch">
              <input tuiSwitch type="checkbox" formControlName="smsFallback" [attr.data-testid]="TID.portalAdmin.field('smsFallback')" />
              <span class="sw-text">{{ 'portalAdmin.otp.sms' | transloco }}<small>{{ 'portalAdmin.otp.smsHint' | transloco }}</small></span>
            </label>
            <div class="field cap">
              <tui-textfield>
                <label tuiLabel>{{ 'portalAdmin.otp.cap' | transloco }}</label>
                <input tuiInputNumber formControlName="dailyOtpCap" [min]="0" [max]="capMax" [attr.data-testid]="TID.portalAdmin.field('dailyOtpCap')" />
              </tui-textfield>
              @if (has('cap')) {
                <tui-error [error]="'portalAdmin.otp.capInvalid' | transloco: { max: (capMax | num) }" />
              } @else {
                <small class="field-hint">{{ 'portalAdmin.otp.capHint' | transloco: { n: (effectiveCap() | num), platform: (s.platformOtpCap | num) } }}</small>
              }
            </div>
          </section>

          <!-- the privacy notice guardians accept -->
          <section class="block" aria-labelledby="pa-privacy-title">
            <h3 class="block-title" id="pa-privacy-title"><tui-icon icon="@tui.shield-check" />{{ 'portalAdmin.privacy.title' | transloco }}</h3>
            <p class="block-hint">{{ 'portalAdmin.privacy.hint' | transloco }}</p>
            <div class="row">
              <span tuiBadge size="m" appearance="neutral" data-testid="portal-admin-privacy-version">{{ 'portalAdmin.privacy.version' | transloco: { v: (s.privacyNoticeVersion | num) } }}</span>
              <button tuiButton type="button" appearance="flat" size="s" [iconStart]="privacyOpen() ? '@tui.chevron-up' : '@tui.chevron-down'"
                      [attr.aria-expanded]="privacyOpen()" aria-controls="pa-privacy-text" (click)="privacyOpen.set(!privacyOpen())">
                {{ (privacyOpen() ? 'portalAdmin.privacy.hide' : 'portalAdmin.privacy.read') | transloco }}</button>
            </div>
            @if (privacyOpen()) { <ecms-portal-notice-text [notice]="privacyNotice" [centerName]="centerName()" textId="pa-privacy-text" /> }
          </section>

          <!-- every session of the center -->
          <section class="block" aria-labelledby="pa-devices-title" [attr.data-testid]="TID.portalAdmin.part('devices')">
            <h3 class="block-title" id="pa-devices-title"><tui-icon icon="@tui.monitor-smartphone" />{{ 'portalAdmin.devices.title' | transloco }}</h3>
            <p class="block-hint">{{ 'portalAdmin.devices.hint' | transloco }}</p>
            <button tuiButton type="button" appearance="secondary" size="m" iconStart="@tui.log-out" class="end-all" [loading]="store.endingAll()"
                    (click)="endAll()" [attr.data-testid]="TID.portalAdmin.endAll">{{ 'portalAdmin.devices.endAll' | transloco }}</button>
          </section>
        </form>
      }
    </ecms-settings-section>
  `,
  styles: `
    .loading { padding-block: var(--ecms-space-6); }
    .grow { flex: 1; align-self: center; }
    .top { margin-block-end: var(--ecms-space-4); }
    .portal-form { display: flex; flex-direction: column; gap: var(--ecms-space-5); }
    .block { display: flex; flex-direction: column; gap: var(--ecms-space-3); min-inline-size: 0; }
    .block + .block { padding-block-start: var(--ecms-space-5); border-block-start: 1px solid var(--ecms-border); }
    .block-title { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; font: var(--ecms-font-subheading); font-weight: 600;
      tui-icon { font-size: 18px; color: var(--ecms-text-3); } }
    .block-hint { margin: -4px 0 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); line-height: 1.6; }
    .state { display: flex; align-items: flex-start; gap: var(--ecms-space-2); margin: 0; font-weight: 500; line-height: 1.6;
      tui-icon { font-size: 18px; flex: none; margin-block-start: 2px; } }
    .state.ok { color: var(--ecms-ok); }
    .state.warn { color: var(--ecms-warn); }
    .state.none { color: var(--ecms-text-2); }
    .by { display: block; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .toggle { align-self: flex-start; }
    .meta { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--ecms-space-2); margin: 0; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .link { display: inline-flex; align-items: center; gap: 4px; color: var(--ecms-link); text-decoration: none; min-block-size: 32px;
      tui-icon { font-size: 14px; } &:hover { text-decoration: underline; } }
    .accept-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4);
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .agree { flex: 1 1 260px; display: flex; align-items: flex-start; gap: var(--ecms-space-2); cursor: pointer; font-weight: 500; line-height: 1.6;
      input { flex: none; margin-block-start: 3px; } }
    .enable {
      display: flex; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4); cursor: pointer;
      border-radius: var(--ecms-radius-m); border: 1px solid var(--ecms-border); background: var(--ecms-surface);
      transition: background-color var(--ecms-dur) var(--ecms-ease), border-color var(--ecms-dur) var(--ecms-ease);
    }
    .enable.on { background: var(--ecms-ok-bg); border-color: transparent; }
    .enable.locked { cursor: not-allowed; background: var(--ecms-surface-2); }
    .enable-text { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0;
      small { color: var(--ecms-text-2); font: var(--ecms-font-caption); line-height: 1.5; } }
    .url-row { display: flex; flex-direction: column; gap: 4px; }
    .url-row .field-label { margin-block-end: 0; }
    .url { display: flex; align-items: center; gap: var(--ecms-space-2); padding: var(--ecms-space-2) var(--ecms-space-3); border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); min-inline-size: 0; }
    .url-link { flex: 1; min-inline-size: 0; display: inline-flex; align-items: center; gap: 6px; color: var(--ecms-link); text-decoration: none; font-weight: 500;
      overflow-wrap: anywhere; min-block-size: 32px; bdi { min-inline-size: 0; } tui-icon { font-size: 14px; flex: none; } &:hover { text-decoration: underline; } }
    .switches { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ecms-space-3) var(--ecms-space-5); }
    .switches.sections { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .switch { display: flex; align-items: flex-start; gap: var(--ecms-space-2); cursor: pointer; min-block-size: 32px; }
    .sw-text { display: flex; flex-direction: column; gap: 2px; font-weight: 500; min-inline-size: 0;
      small { color: var(--ecms-text-2); font: var(--ecms-font-caption); font-weight: 400; } }
    .money { display: flex; align-items: flex-start; gap: var(--ecms-space-2); cursor: pointer; padding: var(--ecms-space-3) var(--ecms-space-4);
      border-radius: var(--ecms-radius-m); border: 1px solid var(--ecms-border); }
    .money.on { border-color: var(--ecms-warn); }
    .notice { margin: 0; }
    /* the money warning is quiet while the switch is off, a real warning once it is on */
    .money-warning:not(.strong) { background: var(--ecms-surface-2); color: var(--ecms-text-2); }
    .small { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--ecms-text-3); font: var(--ecms-font-caption); tui-icon { font-size: 14px; flex: none; } }
    .cap { max-inline-size: 360px; }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-3); }
    .end-all { align-self: flex-start; }
    @media (max-width: 719.98px) {
      .switches, .switches.sections { grid-template-columns: minmax(0, 1fr); }
    }
    @media (max-width: 599.98px) {
      .accept-row button { inline-size: 100%; }
      .end-all { inline-size: 100%; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalSection {
  protected readonly TID = TID;
  protected readonly store = inject(PortalSettingsStore);
  private auth = inject(AuthService);
  private app = inject(AppContext);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);

  protected readonly processorNotice = PORTAL_PROCESSOR_NOTICE;
  protected readonly privacyNotice = PORTAL_PRIVACY_NOTICE;
  protected readonly sectionKeys = PORTAL_SECTIONS;
  protected readonly capMax = PORTAL_LIMITS.dailyOtpCapMax;
  protected readonly settings = this.store.settings;

  readonly form = inject(NonNullableFormBuilder).group({
    enabled: [false],
    allowGuardians: [true],
    allowStudents: [true],
    allowedStatuses: [['active'] as PortalStudentStatus[], [Validators.required]],
    sections: sectionsGroup(inject(NonNullableFormBuilder)),
    showMoney: [false],
    smsFallback: [false],
    dailyOtpCap: [PORTAL_LIMITS.dailyOtpCapDefault as number | null, [Validators.required, Validators.min(0), Validators.max(PORTAL_LIMITS.dailyOtpCapMax)]],
  });
  /** the form's whole value (disabled controls included), as a signal */
  protected readonly v = toSignal(this.form.valueChanges.pipe(startWith(null), map(() => this.formValue())), { requireSync: true });

  protected readonly noticeOpen = signal<boolean | null>(null);
  /** the notice's text: open while it still has to be accepted, folded once accepted (until asked) */
  protected readonly showNotice = computed(() => this.noticeOpen() ?? this.store.notice() !== 'accepted');
  protected readonly privacyOpen = signal(false);
  protected readonly agreed = signal(false);
  protected readonly isOwner = computed(() => this.auth.user()?.isOwner === true);
  protected readonly centerName = computed(() => this.i18n.l(this.app.displayName()));
  protected readonly termsUrl = computed(() => platformUrl(this.app.platformHost(), PORTAL_TERMS_PATH));
  protected readonly statusOptions = computed<CheckChipOption<PortalStudentStatus>[]>(() => {
    this.i18n.lang();
    return PORTAL_STUDENT_STATUSES.map((k) => ({
      value: k, label: this.i18n.l(STUDENT_STATUS.find((o) => o.value === k)?.label) || k, testId: TID.portalAdmin.field(`status-${k}`),
    }));
  });
  protected readonly dirty = computed(() => {
    const s = this.settings();
    return !!s && Object.keys(settingsWrite(this.v(), s)).length > 0;
  });
  private readonly submitted = signal(false);
  protected readonly problems = computed(() => (this.submitted() || this.dirty() ? settingsProblems(this.v()) : []));
  protected readonly noOwn = computed(() => noOwnNumbers(this.v()));
  protected readonly effectiveCap = computed(() => {
    const s = this.settings();
    return s ? effectiveOtpCap(this.v(), s) : 0;
  });
  protected readonly enableHint = computed(() => {
    if (this.form.controls.enabled.disabled || (!this.store.canEnable() && !this.v().enabled)) return 'portalAdmin.enable.needsNotice';
    return this.v().enabled ? 'portalAdmin.enable.on' : 'portalAdmin.enable.off';
  });

  constructor() {
    void this.load();
    // the switch can be turned ON only once the current notice is accepted (an enabled portal can always be turned off)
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

  private formValue(): PortalSettingsForm {
    return this.form.getRawValue() as PortalSettingsForm;
  }

  protected has(p: 'statuses' | 'cap'): boolean {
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

  private reset(s: PortalSettingsDto | null = this.settings()): void {
    if (!s) return;
    this.form.reset(settingsForm(s) as never);
    this.submitted.set(false);
  }

  discard(): void {
    this.reset();
  }

  async accept(): Promise<void> {
    if (!this.agreed()) return;
    try {
      const next = await this.store.acceptNotice();
      if (!next) return;
      this.agreed.set(false);
      this.noticeOpen.set(null);
      // keep what is being edited; the switch unlocks by itself (the effect above)
      this.toast.success(this.i18n.t('portalAdmin.notice.acceptedToast'));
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
      this.toast.error(null, 'portalAdmin.section.invalid');
      return;
    }
    if (f.enabled !== s.enabled) {
      const on = f.enabled;
      const ok = await this.confirm.ask({
        title: this.i18n.t(on ? 'portalAdmin.enable.confirmOnTitle' : 'portalAdmin.enable.confirmOffTitle'),
        message: this.i18n.t(on ? 'portalAdmin.enable.confirmOnMessage' : 'portalAdmin.enable.confirmOffMessage'),
        confirmText: this.i18n.t(on ? 'portalAdmin.enable.confirmOn' : 'portalAdmin.enable.confirmOff'),
        icon: on ? 'smartphone' : 'power-off', danger: !on, confirmTestId: 'portal-admin-confirm-enable',
      });
      if (!ok) return;
    }
    try {
      const out = await this.store.save(f);
      if (out === 'saved') {
        this.reset();
        this.toast.success(this.i18n.t('portalAdmin.section.saved'));
      } else if (out === 'notice_required') {
        this.toast.error(null, 'portalAdmin.section.noticeRequired');
      } else if (out === 'unchanged') {
        this.form.markAsPristine();
      }
    } catch (e) {
      this.toast.error(e);
    }
  }

  async endAll(): Promise<void> {
    const ok = await this.confirm.ask({
      title: this.i18n.t('portalAdmin.devices.confirmTitle'),
      message: this.i18n.t('portalAdmin.devices.confirmMessage'),
      confirmText: this.i18n.t('portalAdmin.devices.endAll'), danger: true, icon: 'log-out', confirmTestId: 'portal-admin-end-all-ok',
    });
    if (!ok) return;
    try {
      await this.store.endAll();
      this.toast.success(this.i18n.t('portalAdmin.devices.done'));
    } catch (e) {
      this.toast.error(e);
    }
  }
}
