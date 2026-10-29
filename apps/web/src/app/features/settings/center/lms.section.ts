import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { TranslocoPipe, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiChevron, TuiPassword, TuiSegmented, TuiSelect, TuiStatus, TuiSwitch } from '@taiga-ui/kit';
import { firstValueFrom, map, startWith } from 'rxjs';
import {
  LMS_ENVIRONMENTS, LMS_ENVIRONMENT_LABELS, LMS_ERRORS, LMS_LIMITS, TID, cairoToday, firstOfMonth, shiftMonth,
  type ApiError, type LmsEnvironment, type LmsErrorCode, type LmsInstance, type LmsSettingsDto, type LmsSettingsUpdate, type LmsTestResult,
} from '@ecms/shared';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { formState } from '../../../core/forms/form-state';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { LmsApi } from '../../lms/lms-api';
import { LmsStatusService } from '../../lms/lms-status.service';
import { SettingsSection } from './settings-section';

const buildForm = (fb: NonNullableFormBuilder) =>
  fb.group({
    /** empty = keep the saved key */
    publicKey: ['', [Validators.maxLength(LMS_LIMITS.publicKeyMax)]],
    /** write-only: never prefilled; empty = keep the saved secret */
    secret: ['', [Validators.minLength(LMS_LIMITS.secretMin), Validators.maxLength(LMS_LIMITS.secretMax)]],
    environment: fb.control<LmsEnvironment>('test'),
    instanceId: fb.control<number | null>(null),
    enabled: [false],
    /** 'YYYY-MM-01' or null (the server uses the month of the first enable) */
    syncFromMonth: fb.control<string | null>(null),
  });
type LmsForm = ReturnType<typeof buildForm>;

/** Months offered for «المزامنة ابتداءً من شهر»: a year back to a year ahead (plus the saved one when outside). */
function syncMonths(saved: string | null, today = cairoToday()): string[] {
  const now = firstOfMonth(today)!;
  const list = Array.from({ length: 25 }, (_, i) => shiftMonth(now, i - 12));
  if (saved && !list.includes(saved)) list.push(saved);
  return list.sort();
}

/**
 * /settings/center/lms «المنصة التعليمية» (lms:manage): the LMS developer keys (the secret is write-only: «تغيير المفتاح
 * السري» when one is saved, never prefilled), the environment (switching to the billable production environment asks
 * first and sends `confirmProduction`), «اختبار الاتصال» → the account's instances («الموقع التعليمي»), the enable
 * switch and «المزامنة ابتداءً من شهر». The values live in their own table (API.lms.settings), not in center settings.
 */
@Component({
  selector: 'ecms-lms-section',
  imports: [
    ReactiveFormsModule, RouterLink, TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiChevron, TuiDataList, TuiDropdown, TuiError,
    TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiPassword, TuiSegmented, TuiSelect, TuiStatus, TuiSwitch, TuiTextfield, SettingsSection,
    ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('lms')],
  template: `
    <ecms-settings-section icon="monitor-play" [title]="'settings.center.sections.lms' | transloco" [hint]="'settings.center.hints.lms' | transloco"
                           [dirty]="state.dirty()" [saving]="saving()" [saveTestId]="TID.lms.settings.save" (save)="save()" (discard)="discard()"
                           [attr.data-testid]="TID.lms.settings.section">
      @if (settings(); as s) {
        <span sectionActions class="head-badges">
          <span tuiBadge tuiStatus size="m" [appearance]="s.enabled ? (s.paused ? 'warning' : 'positive') : 'neutral'">
            {{ (s.enabled ? (s.paused ? 'lms.settings.state.paused' : 'lms.settings.state.on') : 'lms.settings.state.off') | transloco }}
          </span>
        </span>
      }

      @if (loading() && !settings()) {
        <tui-loader size="m" class="loading" />
      } @else if (loadFailed()) {
        <div class="notice bad">
          <tui-icon icon="@tui.cloud-off" />
          <span class="grow">{{ 'errors.generic' | transloco }}</span>
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.refresh-cw" (click)="load()">{{ 'common.retry' | transloco }}</button>
        </div>
      } @else if (settings(); as s) {
        <div class="notices">
          @if (!s.serverKeyReady) {
            <div class="notice bad" role="alert" [attr.data-testid]="TID.lms.settings.serverKeyNotice">
              <tui-icon icon="@tui.key-round" /><span>{{ 'lms.settings.serverKey' | transloco }}</span>
            </div>
          }
          @if (s.paused) {
            <div class="notice warn" role="status" [attr.data-testid]="TID.lms.settings.pausedNotice">
              <tui-icon icon="@tui.circle-pause" />
              <span>
                <strong>{{ 'lms.settings.paused' | transloco }}</strong>
                {{ pausedReason() }}
                @if (s.pausedAt) { <span class="since">{{ 'lms.settings.pausedSince' | transloco: { when: (s.pausedAt | appDate: 'datetime') } }}</span> }
                <!-- an unreadable secret says what to do itself (and under the secret field) -->
                @if (s.pausedReason !== 'lms_secret_unreadable') { <span class="block">{{ 'lms.settings.pausedHint' | transloco }}</span> }
              </span>
            </div>
          }
        </div>

        <form class="lms-form" [formGroup]="form" (ngSubmit)="save()">
          <!-- keys -->
          <section class="block" aria-labelledby="lms-keys-title" [attr.data-testid]="TID.lms.settings.keys">
            <h3 id="lms-keys-title" class="block-title"><tui-icon icon="@tui.key-round" />{{ 'lms.settings.credentials' | transloco }}</h3>
            <p class="block-hint">{{ 'lms.settings.credentialsHint' | transloco }}</p>
            <div class="form-grid">
              <div class="field">
                <tui-textfield>
                  <label tuiLabel for="lms-public-key">{{ 'lms.settings.publicKey' | transloco }}</label>
                  <input tuiInput id="lms-public-key" formControlName="publicKey" dir="ltr" class="ltr mono" autocomplete="off" spellcheck="false"
                         [attr.maxlength]="limits.publicKeyMax" [attr.data-testid]="TID.lms.settings.publicKey" />
                </tui-textfield>
                <tui-error formControlName="publicKey" />
                @if (s.publicKeyHint) {
                  <small class="field-hint">{{ 'lms.settings.publicKeySaved' | transloco }} <bdi dir="ltr" class="mono">{{ s.publicKeyHint }}</bdi></small>
                } @else {
                  <small class="field-hint">{{ 'lms.settings.publicKeyHint' | transloco }}</small>
                }
              </div>

              <div class="field">
                @if (!s.hasSecret || changingSecret()) {
                  <tui-textfield>
                    <label tuiLabel for="lms-secret">{{ (s.hasSecret ? 'lms.settings.newSecret' : 'lms.settings.secret') | transloco }}</label>
                    <input #secretInput tuiInput id="lms-secret" type="password" formControlName="secret" dir="ltr" class="ltr mono"
                           autocomplete="new-password" spellcheck="false" [attr.maxlength]="limits.secretMax" [attr.data-testid]="TID.lms.settings.secret" />
                    <tui-icon tuiPassword />
                  </tui-textfield>
                  <tui-error formControlName="secret" />
                  @if (s.pausedReason === 'lms_secret_unreadable') {
                    <small class="field-hint unreadable" role="alert"><tui-icon icon="@tui.key-round" />{{ 'lms.settings.secretUnreadable' | transloco }}</small>
                  } @else if (s.hasSecret) {
                    <button tuiButton type="button" appearance="flat" size="xs" class="keep" (click)="keepSecret()">{{ 'lms.settings.keepSecret' | transloco }}</button>
                  } @else {
                    <small class="field-hint">{{ 'lms.settings.secretHint' | transloco }}</small>
                  }
                } @else {
                  <span class="field-label">{{ 'lms.settings.secret' | transloco }}</span>
                  <div class="secret-saved">
                    <tui-icon icon="@tui.lock-keyhole" class="lock" />
                    <span class="grow">
                      {{ 'lms.settings.secretSaved' | transloco }}
                      @if (s.secretUpdatedAt) { <small class="when">{{ 'lms.settings.secretUpdated' | transloco: { when: (s.secretUpdatedAt | appDate: 'datetime') } }}</small> }
                    </span>
                    <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.pencil" (click)="changeSecret()"
                            [attr.data-testid]="TID.lms.settings.changeSecret">{{ 'lms.settings.changeSecret' | transloco }}</button>
                  </div>
                }
              </div>

              <div class="field span-2">
                <span class="field-label" id="lms-env-label">{{ 'lms.settings.environment' | transloco }}</span>
                <tui-segmented class="env" aria-labelledby="lms-env-label" [attr.data-testid]="TID.lms.settings.environments">
                  @for (e of environments; track e) {
                    <label>
                      <input type="radio" formControlName="environment" [value]="e" [attr.data-testid]="TID.lms.settings.environment(e)" />
                      <tui-icon [icon]="e === 'test' ? '@tui.flask-conical' : '@tui.rocket'" class="env-ico" />{{ envLabels[e].short | l }}
                    </label>
                  }
                </tui-segmented>
                <small class="field-hint env-hint" [class.prod]="env() === 'production'">{{ 'lms.settings.envHint.' + env() | transloco }}</small>
              </div>
            </div>
          </section>

          <!-- connection -->
          <section class="block" aria-labelledby="lms-conn-title">
            <h3 id="lms-conn-title" class="block-title"><tui-icon icon="@tui.plug-zap" />{{ 'lms.settings.connection' | transloco }}</h3>
            <div class="test-row">
              <button tuiButton type="button" appearance="secondary" iconStart="@tui.plug-zap" [loading]="testing()" (click)="test()"
                      [disabled]="!canTest()" [attr.data-testid]="TID.lms.settings.test">{{ 'lms.settings.test' | transloco }}</button>
              @if (testResult(); as r) {
                <div class="test-result" [class.ok]="r.ok" [class.bad]="!r.ok" role="status" [attr.data-testid]="TID.lms.settings.testResult">
                  <tui-icon [icon]="r.ok ? '@tui.circle-check' : '@tui.circle-alert'" />
                  <span>
                    @if (r.ok) { {{ 'lms.settings.testOk' | transloco: { count: (r.instances.length | num) } }} }
                    @else { {{ r.message | l }} }
                  </span>
                </div>
              } @else if (s.lastTestAt) {
                <span class="last-test" [class.bad]="s.lastTestOk === false">
                  <tui-icon [icon]="s.lastTestOk ? '@tui.circle-check' : '@tui.circle-alert'" />
                  {{ (s.lastTestOk ? 'lms.settings.lastTestOk' : 'lms.settings.lastTestFail') | transloco: { when: (s.lastTestAt | appDate: 'datetime') } }}
                </span>
              } @else if (!canTest()) {
                <span class="last-test">{{ 'lms.settings.testNeeds' | transloco }}</span>
              }
            </div>

            <div class="form-grid">
              <div class="field">
                <tui-textfield tuiChevron [stringify]="instanceLabel">
                  <label tuiLabel>{{ 'lms.settings.instance' | transloco }}</label>
                  <input tuiSelect formControlName="instanceId" [attr.data-testid]="TID.lms.settings.instance" />
                  <tui-data-list *tuiDropdown>
                    @for (i of instances(); track i.id) {
                      <button tuiOption type="button" [value]="i.id">{{ i.name }} <bdi dir="ltr" class="inst-id">#{{ i.id }}</bdi></button>
                    } @empty {
                      <span class="empty-opt">{{ 'lms.settings.instanceEmpty' | transloco }}</span>
                    }
                  </tui-data-list>
                </tui-textfield>
                <small class="field-hint">{{ 'lms.settings.instanceHint' | transloco }}</small>
              </div>
              <div class="field">
                <tui-textfield tuiChevron [stringify]="monthLabel">
                  <label tuiLabel>{{ 'lms.settings.syncFrom' | transloco }}</label>
                  <input tuiSelect formControlName="syncFromMonth" [placeholder]="'lms.settings.syncFromDefault' | transloco"
                         [attr.data-testid]="TID.lms.settings.syncFrom" />
                  <tui-data-list *tuiDropdown>
                    @for (m of months(); track m) { <button tuiOption type="button" [value]="m">{{ monthLabel(m) }}</button> }
                  </tui-data-list>
                </tui-textfield>
                <small class="field-hint">{{ 'lms.settings.syncFromHint' | transloco }}</small>
              </div>
            </div>

            <label class="enable" [class.on]="form.controls.enabled.value">
              <input tuiSwitch type="checkbox" formControlName="enabled" [attr.data-testid]="TID.lms.settings.enabled" />
              <span class="enable-text">
                <strong>{{ 'lms.settings.enabled' | transloco }}</strong>
                <small>{{ (canEnable() ? 'lms.settings.enabledHint' : 'lms.settings.enableNeeds') | transloco }}</small>
              </span>
            </label>
          </section>

          @if (s.instanceId) {
            <a class="mapping-link" routerLink="/lms/courses" [attr.data-testid]="TID.lms.settings.mappingLink">
              <span class="ml-ico" aria-hidden="true"><tui-icon icon="@tui.link-2" /></span>
              <span class="ml-text">
                <strong>{{ 'lms.settings.mappingLink' | transloco }}</strong>
                <small>{{ 'lms.settings.mappingLinkHint' | transloco }}</small>
              </span>
              <tui-icon icon="@tui.chevron-right" class="ml-go rtl-flip" />
            </a>
          }
        </form>
      }
    </ecms-settings-section>
  `,
  styles: `
    .loading { padding-block: var(--ecms-space-6); }
    .grow { flex: 1; align-self: center; }
    .head-badges { display: inline-flex; gap: var(--ecms-space-2); }
    .notices { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .notices:not(:empty) { margin-block-end: var(--ecms-space-4); }
    .notice .block { display: block; color: var(--ecms-text-2); font: var(--ecms-font-caption); margin-block-start: 2px; }
    .notice .since { color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .lms-form { display: flex; flex-direction: column; gap: var(--ecms-space-5); }
    .block { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .block + .block { padding-block-start: var(--ecms-space-5); border-block-start: 1px solid var(--ecms-border); }
    .block-title { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; font: var(--ecms-font-subheading); font-weight: 600;
      tui-icon { font-size: 18px; color: var(--ecms-text-3); } }
    .block-hint { margin: -4px 0 0; color: var(--ecms-text-2); font: var(--ecms-font-caption); }
    .mono { font-family: ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace; font-size: 13px; }
    .keep { align-self: flex-start; }
    .unreadable { display: flex; align-items: center; gap: 4px; color: var(--ecms-bad); tui-icon { font-size: 14px; } }
    .secret-saved {
      display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2) var(--ecms-space-3); padding: 10px 12px; min-block-size: 56px;
      box-sizing: border-box;
      .grow { flex: 1 1 200px; }
      border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); border: 1px solid var(--ecms-border); color: var(--ecms-text-2);
      .lock { font-size: 18px; color: var(--ecms-ok); flex: none; }
      .when { display: block; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    }
    .env { align-self: flex-start; }
    .env-ico { font-size: 16px; margin-inline-end: 6px; }
    .env-hint.prod { color: var(--ecms-warn); }
    .test-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-3); }
    .test-result, .last-test { display: inline-flex; align-items: center; gap: 6px; font: var(--ecms-font-label); font-weight: 400; color: var(--ecms-text-2);
      tui-icon { font-size: 18px; flex: none; } }
    .test-result.ok { color: var(--ecms-ok); }
    .test-result.bad, .last-test.bad { color: var(--ecms-bad); }
    .last-test tui-icon { color: var(--ecms-ok); }
    .last-test.bad tui-icon { color: var(--ecms-bad); }
    .inst-id { margin-inline-start: auto; color: var(--ecms-text-3); font-size: 12px; }
    .empty-opt { display: block; padding: 8px 12px; color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .enable {
      display: flex; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4); cursor: pointer;
      border-radius: var(--ecms-radius-m); border: 1px solid var(--ecms-border); background: var(--ecms-surface);
      transition: background-color var(--ecms-dur) var(--ecms-ease), border-color var(--ecms-dur) var(--ecms-ease);
    }
    .enable.on { background: var(--ecms-ok-bg); border-color: transparent; }
    .enable-text { display: flex; flex-direction: column; gap: 2px; min-inline-size: 0;
      small { color: var(--ecms-text-2); font: var(--ecms-font-caption); } }
    .mapping-link {
      display: flex; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-3) var(--ecms-space-4); text-decoration: none;
      color: var(--ecms-text); border-radius: var(--ecms-radius-m); border: 1px solid var(--ecms-border);
      transition: background-color var(--ecms-dur) var(--ecms-ease);
      &:hover { background: var(--ecms-surface-2); }
      &:focus-visible { outline: 2px solid var(--ecms-focus); outline-offset: 2px; }
    }
    .ml-ico { display: grid; place-items: center; flex: none; inline-size: 36px; block-size: 36px; border-radius: var(--ecms-radius-m);
      background: var(--ecms-surface-2); tui-icon { font-size: 18px; } }
    .ml-text { flex: 1; display: flex; flex-direction: column; gap: 2px; min-inline-size: 0;
      small { color: var(--ecms-text-2); font: var(--ecms-font-caption); } }
    .ml-go { color: var(--ecms-text-3); font-size: 18px; }
    @media (max-width: 599.98px) {
      .secret-saved button { inline-size: 100%; }
      .test-row > button { inline-size: 100%; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LmsSection {
  protected readonly TID = TID;
  protected readonly limits = LMS_LIMITS;
  protected readonly environments = LMS_ENVIRONMENTS;
  protected readonly envLabels = LMS_ENVIRONMENT_LABELS;
  private api = inject(LmsApi);
  private lms = inject(LmsStatusService);
  private toast = inject(Toast);
  private confirm = inject(ConfirmService);
  private i18n = inject(I18nService);
  private injector = inject(Injector);
  private destroyRef = inject(DestroyRef);
  private secretInput = viewChild<ElementRef<HTMLInputElement>>('secretInput');

  readonly form: LmsForm = buildForm(inject(NonNullableFormBuilder));
  readonly state = formState(this.form);
  readonly settings = signal<LmsSettingsDto | null>(null);
  readonly loading = signal(false);
  readonly loadFailed = signal(false);
  readonly saving = signal(false);
  readonly testing = signal(false);
  readonly testResult = signal<LmsTestResult | null>(null);
  readonly changingSecret = signal(false);

  private readonly values = toSignal(this.form.valueChanges.pipe(startWith(null), map(() => this.form.getRawValue())), { requireSync: true });
  readonly env = computed(() => this.values().environment);
  /** the instances to choose from: the last successful test's, else the saved one */
  readonly instances = computed<LmsInstance[]>(() => {
    const r = this.testResult();
    if (r?.ok && r.environment === this.env()) return r.instances;
    const s = this.settings();
    return s?.instanceId && s.environment === this.env() ? [{ id: s.instanceId, name: s.instanceName ?? `#${s.instanceId}` }] : [];
  });
  readonly months = computed(() => syncMonths(this.settings()?.syncFromMonth ?? null));
  /** keys are available (saved or typed) */
  readonly hasKeys = computed(() => {
    const s = this.settings();
    const v = this.values();
    return (!!s?.publicKeyHint || !!v.publicKey.trim()) && (!!s?.hasSecret || !!v.secret);
  });
  readonly canTest = computed(() => this.hasKeys() && !this.testing());
  readonly canEnable = computed(() => this.hasKeys() && this.values().instanceId != null);
  readonly pausedReason = computed(() => {
    const code = this.settings()?.pausedReason as LmsErrorCode | null | undefined;
    return code && LMS_ERRORS[code] ? this.i18n.l(LMS_ERRORS[code].message) : '';
  });

  readonly instanceLabel = (id: number | null): string => {
    if (id == null) return '';
    return this.instances().find((i) => i.id === id)?.name ?? (this.settings()?.instanceId === id ? (this.settings()?.instanceName ?? `#${id}`) : `#${id}`);
  };
  readonly monthLabel = (m: string | null): string =>
    m ? new Intl.DateTimeFormat(this.i18n.locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m.slice(0, 10)}T12:00:00Z`)) : '';

  /** the environment shown before the last change (to put it back when the production switch is declined) */
  private prevEnv: LmsEnvironment = 'test';

  constructor() {
    void this.load();
    this.form.controls.environment.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((e) => void this.onEnvironment(e));
    // enabling needs an instance: the switch is off and disabled until one is chosen (a disabled control keeps the form valid)
    this.form.controls.instanceId.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.syncEnableControl());
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.loadFailed.set(false);
    try {
      this.apply(await firstValueFrom(this.api.settings()));
    } catch (e) {
      this.loadFailed.set(true);
      this.toast.error(e);
    } finally {
      this.loading.set(false);
    }
  }

  private apply(s: LmsSettingsDto): void {
    this.settings.set(s);
    // a saved secret that no longer opens must be typed again: show its field right away
    this.changingSecret.set(s.pausedReason === 'lms_secret_unreadable');
    this.prevEnv = s.environment;
    this.form.reset(
      { publicKey: '', secret: '', environment: s.environment, instanceId: s.instanceId, enabled: s.enabled, syncFromMonth: s.syncFromMonth },
      { emitEvent: false },
    );
    this.syncEnableControl();
    this.form.markAsPristine();
    // reset() with emitEvent false: let formState / values() see the new value
    this.form.updateValueAndValidity();
  }

  private syncEnableControl(): void {
    const ctrl = this.form.controls.enabled;
    if (this.form.controls.instanceId.value == null) {
      if (ctrl.value) ctrl.setValue(false);
      if (ctrl.enabled) ctrl.disable({ emitEvent: false });
    } else if (ctrl.disabled) ctrl.enable({ emitEvent: false });
    this.form.updateValueAndValidity({ emitEvent: true });
  }

  /**
   * The environment changed: switching to production asks first (every subscription there is billed). Instances
   * belong to one environment, so the instance (and the enable switch) is cleared, or put back when returning to the
   * saved environment.
   */
  private async onEnvironment(next: LmsEnvironment): Promise<void> {
    const prev = this.prevEnv;
    if (next === prev) return;
    const saved = this.settings();
    if (next === 'production' && saved?.environment !== 'production') {
      const ok = await this.askProduction();
      if (!ok) {
        this.form.controls.environment.setValue(prev, { emitEvent: false });
        this.form.updateValueAndValidity();
        return;
      }
    }
    this.prevEnv = next;
    this.testResult.set(null);
    const back = saved && next === saved.environment;
    this.form.controls.instanceId.setValue(back ? saved.instanceId : null);
    this.form.controls.enabled.setValue(back ? saved.enabled : false);
    this.syncEnableControl();
  }

  changeSecret(): void {
    this.changingSecret.set(true);
    afterNextRender(() => this.secretInput()?.nativeElement.focus(), { injector: this.injector });
  }

  keepSecret(): void {
    this.form.controls.secret.reset('');
    this.changingSecret.set(false);
  }

  /** get_instances with what is on screen (typed keys, else the saved ones). An LMS refusal is a normal answer. */
  async test(): Promise<void> {
    if (!this.canTest()) return;
    const v = this.form.getRawValue();
    this.testing.set(true);
    try {
      const r = await firstValueFrom(
        this.api.testConnection({
          ...(v.publicKey.trim() ? { publicKey: v.publicKey.trim() } : {}),
          ...(v.secret ? { secret: v.secret } : {}),
          environment: v.environment,
        }),
      );
      this.testResult.set(r);
      // one instance and none chosen yet: choose it
      if (r.ok && r.instances.length === 1 && this.form.controls.instanceId.value == null) {
        this.form.controls.instanceId.setValue(r.instances[0]!.id);
        this.form.controls.instanceId.markAsDirty();
      }
      // a test of the saved credentials refreshes lastTest* (and may un-pause) on the server
      if (!v.publicKey.trim() && !v.secret && v.environment === this.settings()?.environment) void this.refreshSaved();
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.testing.set(false);
    }
  }

  /** Re-read the saved settings without touching what is being edited. */
  private async refreshSaved(): Promise<void> {
    try {
      const s = await firstValueFrom(this.api.settings());
      this.settings.set(s);
      void this.lms.reload();
    } catch {
      /* the next load shows it */
    }
  }

  async save(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const s = this.settings();
    if (!s) return;
    const body = this.patch(s);
    if (!Object.keys(body).length) {
      this.form.markAsPristine();
      return;
    }
    this.saving.set(true);
    try {
      const saved = await this.put(body);
      if (!saved) return;
      this.apply(saved);
      this.testResult.set(null);
      void this.lms.reload();
      this.toast.success(this.i18n.t('lms.settings.saved'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.saving.set(false);
    }
  }

  /**
   * PUT, asking when the server wants a confirmation and sending again with it:
   * - 409 lms_confirm_production: the switch to the billable environment was not confirmed yet;
   * - 409 lms_pending_revocations (details.count): the current scope still owes the LMS removals / suspensions that the
   *   new environment / instance will never run.
   * Resolves to null when a confirmation is declined.
   */
  private async put(body: LmsSettingsUpdate): Promise<LmsSettingsDto | null> {
    for (;;) {
      try {
        return await firstValueFrom(this.api.saveSettings(body));
      } catch (e) {
        const err = (e as { error?: ApiError })?.error;
        if (err?.code === 'lms_confirm_production' && !body.confirmProduction) {
          if (!(await this.askProduction())) return null;
          body = { ...body, confirmProduction: true };
        } else if (err?.code === 'lms_pending_revocations' && !body.confirmPendingRevocations) {
          const count = Number(err.details?.['count'] ?? 0);
          const ok = await this.confirm.ask({
            title: this.i18n.t('lms.settings.pendingRevocations.title'),
            message: this.i18n.t('lms.settings.pendingRevocations.message', { count }),
            confirmText: this.i18n.t('lms.settings.pendingRevocations.confirm'),
            danger: true,
          });
          if (!ok) return null;
          body = { ...body, confirmPendingRevocations: true };
        } else throw e;
      }
    }
  }

  private askProduction(): Promise<boolean> {
    return this.confirm.ask({
      title: this.i18n.t('lms.settings.confirmProduction.title'),
      message: this.i18n.t('lms.settings.confirmProduction.message'),
      confirmText: this.i18n.t('lms.settings.confirmProduction.confirm'),
      icon: 'rocket',
      confirmTestId: TID.lms.settings.confirmProduction,
    });
  }

  /** Only what changed: typed keys, environment (+ its confirmation), instance, enable, first month. */
  private patch(s: LmsSettingsDto): LmsSettingsUpdate {
    const v = this.form.getRawValue();
    const body: LmsSettingsUpdate = {};
    if (v.publicKey.trim()) body.publicKey = v.publicKey.trim();
    if (v.secret) body.secret = v.secret;
    if (v.environment !== s.environment) {
      body.environment = v.environment;
      if (v.environment === 'production') body.confirmProduction = true;
    }
    if (body.environment || v.instanceId !== s.instanceId) body.instanceId = v.instanceId;
    const enabled = v.instanceId == null ? false : v.enabled;
    if (enabled !== s.enabled) body.enabled = enabled;
    if (v.syncFromMonth !== s.syncFromMonth) body.syncFromMonth = v.syncFromMonth;
    return body;
  }

  discard(): void {
    const s = this.settings();
    this.testResult.set(null);
    if (s) this.apply(s);
  }
}
