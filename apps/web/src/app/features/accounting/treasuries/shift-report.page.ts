import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiInput, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import {
  ACC_LIMITS, PAYMENT_METHODS, TID, canPostJournal, canReadAccounts, canUseShift, parseMoney, round2, type ShiftLineKind, type ShiftReport,
} from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { ACC_STYLES } from '../acc-ui';
import { AccountingApi } from '../accounting-api';

const DOC_ROUTE: Partial<Record<ShiftLineKind, (id: number) => string>> = {
  payment: (id) => `/m/payment/${id}`, refund: (id) => `/m/refund/${id}`, income: (id) => `/m/income/${id}`, expense: (id) => `/m/expense/${id}`,
  cash_in: (id) => `/m/cash-transfer/${id}`, cash_out: (id) => `/m/cash-transfer/${id}`, vendor_payment: (id) => `/m/vendor-payment/${id}`,
};

/**
 * /accounting/shifts/:id — a shift's report «تقرير الوردية» (its cashier with cash:shift, or acc:read): the drawer, the
 * cashier, the float and every cash figure (receipts, refunds, walk-in sales, other income, expenses, cash in / out, other
 * movements; pending expenses among them: their cash left the drawer when recorded, the recorder's advance until approved),
 * the expected cash, the count and the difference with its reason, each method's totals and every line. An open shift is closed
 * here by its cashier or a user with acc:journal: counted cash, the reason of a difference, the cash handed to the main
 * treasury. Printable (A4 / A5: the page itself).
 */
@Component({
  selector: 'ecms-acc-shift-report',
  imports: [
    FormsModule, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiError, TuiInput, TuiLabel, TuiNotification, TuiSkeleton, TuiTextfield,
    PageHeader, EmptyState, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.acc.shift">
      <ecms-page-header [title]="t('accounting.shift.report')" [subtitle]="current() ? current()!.shift.shiftNo : null" [pinnable]="false">
        @if (current()) {
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.printer" class="no-print" (click)="print()" [attr.data-testid]="TID.acc.shiftPrint">
            {{ t('accounting.common.print') }}</button>
        }
        <a tuiButton appearance="flat" size="s" iconStart="@tui.list" class="no-print" routerLink="/m/cash-session">{{ t('accounting.treasuries.allShifts') }}</a>
      </ecms-page-header>

      @if (!allowed()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else if (res.isLoading() && !current()) {
        <div class="card"><span class="sk" [tuiSkeleton]="true">—</span></div>
      } @else if (res.error() && !current()) {
        <div class="card"><div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div></div>
      } @else if (current(); as r) {
        <div class="card">
          <dl class="facts">
            <div><dt>{{ t('accounting.shift.no') }}</dt><dd><bdi dir="ltr" class="num">{{ r.shift.shiftNo }}</bdi></dd></div>
            <div><dt>{{ t('accounting.shift.state') }}</dt><dd [attr.data-testid]="TID.acc.shiftState">{{ t('accounting.shift.' + r.shift.state) }}</dd></div>
            <div><dt>{{ t('accounting.shift.drawer') }}</dt><dd><bdi>{{ r.shift.drawerName }}</bdi></dd></div>
            <div><dt>{{ t('accounting.shift.cashier') }}</dt><dd><bdi>{{ r.shift.userName }}</bdi></dd></div>
            <div><dt>{{ t('accounting.shift.openedAt') }}</dt><dd>{{ r.shift.openedAt | appDate: 'datetime' }}</dd></div>
            @if (r.shift.closedAt) { <div><dt>{{ t('accounting.shift.closedAt') }}</dt><dd>{{ r.shift.closedAt | appDate: 'datetime' }}@if (r.shift.closedBy) { · <bdi>{{ r.shift.closedBy }}</bdi> }</dd></div> }
          </dl>
        </div>

        <div class="card">
          <h2 class="card-title">{{ t('accounting.shift.cash') }}</h2>
          <table class="rep figures">
            <tbody>
              <tr><td>{{ t('accounting.shift.float') }}</td><td class="n">{{ r.cash.openingFloat | money }}</td></tr>
              <tr><td>{{ t('accounting.shift.receipts') }}</td><td class="n pos">+{{ r.cash.receipts | money }}</td></tr>
              @if (r.cash.refunds) { <tr><td>{{ t('accounting.shift.refunds') }}</td><td class="n neg">−{{ r.cash.refunds | money }}</td></tr> }
              @if (r.cash.walkIns) { <tr><td>{{ t('accounting.shift.walkIns') }}</td><td class="n pos">+{{ r.cash.walkIns | money }}</td></tr> }
              @if (r.cash.walkInReturns) { <tr><td>{{ t('accounting.shift.walkInReturns') }}</td><td class="n neg">−{{ r.cash.walkInReturns | money }}</td></tr> }
              @if (r.cash.otherIncome) { <tr><td>{{ t('accounting.shift.otherIncome') }}</td><td class="n pos">+{{ r.cash.otherIncome | money }}</td></tr> }
              @if (r.cash.expenses) { <tr><td>{{ t('accounting.shift.expenses') }}</td><td class="n neg">−{{ r.cash.expenses | money }}</td></tr> }
              @if (r.cash.pendingExpenses) { <tr class="pending"><td>{{ t('accounting.shift.pending') }}</td><td class="n neg">−{{ r.cash.pendingExpenses | money }}</td></tr> }
              @if (r.cash.rejectedExpenses) { <tr class="pending"><td>{{ t('accounting.shift.rejected') }}</td><td class="n neg">−{{ r.cash.rejectedExpenses | money }}</td></tr> }
              @if (r.cash.cashIn) { <tr><td>{{ t('accounting.shift.cashIn') }}</td><td class="n pos">+{{ r.cash.cashIn | money }}</td></tr> }
              @if (r.cash.cashOut) { <tr><td>{{ t('accounting.shift.cashOut') }}</td><td class="n neg">−{{ r.cash.cashOut | money }}</td></tr> }
              @if (r.cash.vendorPayments) { <tr><td>{{ t('accounting.shift.vendorPayments') }}</td><td class="n neg">−{{ r.cash.vendorPayments | money }}</td></tr> }
              @if (r.cash.other) { <tr><td>{{ t('accounting.shift.other') }}</td><td class="n">{{ r.cash.other | money }}</td></tr> }
              <tr class="total" [attr.data-testid]="TID.acc.shiftExpected"><th>{{ t('accounting.shift.expected') }}</th><td class="n">{{ r.cash.expected | money }}</td></tr>
              @if (r.shift.state === 'closed') {
                <tr><td>{{ t('accounting.shift.counted') }}</td><td class="n">{{ (r.shift.counted ?? 0) | money }}</td></tr>
                <tr [attr.data-testid]="TID.acc.shiftVariance"><th>{{ t('accounting.shift.variance') }}</th>
                  <td class="n" [class.neg]="(r.shift.variance ?? 0) < 0" [class.pos]="(r.shift.variance ?? 0) > 0">{{ (r.shift.variance ?? 0) | money }}</td></tr>
                @if (r.shift.varianceReason) { <tr><td colspan="2" class="muted">{{ t('accounting.shift.reason') }}: <bdi>{{ r.shift.varianceReason }}</bdi></td></tr> }
                @if (r.shift.handover) { <tr><td>{{ t('accounting.shift.handover') }}</td><td class="n">{{ r.shift.handover | money }}</td></tr> }
              }
            </tbody>
          </table>
        </div>

        @if (canClose()) {
          <form class="card grid-form no-print" (submit)="$event.preventDefault(); close()" novalidate [attr.data-testid]="TID.acc.shiftClose">
            <h2 class="card-title wide">{{ t('accounting.shift.closeTitle') }}</h2>
            <tui-textfield>
              <label tuiLabel>{{ t('accounting.shift.counted') }}</label>
              <input tuiInput name="counted" inputmode="decimal" dir="ltr" autocomplete="off" [ngModel]="countedText()" (ngModelChange)="countedText.set($event)"
                     [attr.data-testid]="TID.acc.shiftCounted" />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>{{ t('accounting.shift.handover') }}</label>
              <input tuiInput name="handover" inputmode="decimal" dir="ltr" autocomplete="off" [ngModel]="handoverText()" (ngModelChange)="handoverText.set($event)"
                     [attr.data-testid]="TID.acc.shiftHandover" />
            </tui-textfield>
            @if (countedText().trim() !== '') {
              <p class="wide variance" [class.neg]="variance() < 0" [class.pos]="variance() > 0">{{ t('accounting.shift.varianceNow', { amount: (variance() | money) }) }}</p>
            }
            @if (variance() !== 0 && countedText().trim() !== '') {
              <tui-textfield class="wide">
                <label tuiLabel>{{ t('accounting.shift.reason') }}</label>
                <input tuiInput name="reason" dir="auto" autocomplete="off" [maxlength]="reasonMax" [(ngModel)]="reason" [attr.data-testid]="TID.acc.shiftReason" />
              </tui-textfield>
            }
            <tui-error class="wide" [error]="tried() && !closeValid() ? t('accounting.shift.closeInvalid') : null" />
            <div class="actions wide">
              <button tuiButton type="submit" appearance="primary" size="m" iconStart="@tui.lock" [loading]="closing()" [attr.data-testid]="TID.acc.shiftCloseSave">
                {{ t('accounting.shift.close') }}</button>
            </div>
          </form>
        }

        @if (r.methods.length) {
          <div class="card">
            <h2 class="card-title">{{ t('accounting.shift.byMethod') }}</h2>
            <table class="rep">
              <thead><tr><th>{{ t('accounting.shift.method') }}</th><th class="n">{{ t('accounting.shift.collected') }}</th>
                <th class="n">{{ t('accounting.shift.refunded') }}</th><th class="n">{{ t('accounting.shift.net') }}</th></tr></thead>
              <tbody>
                @for (m of r.methods; track m.method) {
                  <tr><td>{{ methodLabel(m.method) }}</td><td class="n">{{ m.collected | money }}</td><td class="n">{{ m.refunded | money }}</td><td class="n">{{ m.net | money }}</td></tr>
                }
              </tbody>
            </table>
          </div>
        }

        <div class="card">
          <h2 class="card-title">{{ t('accounting.shift.lines') }}</h2>
          @if (!r.lines.length) { <p class="muted">{{ t('accounting.shift.noLines') }}</p> } @else {
            <div class="table-wrap">
              <table class="rep">
                <thead><tr><th>{{ t('accounting.shift.time') }}</th><th>{{ t('accounting.shift.kind') }}</th><th>{{ t('accounting.common.document') }}</th>
                  <th>{{ t('accounting.shift.party') }}</th><th>{{ t('accounting.shift.method') }}</th><th class="n">{{ t('accounting.common.amount') }}</th></tr></thead>
                <tbody>
                  @for (l of r.lines; track l.kind + l.id; let i = $index) {
                    <tr [class.void]="l.state === 'void'" [class.pending]="l.state === 'pending'" [attr.data-testid]="TID.acc.shiftLine(i)">
                      <td class="nowrap">{{ l.createdAt | appDate: 'time' }}</td>
                      <td>{{ t('accounting.shift.lineKind.' + l.kind) }}@if (l.state !== 'posted') { <small> · {{ t('accounting.docState.' + l.state) }}</small> }</td>
                      <td>@if (docRoute(l.kind, l.id); as href) { <a [routerLink]="href"><bdi dir="ltr" class="num">{{ l.no }}</bdi></a> } @else { <bdi dir="ltr" class="num">{{ l.no }}</bdi> }</td>
                      <td><bdi>{{ l.label ?? '' }}</bdi></td><td>{{ methodLabel(l.method) }}</td><td class="n">{{ l.amount | money }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
          <p class="muted generated">{{ t('accounting.shift.generated', { at: (r.generatedAt | appDate: 'datetime') }) }}</p>
        </div>
      }
    </section>
  `,
  styles: [ACC_STYLES, `
    .figures { max-inline-size: 32rem; }
    .figures tr.pending td { color: var(--ecms-warn); }
    .rep tr.void td { color: var(--ecms-text-3); text-decoration: line-through; }
    .rep tr.pending td { color: var(--ecms-warn); }
    .variance { margin: 0; font-weight: 700; }
    .pos { color: var(--ecms-ok); }
    .neg { color: var(--ecms-bad); }
    .generated { font-size: 12px; }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShiftReportPage {
  private api = inject(AccountingApi);
  private auth = inject(AuthService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly reasonMax = ACC_LIMITS.reasonMax;

  /** route param */
  readonly id = input.required<string>();
  readonly allowed = computed(() => canUseShift(this.auth.user()) || canReadAccounts(this.auth.user()));
  private readonly version = signal(0);
  protected readonly res = rxResource({
    params: () => {
      const id = Number(this.id());
      return this.allowed() && Number.isInteger(id) && id > 0 ? { id, v: this.version(), lang: this.i18n.lang() } : undefined;
    },
    stream: ({ params }) => this.api.shiftReport(params.id),
  });
  /** the close's answer (reset when the route's shift changes) */
  readonly report = linkedSignal<ShiftReport | null>(() => {
    this.id();
    return null;
  });
  private readonly sync = computed(() => (this.res.hasValue() ? this.res.value() : null));

  readonly countedText = signal('');
  readonly handoverText = signal('');
  protected reason = '';
  readonly closing = signal(false);
  readonly tried = signal(false);

  readonly canClose = computed(() => {
    const r = this.current();
    const u = this.auth.user();
    return !!r && !!u && r.shift.state === 'open' && ((r.shift.userId === u.id && canUseShift(u)) || canPostJournal(u));
  });
  /** the report on screen: the close's answer once there is one, else the loaded one */
  readonly current = computed(() => this.report() ?? this.sync());
  readonly variance = computed(() => {
    const r = this.current();
    const counted = parseMoney(this.countedText());
    return r && counted !== null ? round2(counted - r.cash.expected) : 0;
  });
  protected closeValid(): boolean {
    const counted = parseMoney(this.countedText());
    const handover = this.handoverText().trim() ? parseMoney(this.handoverText()) : 0;
    return counted !== null && counted >= 0 && handover !== null && handover >= 0 && handover <= counted
      && (this.variance() === 0 || this.reason.trim().length >= ACC_LIMITS.reasonMin);
  }

  protected round = round2;
  protected docRoute = (kind: ShiftLineKind, id: number): string | null => DOC_ROUTE[kind]?.(id) ?? null;
  private readonly methods = new Map(PAYMENT_METHODS.map((m) => [m.value as string, m.label]));
  protected methodLabel(m: string): string {
    const l = this.methods.get(m);
    return l ? this.i18n.l(l) : m;
  }

  async close() {
    this.tried.set(true);
    const r = this.current();
    if (!r || !this.closeValid() || this.closing()) return;
    this.closing.set(true);
    try {
      const out = await firstValueFrom(this.api.closeShift(r.shift.id, {
        counted: parseMoney(this.countedText())!, varianceReason: this.reason.trim() || null,
        handover: this.handoverText().trim() ? parseMoney(this.handoverText()) : null,
      }));
      this.report.set(out);
      this.toast.success(this.i18n.t('accounting.shift.closed'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.closing.set(false);
    }
  }

  print() {
    window.print();
  }
}
