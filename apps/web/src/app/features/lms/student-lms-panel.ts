import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, type AbstractControl, type ValidationErrors } from '@angular/forms';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiBadge, TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import {
  LMS_ACCOUNT_NUMBER_RE, LMS_ENVIRONMENT_LABELS, LMS_ERRORS, LMS_STATUS_REASONS, LMS_SYNC_STATUSES, TID, lmsStatusOptions,
  type LmsStudentLms, type LmsSubscriptionRow,
} from '@ecms/shared';
import { I18N_PIPES } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { StatusBadge } from '../../shared/ui/status-badge';
import { LmsRowActions } from './lms-actions';
import { LmsApi } from './lms-api';
import { LmsStatusService } from './lms-status.service';
import { accountLine, cleanAccountNumber, rowActions, rowLabel, rowTransitional, type RowActions } from './lms-summary';
import { openResolveAccount } from './resolve-account.dialog';

/**
 * While a row is syncing (rowTransitional: pending / removing / in doubt, a hold or a release settling), the tab
 * re-reads the student this often.
 */
const REFRESH_MS = 5000;
/** … and stops after this many refreshes without any change (a removal retried for hours must not poll forever). */
const MAX_IDLE_REFRESHES = 24;

/** «رقم حساب المنصة»: digits only (6–20) once spaces / dashes are removed; empty is allowed (nothing to save). */
export function lmsAccountValidator(c: AbstractControl<string | null>): ValidationErrors | null {
  const v = cleanAccountNumber(c.value);
  return v === null || LMS_ACCOUNT_NUMBER_RE.test(v) ? null : { lmsAccount: true };
}

/**
 * Student tab «المنصة» (lms:sync, while the integration is enabled): the student's «رقم حساب المنصة» (manual, always
 * wins; save / clear), the automatic match line («مطابَق تلقائيًا برقم محمول ولي الأمر»), «بحث في المنصة» (candidate
 * accounts, «استخدام هذا الحساب»), and one row per paid month of the current environment + instance with its status,
 * dates and the retry / skip / «إيقاف مؤقت» / «استئناف» actions the server allows. A month whose course staff hold shows
 * «موقوف مؤقتًا» with who held it, when and why.
 */
@Component({
  selector: 'ecms-student-lms-panel',
  imports: [
    ReactiveFormsModule, TranslocoDirective, TuiBadge, TuiButton, TuiButtonLoading, TuiHint, TuiIcon, TuiInput, TuiLabel, TuiNotification, TuiSkeleton,
    TuiTextfield, StatusBadge, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('lms')],
  template: `
    <div class="panel" *transloco="let t">
      <div class="toolbar">
        <h3 class="pane-title">{{ t('lms.student.title') }}</h3>
        @if (data(); as d) {
          <span tuiBadge size="m" appearance="neutral" class="env"><tui-icon [icon]="d.environment === 'test' ? '@tui.flask-conical' : '@tui.rocket'" />{{ envLabel(d.environment) }}</span>
        }
        <button tuiIconButton type="button" appearance="flat" size="s" iconStart="@tui.refresh-cw" (click)="reload()" [disabled]="res.isLoading()"
                [tuiHint]="t('lms.subs.refresh')">{{ t('lms.subs.refresh') }}</button>
        <button tuiButton type="button" size="s" iconStart="@tui.user-round-search" (click)="lookup()" [disabled]="!data()"
                [appearance]="needsAccount() ? 'accent' : 'secondary'"
                [attr.data-testid]="TID.lms.student.lookup">{{ t('lms.student.lookup') }}</button>
      </div>

      @if (lms.paused()) {
        <div tuiNotification appearance="warning" size="s" icon="@tui.circle-pause">{{ t('lms.student.paused') }} {{ pausedReason() }}</div>
      }
      @if (res.error() && !data()) {
        <div tuiNotification appearance="negative" size="m" icon="@tui.cloud-off" role="alert">
          {{ t('lms.common.loadError') }}
          <button tuiButton type="button" appearance="flat" size="xs" (click)="reload()">{{ t('lms.common.retry') }}</button>
        </div>
      }

      @if (data(); as d) {
        <section class="account" aria-labelledby="lms-acc-label">
          <span class="field-label" id="lms-acc-label">{{ t('lms.student.account.label') }}</span>
          <form class="acc-row" (submit.prevent)="saveAccount()">
            <tui-textfield class="acc-field">
              <label tuiLabel for="lms-account">{{ t('lms.student.account.placeholder') }}</label>
              <input tuiInput id="lms-account" [formControl]="account" dir="ltr" class="ltr num" inputmode="numeric" autocomplete="off"
                     maxlength="30" [attr.data-testid]="TID.lms.student.account" />
            </tui-textfield>
            <button tuiButton type="submit" appearance="secondary" iconStart="@tui.check" [loading]="savingAccount() === 'save'"
                    [disabled]="!accountDirty() || !!savingAccount()" [attr.data-testid]="TID.lms.student.accountSave">{{ t('lms.common.save') }}</button>
            @if (d.manualAccountNumber) {
              <button tuiButton type="button" appearance="flat" iconStart="@tui.eraser" [loading]="savingAccount() === 'clear'" [disabled]="!!savingAccount()"
                      (click)="clearAccount()" [attr.data-testid]="TID.lms.student.accountClear">{{ t('lms.student.account.clear') }}</button>
            }
          </form>
          @if (account.invalid && account.touched) {
            <small class="err" role="alert">{{ t('lms.student.account.invalid') }}</small>
          }
          @let line = accountInfo();
          <p class="auto" [class.manual]="!!d.manualAccountNumber" [class.none]="!line.accountNumber" [attr.data-testid]="TID.lms.student.autoMatch">
            <tui-icon [icon]="d.manualAccountNumber ? '@tui.pencil-line' : line.accountNumber ? '@tui.link-2' : '@tui.search'" />
            <span>
              {{ t(line.key) }}
              @if (line.accountNumber) { <bdi dir="ltr" class="num acc">{{ line.accountNumber }}</bdi> }
              @if (line.identifier) { <span class="ident">(<bdi dir="ltr">{{ line.identifier | phone }}</bdi>)</span> }
            </span>
          </p>
          @if (d.manualAccountNumber && d.auto && d.auto.accountNumber !== d.manualAccountNumber) {
            <p class="auto sub"><tui-icon icon="@tui.info" />{{ t('lms.student.account.autoIgnored') }} <bdi dir="ltr" class="num">{{ d.auto.accountNumber }}</bdi></p>
          }
        </section>

        <section class="rows">
          <h4 class="block-title"><tui-icon icon="@tui.calendar-range" />{{ t('lms.student.months') }}</h4>
          @if (d.rows.length) {
            <div class="table-wrap">
              <table class="lms-table">
                <thead>
                  <tr>
                    <th>{{ t('lms.student.col.month') }}</th><th>{{ t('lms.student.col.course') }}</th><th>{{ t('lms.student.col.status') }}</th>
                    <th>{{ t('lms.student.col.period') }}</th><th class="end"><span class="sr-only">{{ t('lms.student.col.actions') }}</span></th>
                  </tr>
                </thead>
                <tbody>
                  @for (v of rows(); track v.row.id) {
                    @let r = v.row;
                    <tr [attr.data-testid]="TID.lms.student.row(r.id)" [attr.data-status]="r.status" [class.attention]="attention(r)">
                      <td class="c-month nowrap">{{ r.periodMonth | appDate: 'month' }}</td>
                      <td class="c-course">
                        @if (r.courseName) { <span class="course"><bdi>{{ r.courseName }}</bdi></span> } @else { <span class="muted">—</span> }
                        @if (r.lmsGroupName) { <small><bdi>{{ r.lmsGroupName }}</bdi></small> }
                      </td>
                      <td class="c-status">
                        <ecms-status-badge [value]="r.status" [options]="statusOptions" [attr.data-testid]="TID.lms.status(r.status)"
                                           [tuiHint]="hint(r)" />
                        @if (r.hold; as h) {
                          <span tuiBadge size="s" appearance="warning" class="held" [tuiHint]="t('lms.hold.chipHint')"
                                [attr.data-testid]="TID.lms.student.held(r.id)"><tui-icon icon="@tui.circle-pause" />{{ t('lms.hold.chip') }}</span>
                          <small class="held-by">
                            {{ h.by ? t('lms.hold.by', { by: h.by, when: (h.at | appDate: 'datetime') }) : t('lms.hold.at', { when: (h.at | appDate: 'datetime') }) }}
                          </small>
                          @if (h.reason) { <small class="held-why">{{ t('lms.hold.reasonLine') }} <bdi>{{ h.reason }}</bdi></small> }
                        }
                        @if (reason(r); as why) { <small class="why"><bdi>{{ why }}</bdi></small> }
                        @if (r.inDoubt) { <small class="doubt"><tui-icon icon="@tui.hourglass" />{{ t('lms.student.inDoubt') }}</small> }
                        @if (v.acts.needsSync; as dir) {
                          <small class="sync" [attr.data-dir]="dir"><tui-icon [icon]="dir === 'off' ? '@tui.circle-minus' : '@tui.circle-plus'" />{{ t('lms.student.needsSync.' + dir) }}</small>
                        }
                      </td>
                      <td class="c-period nowrap">
                        @if (r.startDate || r.endDate) { <bdi dir="ltr">{{ r.startDate | appDate }} – {{ r.endDate | appDate }}</bdi> }
                        @else if (r.nextAttemptAt && r.status === 'pending') { <small class="muted">{{ t('lms.student.nextAttempt', { when: (r.nextAttemptAt | appDate: 'datetime') }) }}</small> }
                        @else { <span class="muted">—</span> }
                      </td>
                      <td class="c-actions end nowrap">
                        @if (v.acts.retry) {
                          <button tuiButton type="button" size="xs" appearance="secondary" iconStart="@tui.rotate-cw" [loading]="busyRow() === r.id"
                                  [disabled]="busyRow() !== null" (click)="retry(r)" [attr.data-testid]="TID.lms.student.retry(r.id)">{{ t('lms.actions.retry') }}</button>
                        }
                        @if (v.acts.release) {
                          <button tuiButton type="button" size="xs" appearance="secondary" iconStart="@tui.circle-play" [loading]="busyRow() === r.id"
                                  [disabled]="busyRow() !== null" (click)="release(r)" [attr.data-testid]="TID.lms.student.release(r.id)">{{ t('lms.actions.release') }}</button>
                        }
                        @if (v.acts.skip) {
                          <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.skip-forward" [disabled]="busyRow() !== null"
                                  (click)="skip(r)" [tuiHint]="t('lms.actions.skip')">{{ t('lms.actions.skip') }}</button>
                        }
                        @if (v.acts.hold) {
                          <button tuiIconButton type="button" size="xs" appearance="flat" iconStart="@tui.circle-pause" [disabled]="busyRow() !== null"
                                  (click)="hold(r)" [tuiHint]="t('lms.actions.hold')" [attr.data-testid]="TID.lms.student.hold(r.id)">{{ t('lms.actions.hold') }}</button>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          } @else {
            <div class="empty">
              <span class="empty-icon" aria-hidden="true"><tui-icon icon="@tui.monitor-play" /></span>
              <span>{{ t('lms.student.noRows') }}</span>
            </div>
          }
        </section>
      } @else if (res.isLoading()) {
        <div class="account" aria-busy="true"><span class="sk-line" [tuiSkeleton]="true"></span><span class="sk-field" [tuiSkeleton]="true"></span></div>
        <div class="sk-table" [tuiSkeleton]="true"></div>
      }
    </div>
  `,
  styles: `
    :host { display: block; }
    .panel { display: flex; flex-direction: column; gap: var(--ecms-space-4); }
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .pane-title { margin: 0; flex: 1; font: var(--tui-typography-heading-h6); }
    .env { gap: 4px; tui-icon { font-size: 14px; } }
    .account { display: flex; flex-direction: column; gap: var(--ecms-space-2); padding: var(--ecms-space-4); border: 1px solid var(--ecms-border);
      border-radius: var(--ecms-radius-l); background: var(--ecms-surface); }
    .account .field-label { margin: 0; }
    .acc-row { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .acc-field { flex: 1 1 240px; max-inline-size: 360px; }
    .err { color: var(--ecms-bad); font: var(--ecms-font-caption); }
    .auto { margin: 0; display: flex; align-items: flex-start; gap: 6px; color: var(--ecms-ok); font: var(--ecms-font-label); font-weight: 400;
      tui-icon { font-size: 16px; flex: none; margin-block-start: 2px; } }
    .auto.manual { color: var(--ecms-text); }
    .auto.none { color: var(--ecms-text-2); }
    .auto.sub { color: var(--ecms-text-3); font: var(--ecms-font-caption); }
    .acc { font-weight: 600; margin-inline-start: 4px; }
    .ident { color: var(--ecms-text-2); margin-inline-start: 4px; }
    .num { font-variant-numeric: tabular-nums; }
    .rows { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .block-title { display: flex; align-items: center; gap: var(--ecms-space-2); margin: 0; font: var(--tui-typography-ui-m); font-weight: 600;
      tui-icon { font-size: 20px; color: var(--ecms-text-3); } }
    .table-wrap { position: relative; inline-size: 0; min-inline-size: 100%; overflow-x: auto; border-radius: var(--ecms-radius-l);
      border: 1px solid var(--ecms-border); background: var(--ecms-surface); }
    .lms-table { inline-size: 100%; border-collapse: collapse; font: var(--tui-typography-body-s);
      th { text-align: start; font-weight: 500; color: var(--ecms-text-2); background: var(--ecms-surface-2); padding: 10px 14px; white-space: nowrap; }
      td { padding: 10px 14px; border-block-start: 1px solid var(--ecms-border); vertical-align: middle; }
      tbody tr { transition: background var(--ecms-dur); }
      tbody tr:hover { background: var(--ecms-surface-2); }
      tbody tr:hover td:first-child, tbody tr.attention td:first-child { box-shadow: inset calc(3px * var(--tui-inline, 1)) 0 0 var(--ecms-signal); }
      .end { text-align: end; }
      .c-course { min-inline-size: 180px; .course { display: block; font-weight: 500; overflow-wrap: anywhere; } small { display: block; color: var(--ecms-text-2); } }
      .c-status { small { display: flex; align-items: center; gap: 4px; margin-block-start: 4px; color: var(--ecms-text-2); max-inline-size: 280px; } }
      .c-status small.doubt { color: var(--ecms-warn); tui-icon { font-size: 14px; } }
      .c-status small.sync { color: var(--ecms-info); tui-icon { font-size: 14px; } }
      .c-status .held { display: flex; inline-size: fit-content; gap: 4px; margin-block-start: 6px; tui-icon { font-size: 14px; } }
      .c-status small.held-why { display: block; overflow-wrap: anywhere; }
      .c-actions { display: table-cell; button + button { margin-inline-start: 4px; } }
    }
    .nowrap { white-space: nowrap; }
    .muted { color: var(--ecms-text-3); }
    .empty { display: flex; align-items: center; gap: var(--ecms-space-3); padding: var(--ecms-space-4);
      border: 1px dashed var(--ecms-border-strong); border-radius: var(--ecms-radius-l); color: var(--ecms-text-2); }
    .empty-icon { display: grid; place-items: center; inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); flex: none;
      background: var(--ecms-ink-soft); color: var(--ecms-text-3); tui-icon { font-size: 22px; } }
    .sk-line { block-size: 16px; inline-size: 30%; border-radius: var(--ecms-radius-s); }
    .sk-field { block-size: 44px; inline-size: 60%; border-radius: var(--ecms-radius-m); }
    .sk-table { block-size: 160px; border-radius: var(--ecms-radius-l); }
    @media (max-width: 599.98px) {
      .toolbar .pane-title { flex-basis: 100%; }
      .acc-field { max-inline-size: none; flex-basis: 100%; }
      .acc-row button { flex: 1; }
      /* rows become cards: month · status / course / period · actions */
      .table-wrap { inline-size: auto; overflow: visible; }
      .lms-table, .lms-table tbody { display: block; }
      .lms-table thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip: rect(0 0 0 0); }
      .lms-table tbody tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px var(--ecms-space-3); padding: 12px 14px;
        border-block-start: 1px solid var(--ecms-border); }
      .lms-table tbody tr:first-child { border-block-start: 0; }
      .lms-table td { display: block; padding: 0; border: 0; }
      .lms-table .c-month { grid-column: 1; grid-row: 1; font-weight: 600; }
      .lms-table .c-status { grid-column: 2; grid-row: 1 / span 2; justify-self: end; text-align: end; small { justify-content: flex-end; }
        .held { margin-inline-start: auto; } }
      .lms-table .c-course { grid-column: 1; grid-row: 2; min-inline-size: 0; }
      .lms-table .c-period { grid-column: 1; grid-row: 3; color: var(--ecms-text-2); }
      .lms-table .c-actions { grid-column: 2; grid-row: 3; display: block; }
      .lms-table tbody tr:hover td:first-child, .lms-table tbody tr.attention td:first-child { box-shadow: none; }
      .lms-table tbody tr.attention { box-shadow: inset calc(3px * var(--tui-inline, 1)) 0 0 var(--ecms-signal); }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StudentLmsPanel {
  readonly studentId = input.required<number>();
  readonly studentName = input<string | null>(null);
  protected readonly TID = TID;
  protected readonly statusOptions = lmsStatusOptions();
  protected readonly lms = inject(LmsStatusService);
  private api = inject(LmsApi);
  private actions = inject(LmsRowActions);
  private dialogs = inject(EcmsDialogs);
  private i18n = inject(I18nService);

  private readonly version = signal(0);
  protected readonly res = rxResource({
    params: () => ({ id: this.studentId(), v: this.version() }),
    stream: ({ params }) => this.api.student(params.id),
  });
  /** the last answer (kept while reloading, replaced by account / retry / skip answers) */
  readonly data = signal<LmsStudentLms | null>(null);
  readonly account = new FormControl<string>('', { nonNullable: true, validators: [lmsAccountValidator] });
  private readonly accountValue = toSignal(this.account.valueChanges, { initialValue: '' });
  readonly accountDirty = computed(() => (cleanAccountNumber(this.accountValue()) ?? null) !== (this.data()?.manualAccountNumber ?? null));
  readonly savingAccount = signal<'save' | 'clear' | null>(null);
  readonly busyRow = signal<number | null>(null);
  readonly accountInfo = computed(() => {
    const d = this.data();
    return d ? accountLine(d) : { key: 'lms.student.account.unknown', accountNumber: null, identifier: null };
  });

  /** the rows with what the user may do on each (lmsCanRetry for the retry, the server's canSkip / canHold / canRelease) */
  readonly rows = computed<{ row: LmsSubscriptionRow; acts: RowActions }[]>(() =>
    (this.data()?.rows ?? []).map((row) => ({ row, acts: rowActions(row, this.lms.canSync()) })),
  );
  readonly pausedReason = computed(() => {
    const code = this.lms.status()?.pausedReason;
    return code ? this.i18n.l(LMS_ERRORS[code]?.message) : '';
  });
  /** a paid month waits for the student's account: «بحث في المنصة» is the tab's main action */
  readonly needsAccount = computed(() => (this.data()?.rows ?? []).some((r) => r.status === 'no_account' || r.status === 'ambiguous'));
  /** rows the worker is about to change (rowTransitional, a hold / release until it settles): the tab refreshes itself while there are any */
  readonly transitional = computed(() => (this.data()?.rows ?? []).some(rowTransitional));

  constructor() {
    effect(() => {
      if (this.res.hasValue()) {
        const v = this.res.value();
        // a background refresh never overwrites a number being typed
        untracked(() => this.setData(v, !this.account.dirty));
      }
    });
    effect((onCleanup) => {
      if (!this.transitional() || !this.polling()) return;
      const timer = setInterval(() => {
        if (++this.idleRefreshes > MAX_IDLE_REFRESHES) this.polling.set(false);
        else this.reload();
      }, REFRESH_MS);
      onCleanup(() => clearInterval(timer));
    });
  }

  /** auto-refresh is on (off after MAX_IDLE_REFRESHES without a change; any change turns it on again) */
  private readonly polling = signal(true);
  private idleRefreshes = 0;
  private lastRows = '';

  private setData(d: LmsStudentLms, resetAccount = true): void {
    this.data.set(d);
    if (resetAccount) this.account.reset(d.manualAccountNumber ?? '');
    const rows = JSON.stringify(d.rows.map((r) => [r.id, r.status, r.statusReason, r.inDoubt, r.attempts, r.desired, !!r.hold]));
    if (rows !== this.lastRows) {
      this.lastRows = rows;
      this.idleRefreshes = 0;
      this.polling.set(true);
    }
  }

  reload(): void {
    this.version.update((v) => v + 1);
  }

  protected envLabel(e: LmsStudentLms['environment']): string {
    return this.i18n.l(LMS_ENVIRONMENT_LABELS[e].label);
  }

  protected hint(r: LmsSubscriptionRow): string {
    return this.i18n.l(LMS_SYNC_STATUSES[r.status]?.hint);
  }

  protected attention(r: LmsSubscriptionRow): boolean {
    return r.status === 'failed' || r.status === 'no_account' || r.status === 'ambiguous' || r.status === 'no_mapping';
  }

  /** the reason under the status: a known LmsStatusReason label, else the LMS's message for failures */
  protected reason(r: LmsSubscriptionRow): string | null {
    if (r.hold && r.statusReason === 'staff_hold') return null; // «موقوف مؤقتًا» says it
    const known = r.statusReason ? LMS_STATUS_REASONS[r.statusReason as keyof typeof LMS_STATUS_REASONS] : undefined;
    if (known) return this.i18n.l(known);
    if (r.status === 'failed') return r.lastError || r.statusReason;
    return null;
  }

  async saveAccount(): Promise<void> {
    this.account.markAsTouched();
    if (this.account.invalid || !this.accountDirty()) return;
    await this.putAccount(cleanAccountNumber(this.account.value), 'save');
  }

  async clearAccount(): Promise<void> {
    await this.putAccount(null, 'clear');
  }

  /** PUT the number (another student's number asks first, LmsRowActions.setAccount) */
  private async putAccount(accountNumber: string | null, kind: 'save' | 'clear'): Promise<void> {
    this.savingAccount.set(kind);
    try {
      const r = await this.actions.setAccount(this.studentId(), accountNumber);
      if (r) this.setData(r);
    } finally {
      this.savingAccount.set(null);
    }
  }

  async lookup(): Promise<void> {
    const d = this.data();
    if (!d) return;
    const r = await openResolveAccount(this.dialogs, this.i18n.t('lms.resolve.title'), {
      studentId: this.studentId(),
      studentName: this.studentName(),
      current: d.effective?.accountNumber ?? null,
    });
    if (r) {
      this.setData(r);
      void this.lms.reload();
    }
  }

  async retry(r: LmsSubscriptionRow): Promise<void> {
    this.busyRow.set(r.id);
    try {
      const next = await this.actions.retry(r);
      if (next) this.replaceRow(next);
    } finally {
      this.busyRow.set(null);
    }
  }

  async skip(r: LmsSubscriptionRow): Promise<void> {
    this.busyRow.set(r.id);
    try {
      const next = await this.actions.skip(r, this.what(r));
      if (next) this.replaceRow(next);
    } finally {
      this.busyRow.set(null);
    }
  }

  /** «إيقاف مؤقت»: every month of the student on that course follows, so the whole tab is read again */
  async hold(r: LmsSubscriptionRow): Promise<void> {
    this.busyRow.set(r.id);
    try {
      const next = await this.actions.hold(r, this.what(r));
      if (next) {
        this.replaceRow(next);
        this.reload();
      }
    } finally {
      this.busyRow.set(null);
    }
  }

  /** «استئناف» (the course's other months follow too: the tab is read again) */
  async release(r: LmsSubscriptionRow): Promise<void> {
    this.busyRow.set(r.id);
    try {
      const next = await this.actions.release(r, this.what(r));
      if (next) {
        this.replaceRow(next);
        this.reload();
      }
    } finally {
      this.busyRow.set(null);
    }
  }

  /** «الشهر · الدورة» of a row (the confirm dialogs) */
  private what(r: LmsSubscriptionRow): string {
    return rowLabel(r, this.i18n.locale());
  }

  private replaceRow(row: LmsSubscriptionRow): void {
    this.data.update((d) => (d ? { ...d, rows: d.rows.map((x) => (x.id === row.id ? row : x)) } : d));
  }
}
