import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { type AbstractControl, NonNullableFormBuilder, ReactiveFormsModule, type ValidationErrors, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Clipboard } from '@angular/cdk/clipboard';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiRadio, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiStatus, TuiStepper } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import {
  DEFAULT_LIFECYCLE, RESERVED_SLUGS, SAAS_BASIC_PLAN, SAAS_FOUNDING_PLAN, SAAS_TRIAL_PLAN, TENANT_STATUS, TID, toLocalEgPhone,
  type CreateTenantRequest, type CreateTenantResponse, type L, type ProvisionStatus,
} from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { AppContext } from '../../../core/context/app-context';
import { Toast } from '../../../core/feedback/toast.service';
import { egMobileValidator, slugValidator, slugify, toE164 } from '../../../core/forms/eg-validators';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { NumPipe } from '../../../core/i18n/pipes';
import { CopyButton } from '../../../core/ui/copy-button';
import { PageHeader } from '../../../core/ui/page-header';
import { ProvisionChecklist } from '../../../shared/ui/provision-checklist';
import { ADMIN_TID } from '../admin-tid';
import { PLATFORM_SCOPE, PlatformApi, statusAppearance } from '../platform-api';
import { plainParam } from '../i18n-params';
import { daysText } from '../plans/plan-pricing';
import { PlatformAccess } from '../platform-access';
import { PlatformBadgesStore } from '../platform-badges';
import { LabelFor } from '../../../engine/form/label-for';

type Phase = 'form' | 'provisioning' | 'failed' | 'done';
/**
 * «اشتراك المركز» of a center created in the console (docs/SAAS-DESIGN.md §5.6; Phase 10 §3.6 flow 12): a trial on the
 * Learning plan (every new trial's plan, SAAS_TRIAL_PLAN), a trial on the Basic plan, or founding (free).
 */
export type CenterStart = typeof SAAS_TRIAL_PLAN | typeof SAAS_BASIC_PLAN | typeof SAAS_FOUNDING_PLAN;
const CENTER_STARTS: readonly CenterStart[] = [SAAS_TRIAL_PLAN, SAAS_BASIC_PLAN, SAAS_FOUNDING_PLAN];
const isStart = (c: string): c is CenterStart => (CENTER_STARTS as readonly string[]).includes(c);
/** Test id of the Basic-plan trial choice (the Learning trial keeps TID.admin.trial, the default). */
export const BASIC_TRIAL_TID = 'admin-trial-basic';

const notReserved = (c: AbstractControl): ValidationErrors | null => (RESERVED_SLUGS.includes(String(c.value)) ? { reserved: true } : null);
const POLL_MS = 1000;
const MAX_POLLS = 180;

interface PlanInfo {
  code: string;
  name: L;
  trialDays: number;
}

/** A lead being converted: the fields the wizard pre-fills (the API links the lead and marks it «تم التعاقد»). */
interface LeadPrefill {
  id: number;
  name: string;
  centerName: string | null;
  phone: string | null;
}

/**
 * OWNER: W1. /centers/new — create a center and follow provisioning live; then hand over the owner's credentials.
 * The center's subscription is an explicit choice (CreateTenantRequest.subscription.planCode): a trial on the Learning
 * plan (the default, Phase 10: every new trial is the Learning plan; the owner picks Basic or Learning at payment), a
 * trial on the Basic plan (no «التعلّم»), each with its plan's trial days, or a founding center (free, never
 * invoiced). `?lead=<id>` pre-fills the form from
 * a lead («تحويل إلى مركز» on the lead page); with lead:update the request carries `leadId`, so the API links the lead to
 * the new center (`leads.tenant_id`) and marks it won in the same transaction; a note naming the center follows.
 */
@Component({
  selector: 'ecms-create-center',
  imports: [
    ReactiveFormsModule, RouterLink, TranslocoPipe, TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiLoader, TuiRadio,
    TuiTextfield, TuiBadge, TuiButtonLoading, TuiStatus, TuiStepper, CopyButton, PageHeader, ProvisionChecklist,
  ],
  providers: [PLATFORM_SCOPE, NumPipe],
  templateUrl: './create-center.page.html',
  styleUrl: './create-center.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CreateCenterPage {
  /** `?lead=<id>` (withComponentInputBinding) */
  readonly lead = input<string | undefined>(undefined);

  protected readonly TID = ADMIN_TID;
  protected readonly BASIC_TID = BASIC_TRIAL_TID;
  /** the wizard's own test ids (TID.platform: slug, names, create, status, password, open) */
  protected readonly TIDP = TID.platform;
  protected readonly ctx = inject(AppContext);
  protected readonly i18n = inject(I18nService);
  protected readonly access = inject(PlatformAccess);
  /**
   * «مركز مؤسس» is a subscription override (§4.6: accounting or owner, subscription:override); support creates centers
   * (tenant:provision) on a trial only (either plan), and the owner or accounting makes one founding from its page.
   */
  protected readonly canFound = computed(() => this.access.can('subscription:override'));
  private api = inject(PlatformApi);
  private models = inject(ModelApi);
  private toast = inject(Toast);
  private clipboard = inject(Clipboard);
  private num = inject(NumPipe);
  private badges = inject(PlatformBadgesStore);
  private destroyed = false;

  readonly form = inject(NonNullableFormBuilder).group({
    nameAr: ['', [Validators.required, Validators.maxLength(120)]],
    nameEn: ['', [Validators.maxLength(120)]],
    slug: ['', [Validators.required, slugValidator, notReserved]],
    ownerName: ['', [Validators.required, Validators.maxLength(120)]],
    ownerPhone: ['', [Validators.required, egMobileValidator]],
    ownerPassword: ['', [Validators.minLength(8)]],
    /** a new console center starts a Learning-plan trial unless the admin picks the Basic plan or «مركز مؤسس» */
    start: [SAAS_TRIAL_PLAN as CenterStart, [Validators.required]],
  });
  private slugTouched = false;
  private slugValue = toSignal(this.form.controls.slug.valueChanges, { initialValue: '' });
  protected readonly startValue = toSignal(this.form.controls.start.valueChanges, { initialValue: this.form.controls.start.value });

  readonly phase = signal<Phase>('form');
  readonly submitting = signal(false);
  readonly result = signal<CreateTenantResponse | null>(null);
  readonly status = signal<ProvisionStatus | null>(null);
  /** the plans of the two choices (names, trial days) from the engine; defaults until they load */
  readonly plans = signal<Partial<Record<CenterStart, PlanInfo>>>({});
  readonly prefill = signal<LeadPrefill | null>(null);
  /** Tenant status option (label + color) of the provisioned center. */
  readonly statusOption = computed(() => TENANT_STATUS.find((o) => o.value === this.status()?.status) ?? null);
  readonly slugPreview = computed(() => `${this.slugValue() || 'slug'}.${this.ctx.platformHost()}`);
  /** wizard header: 0 = details, 1 = provisioning, 2 = ready */
  readonly stepIndex = computed(() => ({ form: 0, provisioning: 1, failed: 1, done: 2 })[this.phase()]);
  /** tenant status color → Taiga status appearance */
  readonly statusAppearance = computed(() => statusAppearance(this.statusOption()?.color));
  /** the chosen trial's days (the plan's own; the default before the plans load) */
  readonly trialDays = computed(() => this.trialDaysOf(this.startValue() === SAAS_BASIC_PLAN ? SAAS_BASIC_PLAN : SAAS_TRIAL_PLAN));
  /** «14 يومًا» in the reader's numerals (left to right) */
  readonly trialDaysText = computed(() => this.daysOf(this.trialDays()));
  readonly learningDaysText = computed(() => this.daysOf(this.trialDaysOf(SAAS_TRIAL_PLAN)));
  readonly basicDaysText = computed(() => this.daysOf(this.trialDaysOf(SAAS_BASIC_PLAN)));
  /** the done step's line for the chosen start */
  readonly startDoneKey = computed(() => ({ [SAAS_TRIAL_PLAN]: 'platform.create.startLearning', [SAAS_BASIC_PLAN]: 'platform.create.startBasic', [SAAS_FOUNDING_PLAN]: 'platform.create.startFounding' })[this.startValue()]);
  readonly centerUrl = computed(() => {
    const r = this.result();
    return r?.url || this.status()?.url || (r ? `https://${r.slug}.${this.ctx.platformHost()}` : '');
  });

  constructor() {
    this.form.controls.nameEn.valueChanges.subscribe((name) => {
      if (!this.slugTouched) this.form.controls.slug.setValue(slugify(name), { emitEvent: true });
    });
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
    void this.loadPlans();
    effect(() => {
      const lead = this.lead();
      untracked(() => void this.loadLead(lead));
    });
  }

  private async loadPlans(): Promise<void> {
    try {
      const r = await firstValueFrom(this.models.search<{ code: string; name: L | null; nameAr: string; trialDays: number }>('saas-plan', {
        domain: ['code', 'in', [...CENTER_STARTS]], fields: ['code', 'name', 'nameAr', 'trialDays'], active: 'all',
      }));
      const out: Partial<Record<CenterStart, PlanInfo>> = {};
      for (const p of r.records) {
        if (!isStart(p.code)) continue;
        out[p.code] = { code: p.code, name: p.name ?? { ar: p.nameAr, en: p.nameAr }, trialDays: Number(p.trialDays) || 0 };
      }
      this.plans.set(out);
    } catch {
      /* the choice still works with the default texts */
    }
  }

  private trialDaysOf(code: CenterStart): number {
    return this.plans()[code]?.trialDays ?? DEFAULT_LIFECYCLE.trialDays;
  }

  private daysOf(n: number): string {
    return daysText(n, this.i18n.lang()).replace(String(n), this.num.transform(n, 0));
  }

  private async loadLead(raw: string | undefined): Promise<void> {
    const id = Number(raw);
    // a conversion is the lead page's (lead:read + tenant:provision); a typed ?lead= without lead access is ignored
    if (!Number.isInteger(id) || id <= 0 || !this.access.can('lead:read')) return;
    try {
      const l = await firstValueFrom(this.models.get<{ name: string; centerName: string | null; phoneE164: string | null }>('lead', id));
      const p: LeadPrefill = { id, name: l.name, centerName: l.centerName, phone: l.phoneE164 };
      this.prefill.set(p);
      const v = this.form.getRawValue();
      this.form.patchValue({
        nameAr: v.nameAr || p.centerName || '',
        ownerName: v.ownerName || p.name || '',
        ownerPhone: v.ownerPhone || toLocalEgPhone(p.phone) || '',
      });
    } catch (e) {
      this.toast.error(e);
    }
  }

  planName(code: CenterStart): string | null {
    const p = this.plans()[code];
    return p ? this.i18n.l(p.name) : null;
  }

  onSlugInput(ev: Event) {
    this.slugTouched = true;
    const el = ev.target as HTMLInputElement;
    const clean = el.value.toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (clean !== el.value) this.form.controls.slug.setValue(clean);
  }

  slugError(): string {
    const c = this.form.controls.slug;
    if (c.hasError('required')) return 'errors.required';
    if (c.hasError('reserved')) return 'platform.create.slugReserved';
    return 'errors.slug';
  }

  async submit() {
    if (this.submitting()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const v = this.form.getRawValue();
    const body: CreateTenantRequest = {
      slug: v.slug,
      nameAr: v.nameAr.trim(),
      nameEn: v.nameEn.trim() || null,
      ownerName: v.ownerName.trim(),
      ownerPhone: toE164(v.ownerPhone) ?? v.ownerPhone,
      // founding is an override (subscription:override); support creates trials only
      subscription: { planCode: v.start === SAAS_FOUNDING_PLAN && !this.canFound() ? SAAS_TRIAL_PLAN : v.start },
      ...(v.ownerPassword ? { ownerPassword: v.ownerPassword } : {}),
      ...(this.convertsLead() ? { leadId: this.prefill()!.id } : {}),
    };
    this.submitting.set(true);
    try {
      const res = await firstValueFrom(this.api.createTenant(body));
      this.result.set({ ...res, ownerPassword: res.ownerPassword || v.ownerPassword });
      this.status.set(res.status ?? null);
      this.phase.set('provisioning');
      if (body.leadId) void this.badges.refresh(); // «العملاء المحتملون» counts new leads: this one may have been one
      await this.follow(res.tenantId);
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.submitting.set(false);
    }
  }

  async retry() {
    const r = this.result();
    if (!r) return;
    try {
      await firstValueFrom(this.api.action(r.tenantId, 'retry'));
      this.phase.set('provisioning');
      await this.follow(r.tenantId);
    } catch (e) {
      this.toast.error(e);
    }
  }

  /** Poll the provisioning status every second until it is active or failed. */
  private async follow(tenantId: number) {
    for (let i = 0; i < MAX_POLLS && !this.destroyed; i++) {
      const current = this.status();
      if (current?.status === 'active') {
        this.phase.set('done');
        void this.closeLead();
        return;
      }
      if (current?.status === 'failed') return this.phase.set('failed');
      if (i > 0 || !current) await delay(POLL_MS);
      try {
        this.status.set(await firstValueFrom(this.api.status(tenantId)));
      } catch (e) {
        this.toast.error(e);
        return this.phase.set('failed');
      }
    }
  }

  /** The request converts the pre-filled lead (`leadId`): only with lead:update, which the API checks again. */
  protected convertsLead(): boolean {
    return !!this.prefill() && this.access.can('lead:update');
  }

  /**
   * The converted lead, once the center is ready: a note naming the new center (best effort: the center exists either
   * way). The API already linked the lead and marked it won (with its `status` activity) when the center was created.
   */
  private async closeLead(): Promise<void> {
    const lead = this.prefill();
    const r = this.result();
    if (!lead || !r || !this.convertsLead() || !this.access.can('lead-activity:create')) return;
    try {
      await firstValueFrom(this.models.create('lead-activity', {
        leadId: lead.id, kind: 'note', body: this.i18n.t('platform.leads.convertedNote', { slug: r.slug }),
      }));
    } catch (e) {
      this.toast.error(e);
    }
  }

  copyAll() {
    const r = this.result();
    if (!r) return;
    const text = this.i18n.t('platform.create.shareText', {
      name: plainParam(this.form.controls.ownerName.value),
      center: plainParam(this.form.controls.nameAr.value),
      url: this.centerUrl(),
      login: r.ownerLogin,
      password: r.ownerPassword,
    });
    if (this.clipboard.copy(text)) this.toast.success(this.i18n.t('common.copied'));
  }

  another() {
    this.form.reset();
    this.slugTouched = false;
    this.prefill.set(null);
    this.result.set(null);
    this.status.set(null);
    this.phase.set('form');
  }
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
