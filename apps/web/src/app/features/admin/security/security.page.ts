import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, afterNextRender, computed, inject, signal } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslocoPipe } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiSkeleton, TuiStatus } from '@taiga-ui/kit';
import type { PlatformTotpSetupResponse, PlatformTotpStatus } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { CopyButton } from '../../../core/ui/copy-button';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { LabelFor } from '../../../engine/form/label-for';
import { cleanTotpInput, isTotpCode } from '../../auth/totp-input';
import { ADMIN_TID } from '../admin-tid';
import { SECURITY_SCOPE, SecurityApi } from './security-api';
import { TotpProveDialog, TotpRecoveryCodes, type TotpProveMode, type TotpProveResult } from './totp-dialogs';
import { groupKey, totpQr } from './totp-qr';

/** What the page shows: the state, the enrolment (QR + key + first code), or recovery codes shown once. */
type Phase = 'view' | 'enrol' | 'codes';

/**
 * OWNER: A4. /admin/security «الأمان» — two-step verification of the signed-in platform member (every role; mandatory
 * for owner and accounting before billing goes live: the readiness item `totp_enrolled`):
 *  - off: what it is, «إعداد التحقق بخطوتين» → the QR (drawn in the browser) and the key to type by hand, the first
 *    six-digit code → on, and the 10 recovery codes ONCE (copy, download, «تم حفظ الرموز»);
 *  - on: recovery codes left, «إنشاء رموز استرداد جديدة» (a current code), «إيقاف التحقق بخطوتين» (password + code; the
 *    server refuses it for a required role while billing is live), and for an owner «تغيير الجهاز» (their own reset
 *    with a code or a recovery code, then the new setup at once). An accounting member asks an owner to reset it.
 */
@Component({
  selector: 'ecms-security-page',
  imports: [
    ReactiveFormsModule, TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiSkeleton, TuiStatus,
    TuiTextfield, CopyButton, PageHeader, EmptyState, TotpRecoveryCodes,
  ],
  providers: [SECURITY_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="page narrow enter">
      <ecms-page-header [title]="'security.title' | transloco" [subtitle]="'security.subtitle' | transloco" icon="shield-check" />

      <section class="card sec" aria-labelledby="totp-heading">
        <header class="sec-head">
          <span class="sec-ico" [class.on]="status()?.enabled" aria-hidden="true"><tui-icon [icon]="status()?.enabled ? '@tui.shield-check' : '@tui.shield'" /></span>
          <h2 id="totp-heading" class="sec-title">{{ 'security.heading' | transloco }}</h2>
          @if (status(); as s) {
            @if (s.enabled) { <span tuiBadge tuiStatus appearance="positive" size="m" data-testid="admin-totp-state">{{ 'security.on' | transloco }}</span> }
            @else { <span tuiBadge tuiStatus appearance="neutral" size="m" data-testid="admin-totp-state">{{ 'security.off' | transloco }}</span> }
          }
        </header>

        @if (loading() && !status()) {
          <div class="sk-list">@for (i of [0, 1]; track i) { <span class="sk" [tuiSkeleton]="true"></span> }</div>
        } @else if (failed()) {
          <ecms-empty-state icon="cloud-off" [title]="'security.loadError' | transloco" message="">
            <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" (click)="load()">{{ 'common.retry' | transloco }}</button>
          </ecms-empty-state>
        } @else if (status(); as s) {
          @switch (phase()) {
            @case ('enrol') {
              @if (setup(); as st) {
                <div class="enrol">
                  <ol class="steps">
                    <li>
                      <p class="step-title">{{ 'security.scan' | transloco }}</p>
                      <div class="qr-row">
                        <img class="qr" [src]="qr()" width="200" height="200" [alt]="'security.qrAlt' | transloco" data-testid="admin-totp-qr" />
                        <div class="manual">
                          <p class="muted">{{ 'security.manual' | transloco }}</p>
                          <div class="key">
                            <bdi dir="ltr" class="mono" data-testid="admin-totp-secret">{{ grouped() }}</bdi>
                            <ecms-copy-button [value]="st.secret" testId="admin-totp-secret-copy" />
                          </div>
                          <p class="muted small">{{ 'security.apps' | transloco }}</p>
                        </div>
                      </div>
                    </li>
                    <li>
                      <p class="step-title">{{ 'security.enterCode' | transloco }}</p>
                      <form class="code-row" [formGroup]="codeForm" (ngSubmit)="confirm()" novalidate>
                        <div class="field code-field">
                          <tui-textfield iconStart="@tui.smartphone">
                            <label tuiLabel>{{ 'security.code' | transloco }}</label>
                            <input tuiInput [formControl]="code" dir="ltr" class="ltr code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"
                                   [attr.data-testid]="TID.totpCode" />
                          </tui-textfield>
                          @if (codeError(); as e) { <tui-error [error]="e" /> }
                        </div>
                        <button tuiButton type="submit" appearance="accent" iconStart="@tui.shield-check" [loading]="busy()" [attr.data-testid]="TID.totpConfirm">
                          {{ 'security.enable' | transloco }}
                        </button>
                        <button tuiButton type="button" appearance="flat" (click)="cancelEnrol()" [disabled]="busy()">{{ 'common.cancel' | transloco }}</button>
                      </form>
                    </li>
                  </ol>
                </div>
              }
            }
            @case ('codes') {
              <ecms-totp-recovery-codes [codes]="codes()" [email]="email()" />
              <div class="actions">
                <button tuiButton type="button" appearance="accent" iconStart="@tui.check" (click)="codesSaved()" data-testid="admin-totp-recovery-done">
                  {{ 'security.recovery.done' | transloco }}
                </button>
              </div>
            }
            @default {
              @if (s.enabled) {
                <p class="lead">{{ 'security.onLead' | transloco }}</p>
                <p class="left" [class.low]="s.recoveryCodesLeft <= 3" data-testid="admin-totp-recovery-left">
                  <tui-icon icon="@tui.life-buoy" /><span>{{ 'security.recovery.left' | transloco: { n: s.recoveryCodesLeft } }}</span>
                </p>
                @if (s.recoveryCodesLeft <= 3) {
                  <div class="notice warn"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'security.recovery.low' | transloco }}</span></div>
                }
                <div class="actions">
                  <button tuiButton type="button" appearance="secondary" iconStart="@tui.refresh-cw" (click)="prove('regenerate')" data-testid="admin-totp-regenerate">
                    {{ 'security.recovery.regenerate' | transloco }}
                  </button>
                  @if (isOwner()) {
                    <button tuiButton type="button" appearance="secondary" iconStart="@tui.smartphone" (click)="prove('replace')" data-testid="admin-totp-replace">
                      {{ 'security.replace' | transloco }}
                    </button>
                  }
                  <button tuiButton type="button" appearance="flat" iconStart="@tui.shield-off" class="danger" (click)="prove('disable')" [attr.data-testid]="TID.totpDisable">
                    {{ 'security.disable' | transloco }}
                  </button>
                </div>
                @if (s.required && !isOwner()) { <p class="muted small">{{ 'security.askOwner' | transloco }}</p> }
              } @else {
                <p class="lead">{{ 'security.intro' | transloco }}</p>
                @if (s.required) {
                  <div class="notice warn" data-testid="admin-totp-required"><tui-icon icon="@tui.triangle-alert" /><span>{{ 'security.required' | transloco }}</span></div>
                }
                <p class="muted small">{{ 'security.apps' | transloco }}</p>
                <div class="actions">
                  <button tuiButton type="button" appearance="accent" iconStart="@tui.shield-plus" [loading]="busy()" (click)="startSetup()" [attr.data-testid]="TID.totpSetup">
                    {{ 'security.setup' | transloco }}
                  </button>
                </div>
              }
            }
          }
        }
      </section>
    </div>
  `,
  styles: `
    .narrow { max-inline-size: 760px; }
    .sec { display: flex; flex-direction: column; gap: var(--ecms-space-4); padding: var(--ecms-space-5); }
    .sec-head { display: flex; align-items: center; gap: var(--ecms-space-3); }
    .sec-ico { flex: none; display: grid; place-items: center; inline-size: 40px; block-size: 40px; border-radius: 50%;
      background: var(--ecms-surface-2); color: var(--ecms-text-2); font-size: 20px; }
    .sec-ico.on { background: var(--ecms-ok-bg); color: var(--ecms-ok); }
    .sec-title { margin: 0; font: var(--ecms-font-title); flex: 1 1 auto; }
    .lead { margin: 0; line-height: 1.7; }
    .muted { margin: 0; color: var(--ecms-text-2); line-height: 1.6; }
    .small { font-size: 13px; }
    .left { display: flex; align-items: center; gap: 8px; margin: 0; font-weight: 500; }
    .left tui-icon { color: var(--ecms-text-3); }
    .left.low tui-icon { color: var(--ecms-warn); }
    .actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .danger { color: var(--ecms-bad); }
    .sk-list { display: flex; flex-direction: column; gap: 8px; }
    .sk { display: block; block-size: 44px; border-radius: var(--ecms-radius-m); }
    .steps { margin: 0; padding-inline-start: 1.4em; display: flex; flex-direction: column; gap: var(--ecms-space-5); }
    .steps > li::marker { font-weight: 700; color: var(--ecms-text-2); }
    .step-title { margin: 0 0 var(--ecms-space-3); font-weight: 600; }
    .qr-row { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--ecms-space-5); }
    /* white around the code even in dark mode: the phone's camera needs the contrast */
    .qr { flex: none; inline-size: 200px; block-size: 200px; background: #fff; border-radius: var(--ecms-radius-m); border: 1px solid var(--ecms-border);
      image-rendering: pixelated; }
    .manual { flex: 1 1 240px; display: flex; flex-direction: column; gap: var(--ecms-space-2); min-inline-size: 0; }
    .key { display: flex; align-items: center; gap: 4px; padding: 8px 12px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 15px; font-weight: 600; letter-spacing: 0.04em; overflow-wrap: anywhere; flex: 1 1 auto; }
    .code-row { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--ecms-space-2) var(--ecms-space-3); }
    .code-field { flex: 0 1 220px; margin: 0; }
    .code { font-size: 18px; letter-spacing: 0.3em; font-variant-numeric: tabular-nums; }
    @media (max-width: 599.98px) {
      .sec { padding: var(--ecms-space-4); }
      .qr-row { justify-content: center; }
      .code-field { flex: 1 1 100%; }
    }
  `,
})
export class SecurityPage {
  protected readonly TID = ADMIN_TID;
  private api = inject(SecurityApi);
  private auth = inject(AuthService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private dialogs = inject(EcmsDialogs);
  private destroyRef = inject(DestroyRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);

  readonly status = signal<PlatformTotpStatus | null>(null);
  readonly loading = signal(false);
  readonly failed = signal(false);
  readonly busy = signal(false);
  readonly phase = signal<Phase>('view');
  readonly setup = signal<PlatformTotpSetupResponse | null>(null);
  readonly codes = signal<string[]>([]);
  readonly codeError = signal<string | null>(null);
  readonly code = new FormControl('', { nonNullable: true });
  /** a bare <form> has no forms directive here: the group makes (ngSubmit) work and stops the native submit */
  protected readonly codeForm = new FormGroup({ code: this.code });
  protected readonly qr = computed(() => {
    const s = this.setup();
    return s ? totpQr(s.otpauthUrl) : '';
  });
  protected readonly grouped = computed(() => groupKey(this.setup()?.secret ?? ''));
  protected readonly email = computed(() => this.auth.user()?.login ?? '');
  protected readonly isOwner = computed(() => this.auth.user()?.roles.includes('owner') ?? false);

  constructor() {
    void this.load();
    this.code.valueChanges.pipe(takeUntilDestroyed()).subscribe((raw) => {
      this.codeError.set(null);
      const clean = cleanTotpInput(raw);
      if (clean !== raw) this.code.setValue(clean, { emitEvent: false });
    });
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.failed.set(false);
    try {
      this.status.set(await this.api.status());
    } catch {
      this.failed.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  async startSetup(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      this.enrolWith(await this.api.setup());
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  async confirm(): Promise<void> {
    if (this.busy()) return;
    const code = cleanTotpInput(this.code.value);
    if (!isTotpCode(code)) {
      this.codeError.set(this.i18n.t('security.codeRequired'));
      return;
    }
    this.busy.set(true);
    try {
      const r = await this.api.confirm(code);
      this.setup.set(null);
      this.showCodes(r.recoveryCodes);
      this.toast.success(this.i18n.t('security.enabled'));
    } catch (e) {
      this.codeError.set(this.toast.message(e));
      this.code.setValue('', { emitEvent: false });
    } finally {
      this.busy.set(false);
    }
  }

  cancelEnrol(): void {
    this.setup.set(null);
    this.phase.set('view');
    void this.load();
  }

  async codesSaved(): Promise<void> {
    this.codes.set([]);
    this.phase.set('view');
    await this.load();
  }

  async prove(mode: TotpProveMode): Promise<void> {
    const label = this.i18n.t({ disable: 'security.disable', regenerate: 'security.recovery.regenerate', replace: 'security.replace' }[mode]);
    const r = await this.dialogs.open<TotpProveResult, { mode: TotpProveMode; adminId: number }>(TotpProveDialog, {
      label, size: 's', destroyRef: this.destroyRef, data: { mode, adminId: this.auth.user()?.id ?? 0 },
    });
    if (!r) return;
    if (r.mode === 'disable') {
      this.toast.success(this.i18n.t('security.disabled'));
      await this.load();
    } else if (r.mode === 'regenerate') {
      this.showCodes(r.recoveryCodes);
    } else {
      await this.load();
      this.enrolWith(r.setup);
    }
  }

  private enrolWith(s: PlatformTotpSetupResponse): void {
    this.setup.set(s);
    this.code.setValue('', { emitEvent: false });
    this.codeError.set(null);
    this.phase.set('enrol');
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLInputElement>('input[autocomplete="one-time-code"]')?.focus(), { injector: this.injector });
  }

  private showCodes(codes: string[]): void {
    this.codes.set(codes);
    this.phase.set('codes');
  }
}
