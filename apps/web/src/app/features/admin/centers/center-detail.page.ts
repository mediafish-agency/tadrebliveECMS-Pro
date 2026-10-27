import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiProgress, TuiStatus } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { TENANT_STATUS, type ApiError, type ProvisionStatus, type TenantDomainInfo, type TenantWipePreview } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { AppContext } from '../../../core/context/app-context';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { formState } from '../../../core/forms/form-state';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { AppDatePipe, PhonePipe } from '../../../core/i18n/pipes';
import { CopyButton } from '../../../core/ui/copy-button';
import { DomainList } from '../../../core/ui/domain-list';
import { PageHeader } from '../../../core/ui/page-header';
import { DomainVerificationSteps, pendingVerifications, type DomainWithVerification } from '../../settings/center/domain-verification';
import { PLATFORM_SCOPE, PlatformApi, statusAppearance, type TenantAction, type TenantRecord } from '../platform-api';
import { ProvisionChecklist } from '../../../shared/ui/provision-checklist';
import { PlatformAccess } from '../platform-access';
import { ADMIN_TID } from '../admin-tid';
import { SubscriptionPanel } from './subscription-panel';
import { LimitsPanel } from '../limits/limits-panel';
import { ActivityPanel } from './activity-panel';
import { WipePanel } from './wipe-panel';
import { LabelFor } from '../../../engine/form/label-for';

const TENANT_FIELDS = ['slug', 'nameAr', 'nameEn', 'primaryDomain', 'status', 'ownerName', 'ownerPhone', 'dbName', 'schemaVersion', 'migrationError', 'createdAt'];

interface ActionDef {
  action: TenantAction;
  icon: string;
  danger?: boolean;
  /** statuses where the action is offered */
  when: readonly ProvisionStatus['status'][];
}

const ACTIONS: readonly ActionDef[] = [
  { action: 'migrate', icon: 'database-zap', when: ['active', 'suspended'] },
  { action: 'retry', icon: 'refresh-cw', when: ['failed'] },
  { action: 'activate', icon: 'circle-play', when: ['suspended'] },
  { action: 'suspend', icon: 'circle-pause', danger: true, when: ['active'] },
];

/**
 * OWNER: W1. Platform: one center (status, actions suspend/activate/retry/migrate, «اشتراك المركز» panel, domains,
 * provisioning log, and — sales.ts — its «النشاط» card: did it start using ECMS Pro in its first days). Rendered for /centers/:id AND as FORM_OVERRIDES.tenant for /m/tenant/:id. recordId 'new' →
 * redirect to /centers/new. The actions need `tenant:provision`, editing the names `tenant:update` (platform-perms.ts).
 * «منطقة الخطر» (center-wipe.ts; wipe-panel.ts): «إعادة تهيئة» / «حذف المركز» for `tenant:wipe` and the center's wipe
 * jobs. While a job runs (`resetting`) and once the center is deleted (`archived`) nothing is edited here: the banner
 * of an archived center says when and why, and its subscription and invoices stay readable.
 */
@Component({
  selector: 'ecms-center-detail',
  imports: [
    ReactiveFormsModule, RouterLink, TranslocoPipe, TuiButton, TuiError, TuiIcon, TuiInput, TuiLabel, LabelFor, TuiTextfield,
    TuiBadge, TuiButtonLoading, TuiProgress, TuiStatus, AppDatePipe, PhonePipe, CopyButton, DomainList, DomainVerificationSteps, PageHeader, ProvisionChecklist,
    SubscriptionPanel, LimitsPanel, ActivityPanel, WipePanel,
  ],
  providers: [PLATFORM_SCOPE],
  templateUrl: './center-detail.page.html',
  styleUrl: './center-detail.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CenterDetailPage {
  /** from FORM_OVERRIDES host */
  readonly recordId = input<string | undefined>(undefined);
  /** from /centers/:id route */
  readonly id = input<string | undefined>(undefined);

  protected readonly TID = ADMIN_TID;
  protected readonly ctx = inject(AppContext);
  protected readonly i18n = inject(I18nService);
  protected readonly access = inject(PlatformAccess);
  private models = inject(ModelApi);
  private api = inject(PlatformApi);
  private toast = inject(Toast);
  private confirm = inject(ConfirmService);
  private router = inject(Router);
  private destroyed = false;

  readonly key = computed(() => this.recordId() ?? this.id() ?? null);
  readonly tenantId = computed(() => {
    const k = Number(this.key());
    return Number.isInteger(k) && k > 0 ? k : null;
  });
  readonly tenant = signal<TenantRecord | null>(null);
  readonly status = signal<ProvisionStatus | null>(null);
  readonly domains = signal<DomainWithVerification[]>([]);
  /** pending custom domains with their DNS instructions (TXT token + CNAME to the center's own link) */
  readonly pendingDomains = computed(() => pendingVerifications(this.domains()));
  readonly loading = signal(false);
  readonly notFound = signal(false);
  readonly busyAction = signal<TenantAction | null>(null);
  readonly busyDomain = signal<number | null>(null);
  readonly addingDomain = signal(false);
  readonly savingInfo = signal(false);

  /** GET API.platform.tenantWipePreview: the danger zone's facts and an archived center's delete (null: not read / an older API) */
  readonly wipePreview = signal<TenantWipePreview | null>(null);
  readonly archived = computed(() => this.tenant()?.status === 'archived');
  /** archived, or a wipe job runs: the center is read-only here */
  readonly frozen = computed(() => this.archived() || this.tenant()?.status === 'resetting');

  readonly statusOption = computed(() => TENANT_STATUS.find((o) => o.value === this.tenant()?.status) ?? null);
  readonly statusAppearance = computed(() => statusAppearance(this.statusOption()?.color));
  readonly actions = computed(() => {
    const s = this.tenant()?.status;
    return s && this.access.can('tenant:provision') ? ACTIONS.filter((a) => a.when.includes(s)) : [];
  });
  readonly canEdit = computed(() => this.access.can('tenant:update') && !this.frozen());
  readonly canDomains = computed(() => this.access.can('tenant-domain:create') && !this.frozen());
  /**
   * verify / remove a custom domain (support, owner): DomainList always offers both on a custom domain, so a role that
   * only reads domains (sales, accounting) gets the read-only list instead of buttons the API refuses (403)
   */
  readonly canManageDomains = computed(() => this.access.can('tenant-domain:update') && this.access.can('tenant-domain:delete') && !this.frozen());
  readonly url = computed(() => {
    const t = this.tenant();
    return t ? (t.primaryDomain ? `https://${t.primaryDomain}` : this.ctx.centerUrl(t.slug)) : '';
  });
  readonly showProvisioning = computed(() => {
    const s = this.tenant()?.status;
    return s === 'provisioning' || s === 'failed' || !!this.status()?.error;
  });

  readonly infoForm = inject(NonNullableFormBuilder).group({
    nameAr: ['', [Validators.required, Validators.maxLength(120)]],
    nameEn: [''],
  });
  readonly infoState = formState(this.infoForm);

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
    effect(() => {
      const key = this.key();
      untracked(() => {
        if (key === 'new') void this.router.navigate(['/centers/new'], { replaceUrl: true });
        else if (this.tenantId()) void this.load();
        else if (key) this.notFound.set(true);
      });
    });
  }

  async load() {
    const id = this.tenantId();
    if (!id) return;
    this.loading.set(true);
    try {
      const t = await firstValueFrom(this.models.get<Omit<TenantRecord, 'id'>>('tenant', id));
      this.applyTenant(t);
      this.notFound.set(false);
      void this.loadDomains(id);
      void this.loadWipePreview(id);
      if (t.status === 'provisioning' || t.status === 'failed') void this.followStatus(id);
    } catch (e) {
      if ((e as { status?: number }).status === 404) this.notFound.set(true);
      else this.toast.error(e);
    } finally {
      this.loading.set(false);
    }
  }

  private applyTenant(t: TenantRecord) {
    this.tenant.set(t);
    this.infoForm.reset({ nameAr: t.nameAr ?? '', nameEn: t.nameEn ?? '' });
  }

  private async loadWipePreview(id: number) {
    try {
      const p = await firstValueFrom(this.api.wipePreview(id));
      if (id === this.tenantId()) this.wipePreview.set(p);
    } catch {
      this.wipePreview.set(null);
    }
  }

  private async loadDomains(id: number) {
    try {
      this.domains.set(await firstValueFrom(this.api.domains(id)));
    } catch {
      this.domains.set([]);
    }
  }

  /** Poll provisioning while it is running (1 s). */
  private async followStatus(id: number) {
    for (let i = 0; i < 180 && !this.destroyed; i++) {
      try {
        const s = await firstValueFrom(this.api.status(id));
        this.status.set(s);
        if (s.status !== 'provisioning') {
          if (this.tenant()?.status !== s.status) await this.load();
          return;
        }
      } catch {
        return;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }

  async run(def: ActionDef) {
    const t = this.tenant();
    if (!t) return;
    const label = this.i18n.t(`platform.detail.${def.action}`);
    const ok = await this.confirm.ask({
      title: label,
      message: `${t.nameAr}\n${this.i18n.t(`platform.detail.${def.action}Confirm`)}`,
      danger: def.danger,
      icon: def.icon,
      confirmText: label,
      typeToConfirm: def.action === 'suspend' ? t.slug : undefined,
    });
    if (!ok) return;
    this.busyAction.set(def.action);
    try {
      const r = await firstValueFrom(this.api.action(t.id, def.action));
      if (r && Array.isArray(r.steps)) this.status.set(r as ProvisionStatus);
      this.toast.success(this.i18n.t('platform.detail.done'));
      await this.load();
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busyAction.set(null);
    }
  }

  async saveInfo() {
    const t = this.tenant();
    if (!t || this.infoForm.invalid) {
      this.infoForm.markAllAsTouched();
      return;
    }
    const v = this.infoForm.getRawValue();
    this.savingInfo.set(true);
    try {
      await firstValueFrom(this.models.update('tenant', t.id, { nameAr: v.nameAr.trim(), nameEn: v.nameEn.trim() || null }));
      this.applyTenant({ ...t, nameAr: v.nameAr.trim(), nameEn: v.nameEn.trim() || null });
      this.toast.success(this.i18n.t('common.saved'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.savingInfo.set(false);
    }
  }

  discardInfo() {
    const t = this.tenant();
    if (t) this.applyTenant(t);
  }

  async addDomain(domain: string, list: DomainList) {
    const t = this.tenant();
    if (!t) return;
    this.addingDomain.set(true);
    try {
      const d = await firstValueFrom(this.api.addDomain(t.id, domain));
      this.domains.update((ds) => [...ds.filter((x) => x.id !== d.id), d]);
      list.clear();
      this.toast.success(this.i18n.t('domains.added'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.addingDomain.set(false);
    }
  }

  async verifyDomain(d: TenantDomainInfo) {
    this.busyDomain.set(d.id);
    try {
      const r = await firstValueFrom(this.api.verifyDomain(d.id));
      const next = { ...d, ...r };
      this.domains.update((ds) => ds.map((x) => (x.id === d.id ? next : x)));
      if (next.verifiedAt) this.toast.success(this.i18n.t('domains.verifiedOk'));
      else this.toast.info(this.i18n.t('domains.notYet'));
    } catch (e) {
      this.toast.error(e, 'domains.notYet');
      // the claim expired and was dropped by the server: show the list as it is now
      const id = this.tenantId();
      if ((e as { error?: ApiError })?.error?.code === 'domain_claim_expired' && id) void this.loadDomains(id);
    } finally {
      this.busyDomain.set(null);
    }
  }

  async removeDomain(d: TenantDomainInfo) {
    const ok = await this.confirm.ask({ title: this.i18n.t('domains.deleteTitle'), message: `${d.domain}\n${this.i18n.t('domains.deleteConfirm')}`, danger: true, icon: 'unlink' });
    if (!ok) return;
    this.busyDomain.set(d.id);
    try {
      await firstValueFrom(this.api.deleteDomain(d.id));
      this.domains.update((ds) => ds.filter((x) => x.id !== d.id));
      this.toast.success(this.i18n.t('domains.removed'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busyDomain.set(null);
    }
  }
}
