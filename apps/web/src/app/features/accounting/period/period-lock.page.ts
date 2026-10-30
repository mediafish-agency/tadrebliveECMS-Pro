import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDropdown, TuiError, TuiInput, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputDate, TuiSkeleton } from '@taiga-ui/kit';
import { ACC_LIMITS, TID, addDays, cairoToday, canLockPeriod, canReadAccounts, canUnlockPeriod } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { AppDatePipe, I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { isoToDay } from '../../../core/ui/taiga.providers';
import { EmptyState } from '../../../shared/ui/empty-state';
import { ACC_STYLES } from '../acc-ui';
import { AccountingApi } from '../accounting-api';

/**
 * /accounting/period-lock «إقفال الفترة» (ACC-2; read: acc:read or acc:close): the lock date now; «إقفال حتى هذا
 * التاريخ» (acc:close: the owner and the admin by default) to a day before today, after what the proposed date leaves
 * behind (expenses awaiting approval, postings still queued, open shifts, the last reconciliation); «فتح فترة مغلقة» —
 * moving the date back or clearing it — the center's owner only, with a reason; every change listed (who, when, why).
 * Locked: nothing posts on or before the date; a document dated in it is refused, an automatic posting moves to the day after.
 */
@Component({
  selector: 'ecms-acc-period-lock-page',
  imports: [
    FormsModule, TranslocoDirective, TuiButton, TuiButtonLoading, TuiCalendar, TuiDropdown, TuiError, TuiInput, TuiInputDate, TuiLabel, TuiNotification, TuiSkeleton,
    TuiTextfield, PageHeader, EmptyState, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page narrow enter" *transloco="let t" [attr.data-testid]="TID.acc.periodLock">
      <ecms-page-header [title]="t('accounting.lock.title')" [subtitle]="t('accounting.lock.subtitle')" />

      @if (!allowed()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else if (res.isLoading() && !state()) {
        <div class="card"><span class="sk" [tuiSkeleton]="true">—</span></div>
      } @else if (state(); as s) {
        <div class="card" [attr.data-testid]="TID.acc.lockCurrent">
          <h2 class="card-title">{{ t('accounting.lock.current') }}</h2>
          @if (s.lockDate) {
            <p class="big">{{ t('accounting.lock.lockedUntil', { date: (s.lockDate | appDate) }) }}</p>
            <p class="muted">{{ t('accounting.lock.lockedHint') }}</p>
          } @else {
            <p class="big">{{ t('accounting.lock.none') }}</p>
          }
        </div>

        @if (s.canLock) {
          <form class="card grid-form" (submit)="$event.preventDefault(); lock()">
            <h2 class="card-title wide">{{ t('accounting.lock.lockTitle') }}</h2>
            <tui-textfield>
              <label tuiLabel>{{ t('accounting.lock.date') }}</label>
              <input tuiInputDate name="date" [ngModel]="date()" (ngModelChange)="pickDate($event)" [max]="maxDay" [attr.data-testid]="TID.acc.lockDate" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
            <ul class="checks wide" [attr.data-testid]="TID.acc.lockChecks">
              <li [class.warn]="s.checks.pendingExpenses > 0">{{ t('accounting.lock.pending', { n: s.checks.pendingExpenses, amount: (s.checks.pendingAmount | money) }) }}</li>
              @if (!s.checks.live) { <li class="warn">{{ t('accounting.lock.notLive') }}</li> }
              <li [class.warn]="s.checks.queuedInPeriod > 0">{{ t('accounting.lock.queued', { n: s.checks.queued, inPeriod: s.checks.queuedInPeriod }) }}</li>
              <li [class.warn]="s.checks.openShifts > 0">{{ t('accounting.lock.openShifts', { n: s.checks.openShifts }) }}</li>
              <li [class.warn]="s.checks.reconciled !== true">
                {{ s.checks.reconciled === null ? t('accounting.lock.neverReconciled') : s.checks.reconciled ? t('accounting.lock.reconciled') : t('accounting.lock.notReconciled') }}</li>
            </ul>
            <tui-error class="wide" [error]="lockError() ? t('accounting.lock.error.' + lockError()) : null" />
            <div class="actions wide">
              <button tuiButton type="submit" appearance="accent" size="m" iconStart="@tui.lock" [loading]="busy()" [disabled]="!!lockError()"
                      [attr.data-testid]="TID.acc.lockSave">{{ t('accounting.lock.lock') }}</button>
            </div>
          </form>
        }

        @if (s.canUnlock && s.lockDate) {
          <form class="card grid-form" (submit)="$event.preventDefault(); unlock()">
            <h2 class="card-title wide">{{ t('accounting.lock.unlockTitle') }}</h2>
            <p class="muted wide">{{ t('accounting.lock.unlockHint') }}</p>
            <tui-textfield>
              <label tuiLabel>{{ t('accounting.lock.newDate') }}</label>
              <input tuiInputDate name="back" [(ngModel)]="backDate" [max]="lockedDay()" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
            <tui-textfield class="wide">
              <label tuiLabel>{{ t('accounting.common.reason') }}</label>
              <input tuiInput name="reason" autocomplete="off" [maxlength]="reasonMax" [(ngModel)]="reason" [attr.data-testid]="TID.acc.lockReason" />
            </tui-textfield>
            <tui-error class="wide" [error]="triedUnlock() && reason.trim().length < reasonMin ? t('accounting.common.reasonHint') : null" />
            <div class="actions wide">
              <button tuiButton type="submit" appearance="primary-destructive" size="m" iconStart="@tui.lock-open" [loading]="busy()"
                      [attr.data-testid]="TID.acc.lockUnlock">{{ backDate ? t('accounting.lock.moveBack') : t('accounting.lock.clear') }}</button>
            </div>
          </form>
        }

        <div class="card" [attr.data-testid]="TID.acc.lockHistory">
          <h2 class="card-title">{{ t('accounting.lock.history') }}</h2>
          @if (!s.history.length) { <p class="muted">{{ t('accounting.lock.noHistory') }}</p> } @else {
            <div class="table-wrap">
              <table class="rep">
                <thead><tr><th>{{ t('accounting.lock.when') }}</th><th>{{ t('accounting.lock.action') }}</th><th>{{ t('accounting.lock.by') }}</th></tr></thead>
                <tbody>
                  @for (h of s.history; track $index) {
                    <tr>
                      <td class="nowrap">{{ h.at | appDate: 'datetime' }}</td>
                      <td>{{ t('accounting.lock.actions.' + h.action, { from: h.from ? (h.from | appDate) : '—', to: h.to ? (h.to | appDate) : '—' }) }}
                        @if (h.reason) { <br /><small><bdi>{{ h.reason }}</bdi></small> }</td>
                      <td><bdi>{{ h.by ?? '' }}</bdi></td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </div>
      } @else {
        <div class="card"><div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div></div>
      }
    </section>
  `,
  styles: [ACC_STYLES, `
    .big { margin: 0; font-size: 18px; font-weight: 700; }
    .checks { margin: 0; padding-inline-start: 18px; display: flex; flex-direction: column; gap: 4px; color: var(--ecms-text-2); }
    .checks li.warn { color: var(--ecms-warn); font-weight: 600; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PeriodLockPage {
  private api = inject(AccountingApi);
  private auth = inject(AuthService);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private appDate = new AppDatePipe();
  protected readonly TID = TID;
  private readonly today = cairoToday();
  protected readonly maxDay = isoToDay(addDays(this.today, -1));
  protected readonly reasonMax = ACC_LIMITS.reasonMax;
  protected readonly reasonMin = ACC_LIMITS.reasonMin;

  readonly allowed = computed(() => canReadAccounts(this.auth.user()) || canLockPeriod(this.auth.user()));
  /** the proposed date (default: the end of last month) — its checks come with it */
  readonly date = signal<string>(addDays(`${this.today.slice(0, 8)}01`, -1));
  protected readonly res = rxResource({
    params: () => (this.allowed() ? { date: this.date() } : undefined),
    stream: ({ params }) => this.api.periodLock(params.date),
  });
  readonly state = computed(() => (this.res.hasValue() ? this.res.value() : null));
  readonly lockedDay = computed(() => (this.state()?.lockDate ? isoToDay(addDays(this.state()!.lockDate!, -1)) : null));
  readonly lockError = computed<string | null>(() => {
    const s = this.state();
    if (!s) return null;
    if (!s.checks.live) return 'notLive';
    if (this.date() >= this.today) return 'future';
    if (s.lockDate && this.date() <= s.lockDate) return 'notLater';
    return null;
  });
  readonly busy = signal(false);
  readonly triedUnlock = signal(false);
  protected backDate: string | null = null;
  protected reason = '';

  pickDate(d: string | null) {
    if (d) this.date.set(d);
  }

  async lock() {
    if (this.lockError() || this.busy() || !canLockPeriod(this.auth.user())) return;
    const ok = await this.confirm.ask({
      title: this.i18n.t('accounting.lock.confirmTitle'),
      message: this.i18n.t('accounting.lock.confirmBody', { date: this.appDate.transform(this.date()) }),
      confirmText: this.i18n.t('accounting.lock.lock'), icon: 'lock', confirmTestId: TID.acc.lockConfirm,
    });
    if (!ok) return;
    await this.send({ lockDate: this.date() }, 'accounting.lock.locked');
  }

  async unlock() {
    this.triedUnlock.set(true);
    if (this.busy() || this.reason.trim().length < ACC_LIMITS.reasonMin || !canUnlockPeriod(this.auth.user())) return;
    const ok = await this.confirm.ask({
      title: this.i18n.t('accounting.lock.unlockTitle'), message: this.i18n.t('accounting.lock.unlockConfirm'), danger: true,
      confirmText: this.backDate ? this.i18n.t('accounting.lock.moveBack') : this.i18n.t('accounting.lock.clear'), confirmTestId: TID.acc.lockConfirm,
    });
    if (!ok) return;
    await this.send({ lockDate: this.backDate ?? null, reason: this.reason.trim() }, 'accounting.lock.unlocked');
    this.reason = '';
    this.backDate = null;
    this.triedUnlock.set(false);
  }

  private async send(body: { lockDate: string | null; reason?: string }, done: string) {
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.setPeriodLock(body));
      this.toast.success(this.i18n.t(done));
      this.res.reload();
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }
}
