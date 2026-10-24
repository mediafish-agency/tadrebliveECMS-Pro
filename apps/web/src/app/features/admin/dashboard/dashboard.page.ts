import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon, TuiTitle } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiSkeleton, TuiStatus } from '@taiga-ui/kit';
import { TuiCardLarge, TuiHeader } from '@taiga-ui/layout';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { LEAD_STATUS_OPTIONS, UTM_CHANNEL_OPTIONS, cairoToday, type PlatformDashboardDto, type PlatformKpi } from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { I18N_PIPES, MoneyPipe, NumPipe } from '../../../core/i18n/pipes';
import { ltrNumber } from '@ecms/client/i18n/ltr-number';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { ECMS_CARD_OPTIONS } from '../../../core/ui/card-options';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { KpiCard } from '../../../shared/ui/kpi-card';
import { StatusBadge } from '../../../shared/ui/status-badge';
import { AdminApi, isMissingEndpoint } from '../admin-api';
import { ADMIN_TID } from '../admin-tid';
import { PLATFORM_SCOPE } from '../platform-api';
import { PlatformAccess } from '../platform-access';
import { AlertsCard } from './alerts-card';
import {
  KPI_META, KPI_SECOND_LINE, SERIES_CHARTS, activationFigure, addDays, alertFromRecord, fallbackDashboard, funnelRows, kpiByKey, kpiDelta, kpiGroups, kpiTone,
  leadStatusRows,
  seriesPoints, vitalRating, type VitalKey, type VitalRating,
} from './dashboard-figures';
import { SeriesChart } from './series-chart';
import { TotpNudge } from '../security/totp-nudge';

const VITAL_APPEARANCE: Record<VitalRating, string> = { good: 'positive', needs: 'warning', poor: 'negative', unknown: 'neutral' };
const VITAL_ICON: Record<VitalRating, string> = { good: 'circle-check', needs: 'triangle-alert', poor: 'circle-x', unknown: 'circle-help' };

/**
 * /admin/dashboard «لوحة المتابعة» (docs/SAAS-DESIGN.md §5.6): the KPI tiles (shared kpi-card), «يحتاج إلى متابعة»
 * (open ops alerts with «إغلاق التنبيه»), the signup funnel with the new centers' activation under it («بدء العمل خلال 3
 * أيام»), the 90-day small multiples from platform_metrics_daily,
 * leads by status, «حسب المصدر — آخر 30 يومًا» (Phase 7: leads and signups per ad channel, the centers created and the
 * ones that paid) and the public sites' Web Vitals (p75). Data: GET API.platform.dashboard (A3). While that endpoint is
 * missing, the page builds what the engine can answer (subscriptions by state, leads by status, open alerts) and says
 * that the rest is not available yet.
 */
@Component({
  selector: 'ecms-admin-dashboard-page',
  imports: [
    RouterLink, TranslocoPipe, TuiBadge, TuiButton, TuiButtonLoading, TuiCardLarge, TuiHeader, TuiIcon, TuiSkeleton, TuiStatus, TuiTitle,
    PageHeader, EmptyState, KpiCard, StatusBadge, AlertsCard, SeriesChart, TotpNudge, ...I18N_PIPES,
  ],
  providers: [PLATFORM_SCOPE, ECMS_CARD_OPTIONS, MoneyPipe, NumPipe],
  host: { class: 'ecms-canvas' },
  templateUrl: './dashboard.page.html',
  styleUrl: './dashboard.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminDashboardPage {
  protected readonly TID = ADMIN_TID;
  protected readonly LEAD_STATUS_OPTIONS = LEAD_STATUS_OPTIONS;
  protected readonly KPI_META = KPI_META;
  protected readonly charts = SERIES_CHARTS;
  private api = inject(AdminApi);
  private models = inject(ModelApi);
  protected readonly i18n = inject(I18nService);
  protected readonly access = inject(PlatformAccess);
  private money = inject(MoneyPipe);
  private num = inject(NumPipe);

  /**
   * The sections the member's role may see, the rule A3's dashboard trims by (KPIs and the 90-day series need
   * `saas-subscription:read`, the funnel `signup:read`, leads `lead:read`, alerts `ops-alert:read`; Web Vitals are
   * everyone's): a hidden section is left out instead of showing «—» everywhere.
   */
  protected readonly show = computed(() => ({
    money: this.access.can('saas-subscription:read'),
    funnel: this.access.can('signup:read'),
    leads: this.access.can('lead:read'),
    alerts: this.access.can('ops-alert:read'),
  }));

  readonly data = signal<PlatformDashboardDto | null>(null);
  /** built from the engine: A3's dashboard endpoint is not served yet */
  readonly partial = signal(false);
  readonly loading = signal(false);
  readonly failed = signal(false);

  protected readonly kpiGroups = computed(() => kpiGroups(this.data()?.kpis));
  private readonly kpiMap = computed(() => kpiByKey(this.data()?.kpis));
  protected readonly funnel = computed(() => funnelRows(this.data()?.funnel));
  protected readonly funnelEmpty = computed(() => this.funnel().every((r) => !r.count));
  /** «بدء العمل خلال 3 أيام» under the funnel (sales.ts; tenant:read — null otherwise, or from an older API) */
  protected readonly activation = computed(() => activationFigure(this.data()?.activation));
  protected readonly leads = computed(() => leadStatusRows(this.data()?.leadsByStatus));
  protected readonly leadsTotal = computed(() => this.leads().reduce((n, r) => n + r.count, 0));
  protected readonly series = computed(() => {
    const s = this.data()?.series ?? [];
    return this.charts.map((c) => ({ ...c, points: seriesPoints(s, c.key) }));
  });
  protected readonly vitals = computed(() => {
    const v = this.data()?.webVitals;
    const row = (key: VitalKey, value: number | null | undefined) => ({ key, value: value ?? null, rating: vitalRating(key, value) });
    return [row('lcp', v?.lcpMs), row('inp', v?.inpMs), row('cls', v?.cls)];
  });
  protected readonly vitalSamples = computed(() => this.data()?.webVitals.samples ?? 0);
  /** «حسب المصدر»: every channel's row with its label; `any` = at least one figure is non-zero */
  protected readonly sources = computed(() => {
    const rows = this.data()?.sources?.rows ?? [];
    const lang = this.i18n.lang();
    return rows.map((r) => ({ ...r, label: UTM_CHANNEL_OPTIONS.find((o) => o.value === r.channel)?.label[lang] ?? r.channel }));
  });
  protected readonly sourcesAny = computed(() => this.sources().some((r) => !!(r.leads || r.signups || r.centers || r.paying)));

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.failed.set(false);
    try {
      this.data.set(await firstValueFrom(this.api.dashboard()));
      this.partial.set(false);
    } catch (e) {
      if (isMissingEndpoint(e)) {
        this.data.set(await this.fromEngine());
        this.partial.set(true);
      } else {
        this.failed.set(!this.data());
      }
    } finally {
      this.loading.set(false);
    }
  }

  /** What the generic engine can tell while GET API.platform.dashboard is missing (each part degrades on its own). */
  private async fromEngine(): Promise<PlatformDashboardDto> {
    const today = cairoToday();
    const count = (model: string, domain: Parameters<ModelApi['search']>[1]['domain']) =>
      firstValueFrom(this.models.search(model, { domain, limit: 1, fields: ['id'] })).then((r) => r.total, () => 0);
    const [subs, paying, ending, leads, alerts] = await Promise.all([
      firstValueFrom(this.models.readGroup('saas-subscription', { groupBy: ['state'] })).then((r) => r.groups, () => []),
      count('saas-subscription', { and: [['state', 'in', ['active', 'past_due']], ['billingMode', '=', 'invoice']] }),
      count('saas-subscription', { and: [['state', '=', 'trialing'], ['trialEndsAt', '<=', addDays(today, 7)]] }),
      firstValueFrom(this.models.readGroup('lead', { groupBy: ['status'] })).then((r) => r.groups, () => []),
      firstValueFrom(this.models.search('ops-alert', { domain: ['ackedAt', 'not set'], order: 'lastAt desc', limit: 20 }))
        .then((r) => r.records.map(alertFromRecord), () => []),
    ]);
    return fallbackDashboard({ subscriptionsByState: subs, paying, trialsEnding7d: ending, leadsByStatus: leads, alerts, now: new Date().toISOString() });
  }

  protected onAcked(id: number): void {
    const d = this.data();
    if (d) this.data.set({ ...d, alerts: d.alerts.filter((a) => a.id !== id) });
  }

  protected tone(k: PlatformKpi) {
    return kpiTone(k);
  }

  /** The tile's value in the user's numerals, read left to right; «—» when the API cannot tell yet; null = loading. */
  protected value(k: PlatformKpi): string | null {
    if (!this.data()) return null;
    if (k.value === null) return '—';
    switch (k.unit) {
      case 'egp': return this.money.transform(k.value);
      case 'pct': return this.num.transform(k.value, 1, 'percent');
      case 'ms': return this.num.transform(Math.round(k.value), 0);
      default: return this.num.transform(k.value, 0);
    }
  }

  /**
   * The tile's second line: another KPI for a tile that has one («90 يومًا: 41.2%»), else the trend against 30 days
   * earlier («+12.5% خلال 30 يومًا»), else nothing.
   */
  protected hint(k: PlatformKpi): string | null {
    const second = KPI_SECOND_LINE[k.key];
    if (second) {
      const s = this.kpiMap().get(second);
      return s && s.value !== null ? this.i18n.t(`platform.dashboard.secondLine.${second}`, { value: this.value(s) }) : null;
    }
    const delta = this.deltaText(k);
    return delta ? this.i18n.t('platform.dashboard.vsPrevious', { delta }) : null;
  }

  /** «+12.5%» against the same KPI 30 days earlier (sign and % inside one left-to-right number), or null */
  protected deltaText(k: PlatformKpi): string | null {
    const d = kpiDelta(k.value, k.previous);
    if (d === null) return null;
    const s = (d > 0 ? '+' : '') + new Intl.NumberFormat(this.i18n.locale(), { maximumFractionDigits: 1 }).format(d) + '%';
    return this.i18n.lang() === 'ar' ? ltrNumber(s) : s;
  }


  protected vitalAppearance(r: VitalRating): string {
    return VITAL_APPEARANCE[r];
  }
  protected vitalIcon(r: VitalRating): string {
    return VITAL_ICON[r];
  }
}
