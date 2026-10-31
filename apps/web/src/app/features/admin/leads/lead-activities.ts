import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TuiButton, TuiCalendar, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiInputDate, TuiSelect, TuiTextarea } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { LEAD_ACTIVITY_KINDS, LEAD_CLOSED_STATUSES, LEAD_KIND_OPTIONS, LEAD_STATUSES, LEAD_STATUS_OPTIONS, normalizeEgMobile, type LeadActivityKind, type LeadKind, type LeadStatus, type M2O } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { FormStore } from '../../../engine/form/form-store';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { TimeInput } from '../../../shared/ui/time-input';
import { ADMIN_TID } from '../admin-tid';
import { PlatformAccess } from '../platform-access';
import { cairoLocalToIso, isoToCairoLocal } from './follow-up-time';
import { LabelFor } from '../../../engine/form/label-for';

interface ActivityRow {
  id: number;
  at: string;
  adminId: M2O | null;
  kind: LeadActivityKind;
  body: string | null;
  dueAt: string | null;
  leadKind: LeadKind | null;
}

const KIND_ICON: Record<string, string> = { inbound: 'inbox', note: 'sticky-note', call: 'phone', whatsapp: 'message-circle', status: 'arrow-right-left', demo: 'presentation' };
/** kinds a member logs by hand (`status` rows are written when the status changes, `inbound` when the customer reaches out) */
const MANUAL_KINDS = LEAD_ACTIVITY_KINDS.filter((k) => k !== 'status' && k !== 'inbound');

/**
 * The lead page's follow-up column (inside the lead's form shell, FormStore scope): quick actions (call, WhatsApp,
 * «إسناد إليّ», «تحويل إلى مركز»), the next follow-up date + time (`nextFollowUpAt`, which the generic form only
 * shows), and the activities timeline «أنشطة المتابعة» with a form to log a call, a WhatsApp message, a demo or a
 * note (optionally with its own follow-up appointment, which also becomes the lead's next follow-up).
 */
@Component({
  selector: 'ecms-lead-activities',
  imports: [
    ReactiveFormsModule, RouterLink, TranslocoPipe, TuiButton, TuiButtonLoading, TuiCalendar, TuiChevron, TuiDataList, TuiDropdown, TuiError, TuiIcon,
    TuiInputDate, TuiLabel, LabelFor, TuiSelect, TuiTextarea, TuiTextfield, StatusBadge, TimeInput, ...I18N_PIPES,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './lead-activities.html',
  styleUrl: './lead-activities.scss',
})
export class LeadActivities {
  readonly leadId = input.required<number>();

  protected readonly TID = ADMIN_TID;
  protected readonly kinds = MANUAL_KINDS;
  protected readonly statusOptions = LEAD_STATUS_OPTIONS;
  protected readonly leadKindOptions = LEAD_KIND_OPTIONS;
  protected readonly store = inject(FormStore);
  private models = inject(ModelApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private router = inject(Router);
  protected readonly access = inject(PlatformAccess);
  private fb = inject(NonNullableFormBuilder);

  readonly activities = signal<ActivityRow[]>([]);
  readonly loading = signal(false);
  /** the activities could not be read (shown as an error, never as «no activities») */
  readonly loadFailed = signal(false);
  readonly adding = signal(false);
  readonly savingFollow = signal(false);

  protected readonly canWrite = computed(() => this.access.can('lead:update'));
  protected readonly canLog = computed(() => this.access.can('lead-activity:create'));
  /** the timeline needs lead-activity:read (owner, sales); content reads the lead only (platform-perms.ts) */
  protected readonly canReadActivities = computed(() => this.access.can('lead-activity:read'));
  /** «تحويل إلى مركز»: an open lead (a closed one — won, lost, spam — has nothing left to convert) without a center yet */
  protected readonly canConvert = computed(() => this.access.can('tenant:provision') && !(LEAD_CLOSED_STATUSES as readonly unknown[]).includes(this.rec()?.['status']));
  protected readonly rec = computed(() => this.store.record());
  protected readonly phone = computed(() => normalizeEgMobile(this.rec()?.['phoneE164']));
  protected readonly waLink = computed(() => (this.phone() ? `https://wa.me/${this.phone()!.replace(/\D/g, '')}` : null));
  protected readonly telLink = computed(() => (this.phone() ? `tel:${this.phone()}` : null));
  protected readonly assignedToMe = computed(() => {
    const a = this.rec()?.['assignedTo'] as M2O | null | undefined;
    return !!a && a.id === this.access.userId();
  });
  protected readonly tenant = computed(() => (this.rec()?.['tenantId'] as M2O | null | undefined) ?? null);

  readonly follow = this.fb.group({ date: [null as string | null], time: [null as string | null] });
  readonly entry = this.fb.group({
    kind: ['call' as LeadActivityKind, [Validators.required]],
    body: ['', [Validators.required, Validators.maxLength(2000)]],
    dueDate: [null as string | null],
    dueTime: ['10:00' as string | null],
  });
  protected readonly kindLabel = (k: unknown): string => this.i18n.t(`platform.leads.activity.${String(k)}`);

  constructor() {
    effect(() => {
      const id = this.leadId();
      untracked(() => void this.load(id));
    });
    // the follow-up editor shows the saved appointment
    effect(() => {
      const at = this.rec()?.['nextFollowUpAt'] as string | null | undefined;
      untracked(() => {
        const l = isoToCairoLocal(at);
        this.follow.reset({ date: l?.date ?? null, time: l?.time ?? null });
      });
    });
  }

  async load(id = this.leadId()): Promise<void> {
    if (!this.canReadActivities()) return;
    this.loading.set(true);
    try {
      const r = await firstValueFrom(this.models.search<Omit<ActivityRow, 'id'>>('lead-activity', {
        domain: ['leadId', '=', id], order: 'at desc', limit: 100, fields: ['at', 'adminId', 'kind', 'body', 'dueAt', 'leadKind'],
      }));
      this.activities.set(r.records);
      this.loadFailed.set(false);
    } catch {
      this.activities.set([]);
      this.loadFailed.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  /** a `status` activity (A1's lead hook writes one per status change) holds the new status */
  protected isStatus(body: string | null): body is LeadStatus {
    return !!body && (LEAD_STATUSES as readonly string[]).includes(body);
  }

  protected icon(kind: string): string {
    return KIND_ICON[kind] ?? 'circle-dot';
  }

  async saveFollowUp(clear = false): Promise<void> {
    const v = this.follow.getRawValue();
    const iso = clear ? null : cairoLocalToIso(v.date, v.time || '10:00');
    if (!clear && !iso) {
      this.follow.markAllAsTouched();
      return;
    }
    this.savingFollow.set(true);
    try {
      await firstValueFrom(this.models.update('lead', this.leadId(), { nextFollowUpAt: iso }));
      await this.store.reload();
      this.toast.success(this.i18n.t('common.saved'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.savingFollow.set(false);
    }
  }

  async assignToMe(): Promise<void> {
    const me = this.access.userId();
    if (!me) return;
    try {
      await firstValueFrom(this.models.update('lead', this.leadId(), { assignedTo: me }));
      await this.store.reload();
      this.toast.success(this.i18n.t('platform.leads.assigned'));
    } catch (e) {
      this.toast.error(e);
    }
  }

  async add(): Promise<void> {
    if (this.adding()) return;
    const v = this.entry.getRawValue();
    if (this.entry.invalid || !v.body.trim()) {
      this.entry.markAllAsTouched();
      return;
    }
    const dueAt = v.dueDate ? cairoLocalToIso(v.dueDate, v.dueTime || '10:00') : null;
    this.adding.set(true);
    try {
      await firstValueFrom(this.models.create('lead-activity', { leadId: this.leadId(), kind: v.kind, body: v.body.trim(), dueAt }));
      if (dueAt) {
        await firstValueFrom(this.models.update('lead', this.leadId(), { nextFollowUpAt: dueAt }));
        await this.store.reload();
      }
      this.entry.reset({ kind: v.kind, body: '', dueDate: null, dueTime: '10:00' });
      this.toast.success(this.i18n.t('platform.leads.activityAdded'));
      await this.load();
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.adding.set(false);
    }
  }

  convert(): void {
    void this.router.navigate(['/centers/new'], { queryParams: { lead: this.leadId() } });
  }
}
