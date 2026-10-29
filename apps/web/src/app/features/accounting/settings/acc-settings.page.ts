import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { rxResource, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiCheckbox, TuiDataList, TuiDropdown, TuiError, TuiInput, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiSelect, TuiSkeleton, TuiSwitch } from '@taiga-ui/kit';
import {
  STAFF_PAYMENT_METHODS, TID, canPostJournal, isTeacherLimited, parseMoney, reconcileBlocksGoLive, round2, userCan, type AccGoLiveState, type AccSettings, type L, type TreasuryKind,
} from '@ecms/shared';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { AccNotLive } from '../acc-not-live';
import { AuthService } from '../../../core/auth/auth.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES, ltrNumber } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { BillingApi } from '../../payments/billing-api';
import { ACC_STYLES, treasuryLabel } from '../acc-ui';
import { AccountingApi } from '../accounting-api';

/**
 * /accounting/settings «إعدادات الحسابات» (acc:journal or settings:center; never a teacher-limited user): where each payment
 * method's money goes (a treasury per method the center takes; cash taken during a shift always goes to its drawer),
 * «يشترط فتح وردية لتحصيل النقدية» (off by default), «حد المصروفات اليومي لكل كاشير» (a running total per user per Cairo
 * day; the expense that takes it over waits for approval), the categories (accounts of the chart marked as expense / income
 * categories: «شجرة الحسابات»), and — while the center is not live — «لم تبدأ الحسابات بعد»: the backfill's state, then
 * the go-live step «بدء الحسابات» (acc:journal): the last reconciliation, the real balance of every active treasury as of
 * the moment of confirming, «أوقفت التحصيل النقدي أثناء العد» (required) and, after a failed reconciliation, «أبدأ رغم
 * الفروق»; each difference from the books posts against «جاري المالك», then the center is live.
 */
@Component({
  selector: 'ecms-acc-settings-page',
  imports: [
    FormsModule, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiCheckbox, TuiChevron, TuiDataList, TuiDropdown, TuiError, TuiInput, TuiLabel,
    TuiNotification, TuiSelect, TuiSkeleton, TuiSwitch, TuiTextfield, PageHeader, EmptyState, AccNotLive, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page narrow enter" *transloco="let t" [attr.data-testid]="TID.acc.settings">
      <ecms-page-header [title]="t('accounting.settings.title')" [subtitle]="t('accounting.settings.subtitle')" />
      @if (!allowed()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else if (res.isLoading() && !settings()) {
        <div class="card"><span class="sk" [tuiSkeleton]="true">—</span></div>
      } @else if (res.error() && !settings()) {
        <div class="card"><div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div></div>
      } @else if (settings(); as s) {
        @if (s.stage !== 'live') {
          <ecms-acc-not-live [stage]="s.stage" [link]="false" />
        }
        @if (s.stage === 'history') {
          <div class="card" [attr.data-testid]="TID.acc.settingsBackfill">
            <h2 class="card-title">{{ t('accounting.settings.backfillTitle') }}</h2>
            @if (s.backfill; as b) {
              <p class="muted">{{ t('accounting.settings.backfill.' + b.state) }}@if (b.step) { · {{ b.step }} {{ b.done | num }}/{{ b.total | num }} }</p>
            } @else {
              <p class="muted">{{ t('accounting.settings.backfill.pending') }}</p>
            }
          </div>
        } @else if (s.stage === 'opening') {
          @if (canGoLive()) {
            <form class="card" [attr.data-testid]="TID.acc.goLive" (submit)="$event.preventDefault(); goLive()" novalidate>
              <h2 class="card-title">{{ t('accounting.goLive.title') }}</h2>
              <p class="muted">{{ t('accounting.goLive.intro') }}</p>
              @if (goLiveRes.isLoading() && !goLiveState()) {
                <span class="sk" [tuiSkeleton]="true">—</span>
              } @else if (goLiveRes.error() && !goLiveState()) {
                <div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div>
              } @else if (goLiveState(); as g) {
                <div class="recon" [attr.data-testid]="TID.acc.goLiveRecon">
                  @if (g.lastReconcile; as r) {
                    <p class="state" [class.ok]="r.ok" [class.bad]="!r.ok">
                      {{ r.ok ? t('accounting.reports.reconciled') : t('accounting.reports.notReconciled') }}
                      <small class="muted">· {{ t('accounting.goLive.reconcileAt', { date: ((g.reconcileAt ?? r.asOf) | appDate:'datetime') }) }}</small></p>
                    <ul class="checks">
                      @for (c of r.checks; track c.key) {
                        <li [attr.data-testid]="TID.acc.goLiveCheck(c.key)">
                          <span [class.ok]="c.ok" [class.bad]="!c.ok">{{ c.ok ? '✓' : '✗' }}</span> {{ t('accounting.reports.checks.' + c.key) }}
                          @if (!c.ok) {
                            : {{ t('accounting.reports.diff') }} <span class="bad">{{ c.diff | money }}</span>
                            @if (c.details.length) {
                              <ul class="details">
                                @for (d of c.details; track d.id) { <li><bdi>{{ d.name }}</bdi>: {{ d.ledger | money }} / {{ d.subledger | money }}</li> }
                              </ul>
                            }
                          }
                        </li>
                      }
                    </ul>
                  } @else {
                    <p class="muted">{{ t('accounting.goLive.reconcileNever') }}</p>
                  }
                </div>
                <div class="table-wrap">
                  <table class="rep go-live">
                    <thead><tr>
                      <th>{{ t('accounting.goLive.treasury') }}</th><th class="n">{{ t('accounting.goLive.ledger') }}</th>
                      <th class="n">{{ t('accounting.goLive.real') }}</th><th class="n">{{ t('accounting.goLive.diff') }}</th>
                    </tr></thead>
                    <tbody>
                      @for (tr of g.treasuries; track tr.id) {
                        <tr>
                          <td><bdi>{{ tr.name | l }}</bdi><br /><small>{{ treasuryKind(tr.kind) | l }}</small></td>
                          <td class="n">{{ tr.ledger | money }}</td>
                          <td class="n">
                            <input class="real" [name]="'real-' + tr.id" inputmode="decimal" dir="ltr" autocomplete="off" [attr.aria-label]="t('accounting.goLive.real')"
                                   [ngModel]="realText()[tr.id] ?? ''" (ngModelChange)="setReal(tr.id, $event)" [attr.data-testid]="TID.acc.goLiveBalance(tr.id)" />
                          </td>
                          <td class="n" [class.pos]="(diffOf(tr.id) ?? 0) > 0" [class.neg]="(diffOf(tr.id) ?? 0) < 0" [attr.data-testid]="TID.acc.goLiveDiff(tr.id)">
                            {{ diffOf(tr.id) === null ? '—' : (diffOf(tr.id)! | money) }}</td>
                        </tr>
                      }
                    </tbody>
                    <tfoot><tr class="total">
                      <th colspan="3">{{ t('accounting.goLive.totalDiff') }}</th>
                      <th class="n" [attr.data-testid]="TID.acc.goLiveTotal">{{ totalDiff() | money }}</th>
                    </tr></tfoot>
                  </table>
                </div>
                <p class="muted">{{ t('accounting.goLive.diffHint') }}</p>
                <tui-textfield>
                  <label tuiLabel>{{ t('accounting.goLive.note') }}</label>
                  <input tuiInput name="goLiveNote" dir="auto" autocomplete="off" maxlength="500" [(ngModel)]="goLiveNote" [attr.data-testid]="TID.acc.goLiveNote" />
                </tui-textfield>
                <label class="check">
                  <input tuiCheckbox type="checkbox" name="cashStopped" [ngModel]="cashStopped()" (ngModelChange)="cashStopped.set(!!$event)"
                         [attr.data-testid]="TID.acc.goLiveCashStopped" />
                  {{ t('accounting.goLive.cashStopped') }}
                </label>
                @if (mismatch()) {
                  <label class="check">
                    <input tuiCheckbox type="checkbox" name="acknowledgeMismatch" [ngModel]="acknowledge()" (ngModelChange)="acknowledge.set(!!$event)"
                           [attr.data-testid]="TID.acc.goLiveAcknowledge" />
                    {{ t('accounting.goLive.acknowledge') }}
                  </label>
                }
                <tui-error [error]="goLiveTried() ? goLiveError() : null" />
                <div class="actions">
                  <button tuiButton type="submit" appearance="accent" size="m" iconStart="@tui.play" [loading]="goingLive()" [attr.data-testid]="TID.acc.goLiveSubmit">
                    {{ t('accounting.goLive.submit') }}</button>
                </div>
              }
            </form>
          }
        }

        <form class="card" (submit)="$event.preventDefault(); save()" novalidate>
          <h2 class="card-title">{{ t('accounting.settings.methods') }}</h2>
          <p class="muted">{{ t('accounting.settings.methodsHint') }}</p>
          <div class="grid-form">
            @for (m of methods(); track m.value) {
              <tui-textfield tuiChevron [stringify]="treasuryLabel">
                <label tuiLabel>{{ m.label | l }}</label>
                <input tuiSelect [name]="'m-' + m.value" [ngModel]="map()[m.value] ?? null" (ngModelChange)="setMethod(m.value, $event)"
                       [attr.data-testid]="TID.acc.settingsMethod(m.value)" />
                <tui-data-list *tuiDropdown>
                  @for (tr of treasuries(); track tr.id) { <button tuiOption type="button" [value]="tr.id">{{ tr.name | l }}</button> }
                </tui-data-list>
              </tui-textfield>
            }
          </div>

          <h2 class="card-title">{{ t('accounting.settings.shifts') }}</h2>
          <label class="switch">
            <input tuiSwitch type="checkbox" name="requireShift" [(ngModel)]="requireShift" [attr.data-testid]="TID.acc.settingsRequireShift" />
            {{ t('accounting.settings.requireShift') }}
          </label>
          <p class="muted">{{ t('accounting.settings.requireShiftHint') }}</p>

          <h2 class="card-title">{{ t('accounting.settings.expenses') }}</h2>
          <tui-textfield class="limit">
            <label tuiLabel>{{ t('accounting.settings.expenseLimit') }}</label>
            <input tuiInput name="limit" inputmode="decimal" dir="ltr" autocomplete="off" [ngModel]="limitText()" (ngModelChange)="limitText.set($event)"
                   [attr.data-testid]="TID.acc.settingsLimit" />
          </tui-textfield>
          <p class="muted">{{ t('accounting.settings.expenseLimitHint') }}</p>
          <p class="muted">{{ t('accounting.settings.categoriesHint') }} <a routerLink="/accounting/chart">{{ t('accounting.chart.title') }}</a></p>
          @if (s.lockDate) { <p class="muted">{{ t('accounting.settings.lockDate', { date: (s.lockDate | appDate) }) }}</p> }

          <tui-error [error]="tried() && limit() === null ? t('accounting.settings.invalidLimit') : null" />
          <div class="actions">
            <button tuiButton type="submit" appearance="accent" size="m" iconStart="@tui.check" [loading]="saving()" [attr.data-testid]="TID.acc.settingsSave">
              {{ t('accounting.common.save') }}</button>
          </div>
        </form>
      }
    </section>
  `,
  styles: [ACC_STYLES, `
    .switch { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; }
    .limit { max-inline-size: 16rem; }
    .check { display: flex; align-items: center; gap: 8px; margin-block: 8px; cursor: pointer; }
    .recon .state { margin: 0; font-weight: 700; }
    .recon .checks { margin: 4px 0 12px; padding-inline-start: 18px; }
    .recon .details { margin: 4px 0 0; padding-inline-start: 18px; font-size: 12px; color: var(--ecms-text-2); }
    .go-live .real { inline-size: 9rem; max-inline-size: 100%; padding: 6px 8px; border: 1px solid var(--ecms-border-strong); border-radius: var(--ecms-radius-s);
      background: var(--ecms-surface); color: var(--ecms-text); font: inherit; text-align: end; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccSettingsPage {
  private api = inject(AccountingApi);
  private billing = inject(BillingApi);
  private auth = inject(AuthService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;

  readonly allowed = computed(() => {
    const u = this.auth.user();
    return canPostJournal(u) || (!!u && !isTeacherLimited(u) && userCan(u, 'settings:center'));
  });
  protected readonly res = rxResource({ params: () => (this.allowed() ? true : undefined), stream: () => this.api.settings() });
  protected readonly optsRes = rxResource({ params: () => (this.allowed() ? { lang: this.i18n.lang() } : undefined), stream: () => this.api.options() });
  readonly settings = signal<AccSettings | null>(null);
  readonly treasuries = computed(() => (this.optsRes.hasValue() ? this.optsRes.value().treasuries : []));
  private readonly center = toSignal(this.billing.centerSettings(), { initialValue: null });
  /** the methods the center takes (staff methods), else every staff method */
  readonly methods = computed(() => {
    const on = this.center()?.paymentMethods;
    const list = on?.length ? STAFF_PAYMENT_METHODS.filter((m) => on.includes(m.value)) : STAFF_PAYMENT_METHODS;
    return list.length ? list : STAFF_PAYMENT_METHODS;
  });

  readonly map = signal<Record<string, number>>({});
  protected requireShift = false;
  readonly limitText = signal('');
  readonly limit = computed(() => {
    const v = parseMoney(this.limitText());
    return v !== null && v >= 0 ? v : null;
  });
  readonly saving = signal(false);
  readonly tried = signal(false);

  /* ---------- the go-live step «بدء الحسابات» (docs/ACCOUNTING.md §10): acc:journal, while the center is `opening` ---------- */
  private confirm = inject(ConfirmService);
  readonly canGoLive = computed(() => canPostJournal(this.auth.user()));
  protected readonly goLiveRes = rxResource({
    params: () => (this.canGoLive() && this.settings()?.stage === 'opening' ? { lang: this.i18n.lang() } : undefined),
    stream: () => this.api.goLiveState(),
  });
  readonly goLiveState = computed<AccGoLiveState | null>(() => (this.goLiveRes.hasValue() ? this.goLiveRes.value() : null));
  /** the real balance typed per treasury (prefilled with the books' balance) */
  readonly realText = signal<Record<number, string>>({});
  protected goLiveNote = '';
  readonly goingLive = signal(false);
  readonly goLiveTried = signal(false);
  protected readonly treasuryKind = (k: TreasuryKind): L => treasuryLabel(k);

  /** real − ledger of a treasury; null while its box is not a number */
  diffOf(id: number): number | null {
    const tr = this.goLiveState()?.treasuries.find((x) => x.id === id);
    const v = parseMoney(this.realText()[id] ?? '');
    return tr && v !== null ? round2(v - tr.ledger) : null;
  }
  readonly totalDiff = computed(() => round2((this.goLiveState()?.treasuries ?? []).reduce((s, tr) => s + (this.diffOf(tr.id) ?? 0), 0)));
  /** «أوقفت التحصيل النقدي أثناء العد»: the counts hold only while no cash moves (required) */
  readonly cashStopped = signal(false);
  /** the last stored reconciliation failed: starting anyway needs «أبدأ رغم الفروق» */
  /** a failed check other than the queue (reconcileBlocksGoLive: the go-live posts what is queued first) */
  readonly mismatch = computed(() => reconcileBlocksGoLive(this.goLiveState()?.lastReconcile));
  readonly acknowledge = signal(false);
  /** why the step cannot be sent yet: a balance not a number, the cash not stopped, the differences not acknowledged */
  readonly goLiveError = computed<string | null>(() => {
    const all = (this.goLiveState()?.treasuries ?? []).every((tr) => parseMoney(this.realText()[tr.id] ?? '') !== null);
    if (!all) return this.i18n.t('accounting.goLive.invalid');
    if (!this.cashStopped()) return this.i18n.t('accounting.goLive.cashStoppedRequired');
    if (this.mismatch() && !this.acknowledge()) return this.i18n.t('accounting.goLive.acknowledgeRequired');
    return null;
  });

  setReal(id: number, text: string) {
    this.realText.update((m) => ({ ...m, [id]: text }));
  }

  async goLive() {
    this.goLiveTried.set(true);
    const g = this.goLiveState();
    if (!g || this.goLiveError() || this.goingLive()) return;
    const ok = await this.confirm.ask({
      title: this.i18n.t('accounting.goLive.confirmTitle'),
      message: this.i18n.t('accounting.goLive.confirmBody', { amount: this.money(this.totalDiff()) }),
      confirmText: this.i18n.t('accounting.goLive.submit'), icon: 'play', confirmTestId: TID.acc.goLiveConfirm,
    });
    if (!ok) return;
    this.goingLive.set(true);
    try {
      const s = await firstValueFrom(this.api.goLive({
        balances: g.treasuries.map((tr) => ({ accountId: tr.id, amount: parseMoney(this.realText()[tr.id] ?? '')! })),
        cashStopped: this.cashStopped(),
        ...(this.mismatch() ? { acknowledgeMismatch: this.acknowledge() } : {}),
        note: this.goLiveNote.trim() || null,
      }));
      this.settings.set(s);
      this.toast.success(this.i18n.t('accounting.goLive.done'));
    } catch (e) {
      this.toast.error(e);
      this.goLiveRes.reload();
    } finally {
      this.goingLive.set(false);
    }
  }

  private money(v: number): string {
    const s = new Intl.NumberFormat(this.i18n.locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
    return this.i18n.lang() === 'ar' ? ltrNumber(s) : s;
  }

  constructor() {
    effect(() => {
      const g = this.goLiveState();
      if (!g) return;
      // a reload (after a refusal) keeps what was typed and prefills a treasury the step now lists
      this.realText.update((typed) => ({ ...Object.fromEntries(g.treasuries.map((tr) => [tr.id, String(tr.ledger)])), ...typed }));
    });
    effect(() => {
      if (!this.res.hasValue()) return;
      const s = this.res.value();
      this.settings.set(s);
      this.map.set({ ...s.methodAccounts });
      this.requireShift = s.requireShift;
      this.limitText.set(String(s.expenseLimit));
    });
  }

  protected readonly treasuryLabel = (id: number | null): string => {
    const tr = this.treasuries().find((x) => x.id === id);
    return tr ? this.i18n.l(tr.name) : '';
  };

  setMethod(method: string, id: number | null) {
    if (!id) return;
    this.map.update((m) => ({ ...m, [method]: id }));
  }

  async save() {
    this.tried.set(true);
    const limit = this.limit();
    if (limit === null || this.saving()) return;
    this.saving.set(true);
    try {
      const s = await firstValueFrom(this.api.saveSettings({ requireShift: this.requireShift, expenseLimit: limit, methodAccounts: this.map() }));
      this.settings.set(s);
      this.toast.success(this.i18n.t('accounting.settings.saved'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.saving.set(false);
    }
  }
}
