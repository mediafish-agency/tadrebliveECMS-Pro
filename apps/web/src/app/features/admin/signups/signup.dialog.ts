import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiButton, TuiError, TuiIcon, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiTextarea } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import {
  GOVERNORATE_OPTIONS, SAAS_PERIOD_OPTIONS, SIGNUP_STATUS_OPTIONS, STUDENTS_RANGE_OPTIONS, normalizeEgMobile, toLocalEgPhone,
  type L, type M2O, type ProvisionStatus, type SelectionOption, type SignupStatus,
} from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { ProvisionChecklist } from '../../../shared/ui/provision-checklist';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { AdminApi, isMissingEndpoint } from '../admin-api';
import { ADMIN_TID } from '../admin-tid';
import { plainParam } from '../i18n-params';
import { PLATFORM_SCOPE, PlatformApi } from '../platform-api';
import { LabelFor } from '../../../engine/form/label-for';

/** How often (ms) and how long the dialog follows the provisioning an approval started. */
const POLL_MS = 1500;
const MAX_POLLS = 120;

export interface SignupDialogData {
  id: number;
  canDecide: boolean;
}

interface SignupRecord {
  id: number;
  ownerName: string;
  phoneE164: string | null;
  centerNameAr: string | null;
  centerNameEn: string | null;
  slug: string | null;
  status: SignupStatus;
  governorate: string | null;
  studentsRange: string | null;
  planCode: string | null;
  periodPref: string | null;
  /** the wizard's language: the owner's language in the new center (null on signups from before platform migration 0004) */
  lang: string | null;
  tenantId: M2O | null;
  error: string | null;
  createdAt: string | null;
}

export const SIGNUP_REASON_MAX = 500;

/** `signups.lang` (as the engine model `signup` labels it) */
const SIGNUP_LANG_OPTIONS: readonly SelectionOption[] = [
  { value: 'ar', label: { ar: 'العربية', en: 'Arabic' } },
  { value: 'en', label: { ar: 'الإنجليزية', en: 'English' } },
];

/**
 * One signup «طلب التسجيل» (read-only engine record) and, in assisted mode, its decision: «اعتماد» provisions the
 * center with the password the owner chose (stored as a hash until then), «رفض» needs a reason (kept on the signup
 * and audited). POST API.platform.signups.action (the ENGINE id). Closes with true after a decision.
 */
@Component({
  selector: 'ecms-signup-dialog',
  imports: [ReactiveFormsModule, RouterLink, TranslocoPipe, ProvisionChecklist, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiLabel, LabelFor, TuiLoader, TuiTextarea, TuiTextfield, StatusBadge, ...I18N_PIPES],
  providers: [PLATFORM_SCOPE],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!rec()) {
      <div class="loading"><tui-loader size="m" /></div>
    } @else {
      @let r = rec()!;
      <div class="head"><ecms-status-badge [value]="r.status" [options]="statusOptions" /></div>
      <dl class="kv">
        <dt>{{ 'platform.signups.owner' | transloco }}</dt><dd><bdi>{{ r.ownerName }}</bdi></dd>
        <dt>{{ 'platform.signups.phone' | transloco }}</dt><dd><bdi dir="ltr" class="num">{{ (r.phoneE164 | phone) || '—' }}</bdi></dd>
        <dt>{{ 'platform.signups.center' | transloco }}</dt><dd><bdi>{{ r.centerNameAr || '—' }}</bdi>@if (r.centerNameEn) { · <bdi dir="ltr">{{ r.centerNameEn }}</bdi> }</dd>
        <dt>{{ 'platform.signups.slug' | transloco }}</dt><dd><bdi dir="ltr" class="mono">{{ r.slug || '—' }}</bdi></dd>
        <dt>{{ 'platform.signups.governorate' | transloco }}</dt><dd>{{ optionLabel(governorates, r.governorate) }}</dd>
        <dt>{{ 'platform.signups.students' | transloco }}</dt><dd>{{ optionLabel(ranges, r.studentsRange) }}</dd>
        @if (r.lang) { <dt>{{ 'platform.signups.lang' | transloco }}</dt><dd>{{ optionLabel(langs, r.lang) }}</dd> }
        <dt>{{ 'platform.signups.plan' | transloco }}</dt>
        <dd>@if (planName(); as name) { <bdi>{{ name | l }}</bdi> } @else { <bdi dir="ltr" class="mono">{{ r.planCode || '—' }}</bdi> }
          @if (r.periodPref) { · {{ optionLabel(periods, r.periodPref) }} }</dd>
        <dt>{{ 'platform.signups.createdAt' | transloco }}</dt><dd class="num">{{ (r.createdAt | appDate: 'datetime') || '—' }}</dd>
        @if (r.tenantId) { <dt>{{ 'platform.signups.tenant' | transloco }}</dt><dd><bdi>{{ r.tenantId.display }}</bdi></dd> }
        @if (r.error) { <dt>{{ 'platform.signups.error' | transloco }}</dt><dd class="mono err" dir="auto">{{ r.error }}</dd> }
      </dl>

      @if (approved(); as a) {
        @let p = provision();
        @if (p && p.status !== 'active') {
          @if (p.status === 'failed') {
            <div class="notice bad" data-testid="admin-signup-provision-failed"><tui-icon icon="@tui.circle-x" />
              <span class="grow">{{ 'platform.signups.provisionFailed' | transloco }}</span>
              <a tuiButton size="s" appearance="secondary" [routerLink]="['/centers', p.tenantId]" (click)="ctx.close(true)">{{ 'platform.signups.openCenter' | transloco }}</a>
            </div>
          } @else {
            <p class="provisioning">{{ 'platform.signups.provisioning' | transloco }}</p>
          }
          <ecms-provision-checklist [status]="p" />
        } @else {
          <div class="notice ok" data-testid="admin-signup-approved"><tui-icon icon="@tui.circle-check" />
            <span>{{ 'platform.signups.approvedHint' | transloco }}</span></div>
          @if (a.url) { <p class="url"><a [href]="a.url" target="_blank" rel="noopener"><bdi dir="ltr">{{ a.url }}</bdi></a></p> }
        }
      } @else if (decidable()) {
        @if (mode() === 'reject') {
          <tui-textfield>
            <label tuiLabel>{{ 'platform.signups.rejectReason' | transloco }}</label>
            <textarea tuiTextarea [formControl]="reason" [min]="2" [max]="5" [attr.maxlength]="reasonMax" [attr.data-testid]="TID.signupReason"></textarea>
          </tui-textfield>
          <tui-error [formControl]="reason" />
        } @else {
          <div class="notice"><tui-icon icon="@tui.info" /><span>{{ 'platform.signups.approveHint' | transloco }}</span></div>
        }
      }

      <div class="dialog-actions">
        <button tuiButton type="button" appearance="secondary" (click)="ctx.close(!!approved())" [disabled]="busy()">{{ 'common.close' | transloco }}</button>
        @if (approved(); as a) {
          @if (a.wa && provision()?.status !== 'failed' && (!provision() || provision()!.status === 'active')) {
            <!-- «بيانات الدخول» to the owner through WhatsApp: the address and the login mobile, never a password -->
            <a tuiButton appearance="accent" iconStart="@tui.message-circle" [href]="a.wa" target="_blank" rel="noopener noreferrer"
               data-testid="admin-signup-whatsapp">{{ 'platform.signups.sendWhatsApp' | transloco }}</a>
          }
        } @else if (decidable()) {
          @if (mode() === 'reject') {
            <button tuiButton type="button" appearance="flat" (click)="mode.set('approve')" [disabled]="busy()">{{ 'common.back' | transloco }}</button>
            <button tuiButton type="button" appearance="primary-destructive" [loading]="busy()" (click)="decide('reject')" [attr.data-testid]="TID.signupConfirm">
              {{ 'platform.signups.reject' | transloco }}
            </button>
          } @else {
            <button tuiButton type="button" appearance="secondary-destructive" (click)="mode.set('reject')" [disabled]="busy()" [attr.data-testid]="TID.signupReject">
              {{ 'platform.signups.reject' | transloco }}
            </button>
            <button tuiButton type="button" appearance="accent" iconStart="@tui.check" [loading]="busy()" (click)="decide('approve')" [attr.data-testid]="TID.signupApprove">
              {{ 'platform.signups.approve' | transloco }}
            </button>
          }
        }
      </div>
    }
  `,
  styles: `
    .loading { display: grid; place-items: center; min-block-size: 160px; }
    .head { margin-block-end: var(--ecms-space-3); }
    .kv { margin-block-end: var(--ecms-space-4); }
    .err { color: var(--ecms-bad); }
    .url { margin: var(--ecms-space-3) 0 0; font-weight: 500; overflow-wrap: anywhere; }
    .url a { color: var(--ecms-link); }
    .provisioning { margin: 0 0 var(--ecms-space-3); color: var(--ecms-text-2); }
    .grow { flex: 1; align-self: center; }
  `,
})
export class SignupDialog {
  protected readonly TID = ADMIN_TID;
  protected readonly ctx = dialogContext<SignupDialogData, boolean>();
  private models = inject(ModelApi);
  private api = inject(AdminApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly statusOptions = SIGNUP_STATUS_OPTIONS;
  protected readonly governorates = GOVERNORATE_OPTIONS;
  protected readonly ranges = STUDENTS_RANGE_OPTIONS;
  protected readonly periods = SAAS_PERIOD_OPTIONS;
  protected readonly langs = SIGNUP_LANG_OPTIONS;
  protected readonly reasonMax = SIGNUP_REASON_MAX;
  readonly rec = signal<SignupRecord | null>(null);
  /** the chosen plan's name (saas-plan by code); null = shown as its code */
  readonly planName = signal<L | null>(null);
  readonly busy = signal(false);
  readonly mode = signal<'approve' | 'reject'>('approve');
  readonly reason = new FormControl('', { nonNullable: true, validators: [Validators.maxLength(SIGNUP_REASON_MAX)] });
  protected readonly decidable = computed(() => this.ctx.data.canDecide && this.rec()?.status === 'awaiting_approval');
  /** after «اعتماد»: the center's address and a WhatsApp message to the owner with it (the dialog stays open) */
  readonly approved = signal<{ url: string | null; wa: string | null } | null>(null);
  /** the provisioning an approval started (followed until the center is active or failed) */
  readonly provision = signal<ProvisionStatus | null>(null);
  private platform = inject(PlatformApi);
  private destroyed = false;

  constructor() {
    void this.load();
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
  }

  /** Poll the new center's provisioning (the same status the create-center page follows). */
  private async follow(tenantId: number): Promise<void> {
    for (let i = 0; i < MAX_POLLS && !this.destroyed; i++) {
      const st = this.provision()?.status;
      if (st === 'active' || st === 'failed') {
        // what the signup became (A1 marks it done / failed with its center)
        this.rec.update((r) => (r ? { ...r, status: st === 'active' ? 'done' : 'failed' } : r));
        return;
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
      if (this.destroyed) return;
      try {
        this.provision.set(await firstValueFrom(this.platform.status(tenantId)));
      } catch {
        return; // the checklist keeps its last state; the center page has the details
      }
    }
  }

  private async load(): Promise<void> {
    try {
      this.rec.set(await firstValueFrom(this.models.get<Omit<SignupRecord, 'id'>>('signup', this.ctx.data.id)));
    } catch (e) {
      this.toast.error(e);
      this.ctx.close(false);
      return;
    }
    const code = this.rec()?.planCode;
    if (!code) return;
    try {
      const r = await firstValueFrom(this.models.search<{ name: L | null; nameAr: string }>('saas-plan', {
        domain: ['code', '=', code], fields: ['name', 'nameAr'], limit: 1,
      }));
      const p = r.records[0];
      if (p) this.planName.set(p.name ?? { ar: p.nameAr, en: p.nameAr });
    } catch {
      /* the code stays (a role without saas-plan:read) */
    }
  }

  protected optionLabel(options: readonly SelectionOption[], value: string | null): string {
    if (!value) return '—';
    return this.i18n.l(options.find((o) => o.value === value)?.label) || value;
  }

  /** wa.me link to the owner's mobile with the center's address and the login mobile (no password: the owner chose it) */
  private whatsAppLink(url: string | null): string | null {
    const r = this.rec();
    const phone = normalizeEgMobile(r?.phoneE164)?.replace(/\D/g, '');
    if (!r || !phone || !url) return null;
    const text = this.i18n.t('platform.signups.whatsAppText', {
      name: plainParam(r.ownerName), center: plainParam(r.centerNameAr), url, login: toLocalEgPhone(r.phoneE164) ?? '',
    });
    return `https://wa.me/${phone}?text=${encodeURIComponent(text)}`;
  }

  async decide(action: 'approve' | 'reject'): Promise<void> {
    if (this.busy()) return;
    const reason = this.reason.value.trim();
    if (action === 'reject' && reason.length < 3) {
      this.reason.setErrors({ required: true });
      this.reason.markAsTouched();
      return;
    }
    this.busy.set(true);
    this.ctx.busy(true);
    try {
      const res = await firstValueFrom(this.api.decideSignup(this.ctx.data.id, action, reason ? { reason } : {}));
      this.toast.success(this.i18n.t(action === 'approve' ? 'platform.signups.approved' : 'platform.signups.rejected'));
      this.ctx.busy(false);
      if (action === 'reject') return this.ctx.close(true);
      if (res?.status) this.rec.update((r) => (r ? { ...r, status: res.status } : r));
      this.approved.set({ url: res?.centerUrl ?? null, wa: this.whatsAppLink(res?.centerUrl ?? null) });
      if (res?.provision) {
        this.provision.set(res.provision);
        void this.follow(res.provision.tenantId);
      }
    } catch (e) {
      if (isMissingEndpoint(e)) this.toast.info(this.i18n.t('platform.notAvailable'));
      else this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
