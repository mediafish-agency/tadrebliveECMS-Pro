import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { TuiButton, TuiError, TuiIcon, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiTextarea } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import {
  GOVERNORATE_OPTIONS, SAAS_PERIOD_OPTIONS, SIGNUP_STATUS_OPTIONS, STUDENTS_RANGE_OPTIONS, normalizeEgMobile, toLocalEgPhone,
  type M2O, type SelectionOption, type SignupStatus,
} from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '../../../core/i18n/i18n.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { AdminApi, isMissingEndpoint } from '../admin-api';
import { ADMIN_TID } from '../admin-tid';
import { plainParam } from '../i18n-params';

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
  tenantId: M2O | null;
  error: string | null;
  createdAt: string | null;
}

export const SIGNUP_REASON_MAX = 500;

/**
 * One signup «طلب التسجيل» (read-only engine record) and, in assisted mode, its decision: «اعتماد» provisions the
 * center with the password the owner chose (stored as a hash until then), «رفض» needs a reason (kept on the signup
 * and audited). POST API.platform.signups.action (the ENGINE id). Closes with true after a decision.
 */
@Component({
  selector: 'ecms-signup-dialog',
  imports: [ReactiveFormsModule, TranslocoPipe, TuiButton, TuiButtonLoading, TuiError, TuiIcon, TuiLabel, TuiLoader, TuiTextarea, TuiTextfield, StatusBadge, ...I18N_PIPES],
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
        <dt>{{ 'platform.signups.plan' | transloco }}</dt>
        <dd><bdi dir="ltr" class="mono">{{ r.planCode || '—' }}</bdi>@if (r.periodPref) { · {{ optionLabel(periods, r.periodPref) }} }</dd>
        <dt>{{ 'platform.signups.createdAt' | transloco }}</dt><dd class="num">{{ (r.createdAt | appDate: 'datetime') || '—' }}</dd>
        @if (r.tenantId) { <dt>{{ 'platform.signups.tenant' | transloco }}</dt><dd><bdi>{{ r.tenantId.display }}</bdi></dd> }
        @if (r.error) { <dt>{{ 'platform.signups.error' | transloco }}</dt><dd class="mono err" dir="auto">{{ r.error }}</dd> }
      </dl>

      @if (approved(); as a) {
        <div class="notice ok" data-testid="admin-signup-approved"><tui-icon icon="@tui.circle-check" />
          <span>{{ 'platform.signups.approvedHint' | transloco }}</span></div>
        @if (a.url) { <p class="url"><a [href]="a.url" target="_blank" rel="noopener"><bdi dir="ltr">{{ a.url }}</bdi></a></p> }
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
          @if (a.wa) {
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
  protected readonly reasonMax = SIGNUP_REASON_MAX;
  readonly rec = signal<SignupRecord | null>(null);
  readonly busy = signal(false);
  readonly mode = signal<'approve' | 'reject'>('approve');
  readonly reason = new FormControl('', { nonNullable: true, validators: [Validators.maxLength(SIGNUP_REASON_MAX)] });
  protected readonly decidable = computed(() => this.ctx.data.canDecide && this.rec()?.status === 'awaiting_approval');
  /** after «اعتماد»: the center's address and a WhatsApp message to the owner with it (the dialog stays open) */
  readonly approved = signal<{ url: string | null; wa: string | null } | null>(null);

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      this.rec.set(await firstValueFrom(this.models.get<Omit<SignupRecord, 'id'>>('signup', this.ctx.data.id)));
    } catch (e) {
      this.toast.error(e);
      this.ctx.close(false);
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
      this.approved.set({ url: res?.centerUrl ?? null, wa: this.whatsAppLink(res?.centerUrl ?? null) });
    } catch (e) {
      if (isMissingEndpoint(e)) this.toast.info(this.i18n.t('platform.notAvailable'));
      else this.toast.error(e);
    } finally {
      this.busy.set(false);
      this.ctx.busy(false);
    }
  }
}
