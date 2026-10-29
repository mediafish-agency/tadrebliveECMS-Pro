import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { NgComponentOutlet } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TuiButton, TuiIcon, TuiTitle } from '@taiga-ui/core';
import { TuiAvatar, TuiSkeleton } from '@taiga-ui/kit';
import { TuiCardLarge, TuiHeader } from '@taiga-ui/layout';
import { ECMS_CARD_OPTIONS } from '../../core/ui/card-options';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { API, TID, canCollectAtPos, canReadAccounts, isTeacherLimited, round2, type AccDashboard, type DashboardData, type OnboardingState } from '@ecms/shared';
import { AuthService } from '../../core/auth/auth.service';
import { AppContext } from '../../core/context/app-context';
import { I18N_PIPES, MoneyPipe, NumPipe } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EmptyState } from '../../shared/ui/empty-state';
import { KpiCard } from '../../shared/ui/kpi-card';
import { PHASE_ICON, injectCairoClock, sessionPhase } from '@ecms/client/attendance/session-phase';
import { PaymentDialogs } from '../payments/payment-dialogs';
import { CollectionsChart } from './collections-chart';
import { netCollections } from './dashboard-figures';

type Tone = 'primary' | 'ok' | 'warn' | 'bad' | 'info';

/** The API may report the rate as a fraction (0..1) or a percentage (0..100). */
function toPercent(rate: number | null): number | null {
  if (rate === null || !Number.isFinite(rate)) return null;
  return Math.round(rate <= 1 ? rate * 100 : rate);
}
/** label / hint are keys under dashboard.kpi.* (translated in the template) */
interface Kpi {
  key: string;
  label: string;
  value: string;
  icon: string;
  tone: Tone;
  hint: { key: string; params: Record<string, unknown> } | null;
  link: string | null;
  /** the link's query parameters */
  query?: Record<string, string>;
  /** a word in place of a figure: its key under dashboard.kpi (translated by the template) */
  valueKey?: string;
}

/** Home dashboard: greeting, KPI cards, today's sessions, top overdue students, collections chart, quick actions. */
/** KPI tiles about money (hidden for users who never see money). */
const MONEY_TILES: ReadonlySet<string> = new Set(['collectedMonth', 'overdue']);

@Component({
  selector: 'ecms-home',
  imports: [
    NgComponentOutlet, RouterLink, TuiAvatar, TuiButton, TuiCardLarge, TuiHeader, TuiIcon, TuiSkeleton, TuiTitle, TranslocoDirective, KpiCard, EmptyState,
    CollectionsChart, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('dashboard', 'attendance'), MoneyPipe, NumPipe, ECMS_CARD_OPTIONS],
  host: { class: 'ecms-canvas' },
  templateUrl: './home.page.html',
  styleUrl: './home.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HomePage {
  private http = inject(HttpClient);
  private paymentDialogs = inject(PaymentDialogs);
  private auth = inject(AuthService);
  private ctx = inject(AppContext);
  private i18n = inject(I18nService);
  private money = inject(MoneyPipe);
  private num = inject(NumPipe);
  protected readonly TID = TID;
  protected readonly phaseIcon = PHASE_ICON;
  protected readonly clock = injectCairoClock();

  readonly dashboard = rxResource({ stream: () => this.http.get<DashboardData>(API.dashboard) });
  readonly data = computed(() => (this.dashboard.hasValue() ? this.dashboard.value() : null));

  /**
   * «الحسابات» (accounting.ts): this month's net profit and the cash position (every treasury's balance), only for acc:read
   * (never a teacher-limited user); a center whose history is not posted yet shows none.
   */
  readonly canAccounts = computed(() => canReadAccounts(this.auth.user()) && !this.ctx.isPlatform());
  readonly accounts = rxResource({
    params: () => (this.canAccounts() ? true : undefined),
    stream: () => this.http.get<AccDashboard>(API.acc.dashboard),
  });
  private readonly accData = computed(() => (this.accounts.hasValue() && this.accounts.value().live ? this.accounts.value() : null));
  /** accounting has not started (the go-live step): one tile «لم تبدأ بعد» in place of the figures */
  private readonly accNotLive = computed(() => this.accounts.hasValue() && !this.accounts.value().live);

  /**
   * «ابدأ مركزك خطوة بخطوة» (onboarding.ts): the owner's checklist on a new center — where the signup handoff lands
   * (docs/SAAS-DESIGN.md §5.4). Asked for only by the owner; its card (onboarding-checklist.ts) is a chunk of its own,
   * imported only once the API says it is visible (an established center never downloads it). A dynamic import and
   * NgComponentOutlet, like model-host's form overrides — not `@defer`, whose runtime would add ~6 kB to the initial bundle.
   */
  readonly onboarding = rxResource({
    params: () => (this.auth.user()?.isOwner && !this.ctx.isPlatform() ? true : undefined),
    stream: () => this.http.get<OnboardingState>(API.onboarding.state),
  });
  readonly onboardingState = computed(() => (this.onboarding.hasValue() && this.onboarding.value()?.visible ? this.onboarding.value() : null));
  protected readonly onboardingCard = resource({
    params: () => (this.onboardingState() ? true : undefined),
    loader: () => import('./onboarding-checklist').then((m) => m.OnboardingChecklist),
  });
  /** the card hands back the state after «إخفاء القائمة» (hidden) */
  protected readonly onboardingChanged = (s: OnboardingState) => this.onboarding.set(s);

  /** «تحصيل»: payment:collect, never a teacher-limited user */
  readonly canCollect = computed(() => canCollectAtPos(this.auth.user()));
  /**
   * Money figures (the collected / overdue tiles, «المتأخرون في السداد», the collections chart): only for the finance users
   * the API sends them to — never a teacher-limited user, whose links to the payments and charges lists would be 403.
   */
  readonly showMoney = computed(() => {
    const u = this.auth.user();
    return !!u && !isTeacherLimited(u) && this.auth.canAny('report:finance', 'payment:read', 'payment:collect');
  });
  readonly canCreateStudent = computed(() => this.auth.can('student:create'));
  readonly canImport = computed(() => this.auth.can('student:import'));

  readonly userName = computed(() => this.auth.user()?.name?.split(/\s+/)[0] ?? '');
  /** translation key; translated in the template so it updates once the scope file is loaded */
  readonly greetingKey = computed(() => (Number(this.clock().time.slice(0, 2)) < 12 ? 'dashboard.greeting.morning' : 'dashboard.greeting.evening'));
  readonly centerName = computed(() => {
    const t = this.ctx.tenant();
    if (!t) return '';
    return this.i18n.lang() === 'en' && t.nameEn ? t.nameEn : t.nameAr;
  });

  readonly kpis = computed<Kpi[]>(() => {
    const d = this.data();
    if (!d) return [];
    const live = d.todaySessions.filter((s) => sessionPhase(s, this.clock()) === 'live').length;
    const rate = toPercent(d.attendanceRate7d);
    const n = (v: number) => this.num.transform(v);
    // Signal discipline: neutral tiles are charcoal ('primary'); status colours only where they signal something
    // (attendance below 75 %), and red only on the money-overdue tile when something is actually overdue.
    const tiles: Kpi[] = [
      {
        key: 'activeStudents', label: 'activeStudents', value: n(d.activeStudents), icon: 'graduation-cap', tone: 'primary', link: '/m/student',
        hint: d.newStudentsThisMonth ? { key: 'newThisMonth', params: { n: this.num.transform(d.newStudentsThisMonth, 0, 'signed') } } : null,
      },
      {
        key: 'todaySessions', label: 'todaySessions', value: n(d.todaySessions.length), icon: 'calendar', tone: 'primary', link: '/attendance',
        hint: live ? { key: 'liveNow', params: { n: n(live) } } : null,
      },
      {
        key: 'attendanceRate', label: 'attendanceRate', value: rate === null ? '—' : this.num.transform(rate, 2, 'percent'), icon: 'clipboard-check',
        tone: rate !== null && rate < 75 ? 'warn' : 'primary', hint: { key: 'last7Days', params: {} }, link: null,
      },
      // net of refunds («استرداد»): the API keeps collected* gross and sends the refunded totals beside them
      d.refundedThisMonth > 0
        ? {
          key: 'collectedMonth', label: 'collectedMonthNet', value: this.money.transform(round2(d.collectedThisMonth - d.refundedThisMonth)),
          icon: 'banknote', tone: 'primary', hint: { key: 'refundedMonth', params: { amount: this.money.transform(d.refundedThisMonth) } }, link: '/m/payment',
        }
        : {
          key: 'collectedMonth', label: 'collectedMonth', value: this.money.transform(d.collectedThisMonth), icon: 'banknote', tone: 'primary',
          hint: { key: 'collectedToday', params: { amount: this.money.transform(d.collectedToday) } }, link: '/m/payment',
        },
      {
        key: 'overdue', label: 'overdue', value: this.money.transform(d.overdueAmount), icon: 'clock-alert',
        tone: d.overdueAmount > 0 ? 'bad' : 'primary',
        hint: d.overdueStudents ? { key: 'overdueStudents', params: { n: n(d.overdueStudents) } } : null, link: '/m/installment',
      },
    ];
    const acc = this.accData();
    if (acc) {
      tiles.push(
        {
          key: 'netProfitMonth', label: acc.net >= 0 ? 'netProfitMonth' : 'netLossMonth', value: this.money.transform(acc.net), icon: 'chart-line',
          tone: acc.net < 0 ? 'bad' : 'primary', link: '/accounting/reports', query: { kind: 'income-statement' },
          hint: { key: 'revenueExpenses', params: { revenue: this.money.transform(acc.revenue), expenses: this.money.transform(acc.expenses) } },
        },
        {
          key: 'cashPosition', label: 'cashPosition', value: this.money.transform(acc.cashTotal), icon: 'vault', tone: 'primary', link: '/accounting/treasuries',
          hint: acc.pendingExpenses > 0 ? { key: 'pendingExpenses', params: { amount: this.money.transform(acc.pendingExpenses) } } : null,
        },
      );
      // ACC-2: what the center owes its vendors (shown once there is any), the part due now as the hint
      if (acc.payables) {
        tiles.push({
          key: 'payables', label: 'payables', value: this.money.transform(acc.payables), icon: 'truck', tone: (acc.payablesDue ?? 0) > 0 ? 'bad' : 'primary',
          link: '/accounting/vendors',
          hint: (acc.payablesDue ?? 0) > 0 ? { key: 'payablesDue', params: { amount: this.money.transform(acc.payablesDue!) } } : null,
        });
      }
    } else if (this.accNotLive()) {
      tiles.push({
        key: 'accNotLive', label: 'accNotLive', value: '', valueKey: 'accNotLiveValue', icon: 'hourglass', tone: 'primary',
        link: '/accounting/settings', hint: { key: 'accNotLiveHint', params: {} },
      });
    }
    return this.showMoney() ? tiles : tiles.filter((k) => !MONEY_TILES.has(k.key));
  });

  /** placeholders for the KPI row while the dashboard loads */
  protected readonly kpiSkeleton = computed(() =>
    ['activeStudents', 'todaySessions', 'attendanceRate', 'collectedMonth', 'overdue'].filter((k) => this.showMoney() || !MONEY_TILES.has(k)));

  /** collections per month net of refunds (the chart and its total) */
  readonly netMonths = computed(() => netCollections(this.data()?.collectionsByMonth ?? []));
  /** some charted month has refunds: the chart is titled «صافي التحصيل» */
  readonly hasRefunds = computed(() => (this.data()?.collectionsByMonth ?? []).some((m) => (m.refunded ?? 0) > 0));
  /** total of the charted months (chart card header) */
  readonly chartTotal = computed(() => round2(this.netMonths().reduce((s, m) => s + m.amount, 0)));

  /** «أحمد محمد» → «أم» (avatar initials) */
  protected initials(name: string): string {
    return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w.charAt(0)).join('');
  }

  readonly sessions = computed(() =>
    (this.data()?.todaySessions ?? []).map((s) => ({ ...s, phase: sessionPhase(s, this.clock()) })).sort((a, b) => a.startTime.localeCompare(b.startTime)),
  );

  collect(student?: { studentId: number; name: string; overdue: number }) {
    void this.paymentDialogs
      .receivePayment(student ? { studentId: student.studentId, studentName: student.name, amount: student.overdue } : {})
      .then((r) => r && this.dashboard.reload());
  }
}
