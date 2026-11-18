import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiHint, TuiIcon, TuiNotification } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import {
  LMS_ACCOUNT_SOURCES, LMS_ENVIRONMENT_LABELS, LMS_LINKS, LMS_STATUS_REASONS, LMS_SUBSCRIPTION_TYPES, LMS_SYNC_STATUSES, TID, isLmsSyncStatus,
  lmsStatusOptions, lmsSubscriptionModel, type LmsEnvironment, type LmsSubscriptionRow, type LmsSyncStatus, type M2O,
} from '@ecms/shared';
import { ModelApi } from '../../core/api/model-api.service';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { PageTitle } from '../../core/layout/page-title.service';
import { EmptyState } from '../../shared/ui/empty-state';
import { StatusBadge } from '../../shared/ui/status-badge';
import { LmsRowActions } from './lms-actions';
import { LmsApi } from './lms-api';
import { LmsStatusService } from './lms-status.service';
import { rowActions, rowLabel } from './lms-summary';
import { openResolveAccount } from './resolve-account.dialog';

const m2o = (v: unknown): M2O | null => (v && typeof v === 'object' && 'id' in v ? (v as M2O) : null);
const str = (v: unknown): string | null => (v == null || v === '' ? null : String(v));

/** Statuses where finding the student's account is the next step («حل الحساب»). */
const ACCOUNT_STATUSES: readonly LmsSyncStatus[] = ['no_account', 'ambiguous', 'pending', 'failed'];

/**
 * FORM_OVERRIDES['lms-subscription'] (/m/lms-subscription/:id): one «اشتراك المنصة» row, read-only. The engine record
 * (registry fields) is completed with the row of GET API.lms.student (current environment + instance) for the actions
 * the server allows: «إعادة المحاولة» (confirms a retry in doubt), «بحث في المنصة» (account lookup → «رقم حساب المنصة»),
 * «تخطي», «إيقاف مؤقت» / «استئناف» (the course's hold: «موقوف مؤقتًا», who, when, why), and «فتح الطالب» (the student's
 * «المنصة» tab). Rows of an older environment / instance are frozen: no actions.
 */
@Component({
  selector: 'ecms-lms-subscription-form',
  imports: [
    RouterLink, TranslocoDirective, TuiBadge, TuiButton, TuiButtonLoading, TuiHint, TuiIcon, TuiNotification, TuiSkeleton, EmptyState, StatusBadge,
    ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('lms')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page form-page enter" *transloco="let t">
      <header class="bar">
        <nav class="crumbs" [attr.aria-label]="t('lms.form.crumbs')">
          <a class="crumb" [routerLink]="listUrl">{{ t('lms.subs.title') }}</a>
          <h1 class="signal-title cur">
            @if (view(); as v) { <bdi class="name">{{ v.studentName || ('#' + v.studentId) }}</bdi> }
            @else { <span class="title-skel" [tuiSkeleton]="true">— — — — — —</span> }
          </h1>
        </nav>
      </header>

      @if (record.error() && !record.hasValue()) {
        <div class="card">
          <ecms-empty-state icon="search-x" [title]="t('lms.form.notFound')" [message]="t('lms.form.notFoundHint')">
            <a tuiButton appearance="secondary" iconStart="@tui.arrow-left" class="rtl-flip-icon" [routerLink]="listUrl">{{ t('lms.form.back') }}</a>
          </ecms-empty-state>
        </div>
      } @else if (view(); as v) {
        <div class="card sheet">
          <div class="head">
            <div class="status-block">
              <span class="badges">
                <ecms-status-badge [value]="v.status" [options]="statusOptions" [attr.data-testid]="TID.lms.status(v.status)" />
                @if (row()?.hold; as h) {
                  <span tuiBadge size="m" appearance="warning" class="held" [tuiHint]="t('lms.hold.chipHint')" [attr.data-testid]="TID.lms.student.held(row()!.id)">
                    <tui-icon icon="@tui.circle-pause" />{{ t('lms.hold.chip') }}</span>
                }
              </span>
              <p class="status-hint">{{ statusHint(v.status) }}</p>
              @if (v.reason) { <p class="reason"><tui-icon icon="@tui.info" /><bdi>{{ v.reason }}</bdi></p> }
              @if (acts()?.needsSync; as dir) {
                <p class="reason sync"><tui-icon [icon]="dir === 'off' ? '@tui.circle-minus' : '@tui.circle-plus'" />{{ t('lms.student.needsSync.' + dir) }}</p>
              }
            </div>
            <div class="actions" role="group" [attr.aria-label]="t('lms.form.actions')">
              @if (acts()?.retry) {
                <button tuiButton type="button" [appearance]="acts()?.accountFirst ? 'secondary' : 'accent'" size="s" iconStart="@tui.rotate-cw" [loading]="busy() === 'retry'" [disabled]="!!busy()"
                        (click)="retry()" [attr.data-testid]="TID.lms.subscriptions.retry">{{ t('lms.actions.retry') }}</button>
              }
              @if (canResolve()) {
                <button tuiButton type="button" [appearance]="acts()?.accountFirst ? 'accent' : 'secondary'" size="s" iconStart="@tui.user-round-search" [disabled]="!!busy()"
                        (click)="resolve()" [attr.data-testid]="TID.lms.subscriptions.resolveAccount">{{ t('lms.form.resolve') }}</button>
              }
              @if (acts()?.release) {
                <button tuiButton type="button" appearance="accent" size="s" iconStart="@tui.circle-play" [loading]="busy() === 'release'" [disabled]="!!busy()"
                        (click)="release()" [attr.data-testid]="TID.lms.student.release(row()!.id)">{{ t('lms.actions.release') }}</button>
              }
              @if (acts()?.skip) {
                <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.skip-forward" [loading]="busy() === 'skip'" [disabled]="!!busy()"
                        (click)="skip()" [attr.data-testid]="TID.lms.subscriptions.skip">{{ t('lms.actions.skip') }}</button>
              }
              @if (acts()?.hold) {
                <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.circle-pause" [loading]="busy() === 'hold'" [disabled]="!!busy()"
                        (click)="hold()" [attr.data-testid]="TID.lms.student.hold(row()!.id)">{{ t('lms.actions.hold') }}</button>
              }
              <a tuiButton appearance="flat" size="s" iconStart="@tui.graduation-cap" [routerLink]="['/m/student', v.studentId]" [queryParams]="{ tab: 'lms' }"
                 [attr.data-testid]="TID.lms.subscriptions.openStudent">{{ t('lms.form.openStudent') }}</a>
            </div>
          </div>

          @if (v.inDoubt) {
            <div tuiNotification appearance="warning" size="s" icon="@tui.hourglass">{{ t('lms.form.inDoubt') }}</div>
          }
          @if (!v.current) {
            <div tuiNotification appearance="neutral" size="s" icon="@tui.archive">{{ t('lms.form.frozen') }}</div>
          }

          <dl class="kv">
            <dt>{{ t('lms.form.month') }}</dt><dd>{{ v.periodMonth | appDate: 'month' }}</dd>
            <dt>{{ t('lms.form.course') }}</dt>
            <dd>@if (v.courseName) { <bdi>{{ v.courseName }}</bdi> } @else { — }@if (v.groupName) { <span class="sub"> · <bdi>{{ v.groupName }}</bdi></span> }</dd>
            @if (v.gradeName || v.subjectName) {
              <dt>{{ t('lms.form.grade') }}</dt>
              <dd><bdi>{{ v.gradeName }}</bdi>@if (v.subjectName) { <span class="sub"> · <bdi>{{ v.subjectName }}</bdi></span> }</dd>
            }
            @if (row()?.hold; as h) {
              <dt>{{ t('lms.form.hold') }}</dt>
              <dd>
                {{ h.by ? t('lms.hold.by', { by: h.by, when: (h.at | appDate: 'datetime') }) : t('lms.hold.at', { when: (h.at | appDate: 'datetime') }) }}
                @if (h.reason) { <span class="sub"> · {{ t('lms.hold.reasonLine') }} <bdi>{{ h.reason }}</bdi></span> }
              </dd>
            }
            <dt>{{ t('lms.form.account') }}</dt>
            <dd>
              @if (v.accountNumber) { <bdi dir="ltr" class="num">{{ v.accountNumber }}</bdi> } @else { — }
              @if (v.accountSource) { <span class="sub"> · {{ v.accountSource }}</span> }
            </dd>
            <dt>{{ t('lms.form.subscriptionId') }}</dt>
            <dd>@if (v.subscriptionId) { <bdi dir="ltr" class="num">{{ v.subscriptionId }}</bdi> } @else { — }@if (v.subscriptionType) { <span class="sub"> · {{ v.subscriptionType }}</span> }</dd>
            <dt>{{ t('lms.form.period') }}</dt>
            <dd>@if (v.startDate || v.endDate) { <bdi dir="ltr">{{ v.startDate | appDate }} – {{ v.endDate | appDate }}</bdi> } @else { — }</dd>
            @if (v.subscribedAt) { <dt>{{ t('lms.form.subscribedAt') }}</dt><dd>{{ v.subscribedAt | appDate: 'datetime' }}</dd> }
            <dt>{{ t('lms.form.attempts') }}</dt>
            <dd>{{ v.attempts | num }}@if (v.lastAttemptAt) { <span class="sub"> · {{ t('lms.form.lastAttempt', { when: (v.lastAttemptAt | appDate: 'datetime') }) }}</span> }</dd>
            @if (v.nextAttemptAt) { <dt>{{ t('lms.form.nextAttempt') }}</dt><dd>{{ v.nextAttemptAt | appDate: 'datetime' }}</dd> }
            @if (v.lastError) { <dt>{{ t('lms.form.lastError') }}</dt><dd class="err"><bdi>{{ v.lastError }}</bdi>@if (v.lastCode) { <span class="sub"> ({{ v.lastCode }})</span> }</dd> }
            <dt>{{ t('lms.form.environment') }}</dt><dd>{{ v.environment }}</dd>
            @if (v.updatedAt) { <dt>{{ t('lms.form.updatedAt') }}</dt><dd>{{ v.updatedAt | appDate: 'datetime' }}</dd> }
          </dl>
        </div>
      } @else {
        <div class="card sheet" aria-busy="true">
          @for (i of [1, 2, 3, 4, 5]; track i) { <div class="sk"><span [tuiSkeleton]="true">— — — —</span><span [tuiSkeleton]="true">— — — — — — — —</span></div> }
        </div>
      }
    </section>
  `,
  styles: `
    .bar { display: flex; align-items: center; min-block-size: 48px; }
    .crumbs { display: flex; align-items: center; gap: 10px; flex: 1 1 0; min-inline-size: 0; }
    .crumb { flex: none; max-inline-size: 45%; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; font: var(--ecms-font-title);
      font-weight: 400; color: var(--ecms-text-2); text-decoration: none;
      &:hover, &:focus-visible { color: var(--ecms-link); text-decoration: underline; text-underline-offset: 4px; } }
    .cur { margin: 0; min-inline-size: 0; overflow: clip visible; color: var(--ecms-text); }
    .name { min-inline-size: 0; overflow: clip visible; text-overflow: ellipsis; white-space: nowrap; }
    .title-skel { display: inline-block; min-inline-size: 160px; }
    .sheet { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: var(--ecms-space-3);
      padding-block-end: var(--ecms-space-4); border-block-end: 1px solid var(--ecms-border); }
    .status-block { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; min-inline-size: 0; flex: 1 1 280px; }
    .badges { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .held { gap: 4px; tui-icon { font-size: 16px; } }
    .status-hint { margin: 0; color: var(--ecms-text-2); font: var(--ecms-font-label); font-weight: 400; }
    .reason.sync { color: var(--ecms-info); tui-icon { color: currentColor; } }
    .reason { margin: 0; display: flex; align-items: center; gap: 6px; color: var(--ecms-text); font: var(--ecms-font-caption);
      tui-icon { font-size: 14px; color: var(--ecms-text-3); } }
    .actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .sub { color: var(--ecms-text-2); font-weight: 400; }
    .num { font-variant-numeric: tabular-nums; }
    .err { color: var(--ecms-bad); font-weight: 400; }
    .sk { display: grid; grid-template-columns: 160px 1fr; gap: var(--ecms-space-4); }
    @media (max-width: 599.98px) {
      .actions { inline-size: 100%; > * { flex: 1 1 auto; } }
      .crumb { font: var(--ecms-font-heading); font-weight: 400; }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LmsSubscriptionForm {
  /** 'new' or the numeric id (passed by the engine's form host) */
  readonly recordId = input.required<string>();
  protected readonly TID = TID;
  protected readonly listUrl = LMS_LINKS.subscriptions;
  protected readonly statusOptions = lmsStatusOptions();
  private models = inject(ModelApi);
  private api = inject(LmsApi);
  private lms = inject(LmsStatusService);
  private actions = inject(LmsRowActions);
  private dialogs = inject(EcmsDialogs);
  private i18n = inject(I18nService);
  private pageTitle = inject(PageTitle);

  private readonly version = signal(0);
  private readonly id = computed(() => {
    const n = Number(this.recordId());
    return Number.isInteger(n) && n > 0 ? n : null;
  });
  protected readonly record = rxResource({
    params: () => (this.id() ? { id: this.id()!, v: this.version() } : undefined),
    stream: ({ params }) => this.models.get('lms-subscription', params.id),
  });
  private readonly studentId = computed(() => (this.record.hasValue() ? (m2o(this.record.value()['studentId'])?.id ?? null) : null));
  /** the full row (actions) when it belongs to the current environment + instance and the user has lms:sync */
  protected readonly student = rxResource({
    params: () => (this.studentId() && this.lms.canSync() ? { id: this.studentId()!, v: this.version() } : undefined),
    stream: ({ params }) => this.api.student(params.id),
  });
  readonly row = computed<LmsSubscriptionRow | null>(() =>
    this.student.hasValue() ? (this.student.value().rows.find((r) => r.id === this.id()) ?? null) : null,
  );
  readonly busy = signal<'retry' | 'skip' | 'hold' | 'release' | null>(null);
  readonly canResolve = computed(() => {
    const r = this.row();
    return !!r && ACCOUNT_STATUSES.includes(r.status);
  });

  /** retry (lmsCanRetry) / skip / which action leads, and whether the LMS side still differs from the month */
  readonly acts = computed(() => {
    const r = this.row();
    return r ? rowActions(r, this.lms.canSync()) : null;
  });

  /** what the page shows: the full row's values over the engine record's */
  readonly view = computed(() => {
    if (!this.record.hasValue()) return null;
    const rec = this.record.value();
    const r = this.row();
    const student = m2o(rec['studentId']);
    const status = (r?.status ?? (isLmsSyncStatus(rec['status']) ? rec['status'] : 'pending')) as LmsSyncStatus;
    const reasonRaw = r?.statusReason ?? str(rec['statusReason']);
    const known = reasonRaw ? LMS_STATUS_REASONS[reasonRaw as keyof typeof LMS_STATUS_REASONS] : undefined;
    const env = (r?.environment ?? str(rec['environment']) ?? 'test') as LmsEnvironment;
    const source = r?.accountSource ?? null;
    const type = r?.subscriptionType ?? null;
    return {
      studentId: student?.id ?? r?.studentId ?? 0,
      studentName: student?.display ?? null,
      periodMonth: r?.periodMonth ?? str(rec['periodMonth']),
      courseName: r?.courseName ?? str(rec['courseName']),
      groupName: r?.lmsGroupName ?? str(rec['lmsGroupName']),
      gradeName: m2o(rec['gradeId'])?.display ?? null,
      subjectName: m2o(rec['subjectId'])?.display ?? null,
      status,
      // «موقوف مؤقتًا» already says the hold's own reason
      reason: r?.hold && reasonRaw === 'staff_hold' ? null : known ? this.i18n.l(known) : reasonRaw,
      accountNumber: r?.accountNumber ?? str(rec['accountNumber']),
      accountSource: source ? this.i18n.l(LMS_ACCOUNT_SOURCES[source]) : null,
      subscriptionId: r?.subscriptionId ?? str(rec['subscriptionId']),
      subscriptionType: type ? this.i18n.l(LMS_SUBSCRIPTION_TYPES[type]) : null,
      startDate: r?.startDate ?? str(rec['startDate']),
      endDate: r?.endDate ?? str(rec['endDate']),
      subscribedAt: r?.subscribedAt ?? null,
      attempts: r?.attempts ?? Number(rec['attempts'] ?? 0),
      lastAttemptAt: r?.lastAttemptAt ?? null,
      nextAttemptAt: r?.nextAttemptAt ?? null,
      lastError: r?.lastError ?? str(rec['lastError']),
      lastCode: r?.lastCode ?? null,
      inDoubt: !!r?.inDoubt,
      environment: this.i18n.l(LMS_ENVIRONMENT_LABELS[env]?.label),
      updatedAt: r?.updatedAt ?? str(rec['updatedAt']),
      /** a row of the current scope (the student endpoint lists only those); unknown while it loads */
      current: !this.student.hasValue() || !!r || !this.lms.canSync(),
    };
  });

  constructor() {
    // document title: the student's name once known, «اشتراك منصة» until then
    effect(() => this.pageTitle.set(this.view()?.studentName || this.i18n.l(lmsSubscriptionModel.label.one)));
  }

  protected statusHint(s: LmsSyncStatus): string {
    return this.i18n.l(LMS_SYNC_STATUSES[s]?.hint);
  }

  async retry(): Promise<void> {
    const r = this.row();
    if (!r) return;
    this.busy.set('retry');
    try {
      if (await this.actions.retry(r)) this.reload();
    } finally {
      this.busy.set(null);
    }
  }

  async skip(): Promise<void> {
    const r = this.row();
    if (!r) return;
    this.busy.set('skip');
    try {
      if (await this.actions.skip(r, this.view()?.courseName ?? undefined)) this.reload();
    } finally {
      this.busy.set(null);
    }
  }

  /** «إيقاف مؤقت» of the row's course (HoldDialog) */
  async hold(): Promise<void> {
    const r = this.row();
    if (!r) return;
    this.busy.set('hold');
    try {
      if (await this.actions.hold(r, this.what())) this.reload();
    } finally {
      this.busy.set(null);
    }
  }

  /** «استئناف» */
  async release(): Promise<void> {
    const r = this.row();
    if (!r) return;
    this.busy.set('release');
    try {
      if (await this.actions.release(r, this.what())) this.reload();
    } finally {
      this.busy.set(null);
    }
  }

  /** «الشهر · الدورة» for the confirm dialogs */
  private what(): string | undefined {
    const v = this.view();
    return (v && rowLabel(v, this.i18n.locale())) || undefined;
  }

  async resolve(): Promise<void> {
    const v = this.view();
    const s = this.student.hasValue() ? this.student.value() : null;
    if (!v || !s) return;
    const r = await openResolveAccount(this.dialogs, this.i18n.t('lms.resolve.title'), {
      studentId: v.studentId,
      studentName: v.studentName,
      current: s.effective?.accountNumber ?? null,
    });
    if (r) {
      void this.lms.reload();
      this.reload();
    }
  }

  private reload(): void {
    this.version.update((n) => n + 1);
  }
}
