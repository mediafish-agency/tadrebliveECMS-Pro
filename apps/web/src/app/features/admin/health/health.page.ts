import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiProgress, TuiStatus } from '@taiga-ui/kit';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { API, TENANT_STATUS, TENANT_WIPE_STEP_LABELS, type PlatformAlertItem, type PlatformHealthDto, type TenantWipeStep } from '@ecms/shared';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ModelApi } from '../../../core/api/model-api.service';
import { AppContext } from '../../../core/context/app-context';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { ECMS_CARD_OPTIONS } from '../../../core/ui/card-options';
import { PageHeader } from '../../../core/ui/page-header';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { AdminApi, isMissingEndpoint } from '../admin-api';
import { ADMIN_TID } from '../admin-tid';
import { AlertsCard } from '../dashboard/alerts-card';
import { alertFromRecord, sortAlerts } from '../dashboard/dashboard-figures';
import { PLATFORM_SCOPE } from '../platform-api';
import { sizeText } from '../centers/wipe-view';

/**
 * GET /api/platform/health answered "no such route" earlier in this session: the page does not ask again (one 404 per
 * session instead of one per visit) until the app reloads (a newer API).
 */
let healthRouteMissing = false;

interface QueueRow {
  tenantId: number;
  slug: string;
  name: string | null;
  status: string;
  error: string | null;
  since: string | null;
}

/**
 * /admin/health «الحالة» (docs/SAAS-DESIGN.md §5.6): the API itself (GET /api/public/health + the release), the
 * provisioning queue (centers being provisioned or failed), the open alerts, and from GET API.platform.health
 * (PlatformHealthDto, A3) the OTP sends against their daily budgets, the site renderer's cache and purges, the platform
 * DB connections and the periodic jobs. An older API without that route: each part says it is not exposed, and the
 * queue comes from the engine. «إعادة تهيئة المراكز وحذفها» (center-wipe.ts; PlatformHealthDto.wipes, absent from an older
 * API): the live and failed wipe jobs (a job running for over 30 minutes is flagged «متوقفة») and the safety copies kept.
 */
@Component({
  selector: 'ecms-health-page',
  imports: [RouterLink, TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiIcon, TuiProgress, TuiStatus, PageHeader, StatusBadge, AlertsCard, ...I18N_PIPES],
  providers: [PLATFORM_SCOPE, ECMS_CARD_OPTIONS],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './health.page.html',
  styleUrl: './health.page.scss',
})
export class HealthPage {
  protected readonly TID = ADMIN_TID;
  protected readonly tenantStatus = TENANT_STATUS;
  private http = inject(HttpClient);
  private api = inject(AdminApi);
  private models = inject(ModelApi);
  protected readonly ctx = inject(AppContext);

  readonly loading = signal(false);
  readonly apiUp = signal<boolean | null>(null);
  readonly apiAt = signal<string | null>(null);
  readonly health = signal<PlatformHealthDto | null>(null);
  /** GET /api/platform/health is not served yet */
  readonly missing = signal(false);
  readonly queue = signal<QueueRow[]>([]);
  readonly alerts = signal<PlatformAlertItem[]>([]);
  readonly checkedAt = signal<string | null>(null);
  protected readonly jobs = computed(() => this.health()?.jobs ?? []);
  /** Phase 7 (P7-B): the ad tracking relay's counters and the tag pages' CSP reports (absent from an older API) */
  protected readonly tracking = computed(() => this.health()?.tracking ?? null);
  /** the wipe jobs and the safety copies (absent from an older API) */
  protected readonly wipes = computed(() => this.health()?.wipes ?? null);
  private readonly i18n = inject(I18nService);
  protected readonly dbUse = computed(() => {
    const db = this.health()?.db;
    return db && db.max ? Math.round((db.total / db.max) * 100) : null;
  });

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    await Promise.all([this.loadApi(), this.loadHealth(), this.loadAlerts()]);
    this.checkedAt.set(new Date().toISOString());
    this.loading.set(false);
  }

  private async loadApi(): Promise<void> {
    try {
      const r = await firstValueFrom(this.http.get<{ ok: boolean; at: string }>(API.health));
      this.apiUp.set(!!r.ok);
      this.apiAt.set(r.at);
    } catch {
      this.apiUp.set(false);
    }
  }

  private async loadHealth(): Promise<void> {
    if (healthRouteMissing) {
      this.missing.set(true);
      return this.loadQueueFromEngine();
    }
    try {
      const h = await firstValueFrom(this.api.health());
      this.health.set(h);
      this.missing.set(false);
      this.queue.set(h.provisioning.map((p) => ({ tenantId: p.tenantId, slug: p.slug, name: null, status: p.status, error: p.error, since: p.since })));
      return;
    } catch (e) {
      this.health.set(null);
      this.missing.set(isMissingEndpoint(e));
      healthRouteMissing = this.missing();
    }
    await this.loadQueueFromEngine();
  }

  /** centers whose provisioning runs or failed, from the engine (the platform `tenant` model) */
  private async loadQueueFromEngine(): Promise<void> {
    try {
      const r = await firstValueFrom(this.models.search<{ slug: string; nameAr: string; status: string; migrationError: string | null; createdAt: string | null }>('tenant', {
        domain: { or: [['status', 'in', ['provisioning', 'failed']], ['migrationError', 'set']] }, fields: ['slug', 'nameAr', 'status', 'migrationError', 'createdAt'],
        order: 'id desc', limit: 50,
      }));
      this.queue.set(r.records.map((t) => ({ tenantId: t.id, slug: t.slug, name: t.nameAr, status: t.status, error: t.migrationError, since: t.createdAt })));
    } catch {
      this.queue.set([]);
    }
  }

  private async loadAlerts(): Promise<void> {
    try {
      const r = await firstValueFrom(this.models.search('ops-alert', { domain: ['ackedAt', 'not set'], order: 'lastAt desc', limit: 50 }));
      this.alerts.set(sortAlerts(r.records.map(alertFromRecord)));
    } catch {
      this.alerts.set([]);
    }
  }

  /** OTP_DELIVERY values with their own words (platform.health.delivery.*) */
  protected knownDelivery(mode: string): boolean {
    return mode === 'off' || mode === 'log' || mode === 'odoo';
  }

  /** a wipe job's step in words (an unknown one as it is) */
  protected stepLabel(step: string | null): string {
    if (!step) return '—';
    const l = TENANT_WIPE_STEP_LABELS[step as TenantWipeStep];
    return l ? this.i18n.l(l) : step;
  }

  protected dumpSize(bytes: number): string {
    return sizeText(bytes, this.i18n.lang());
  }

  protected otpPct(sent: number, budget: number | null): number {
    return budget ? Math.min(100, Math.round((sent / budget) * 100)) : 0;
  }
}
