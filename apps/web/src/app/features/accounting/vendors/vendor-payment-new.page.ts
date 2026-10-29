import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiInputDate, TuiSelect, TuiSkeleton, TuiSwitch } from '@taiga-ui/kit';
import {
  ACC_LIMITS, TID, cairoToday, isOverdue, canApproveExpense, canPayVendor, canTransferCash, canUseShift, parseMoney, round2,
  type VendorDocResponse, type VendorOpenBill,
} from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { isoToDay } from '../../../core/ui/taiga.providers';
import { EmptyState } from '../../../shared/ui/empty-state';
import { ACC_STYLES } from '../acc-ui';
import { AccountingApi, newKey } from '../accounting-api';
import { AccNotLive } from '../acc-not-live';

/** Oldest first: each open bill takes what is left of the amount (the server does the same when no allocation is sent). */
export function oldestFirst(bills: readonly VendorOpenBill[], amount: number): Map<number, number> {
  const out = new Map<number, number>();
  let left = round2(amount);
  for (const b of bills) {
    if (left <= 0) break;
    const take = round2(Math.min(left, b.open));
    if (take > 0) out.set(b.id, take);
    left = round2(left - take);
  }
  return out;
}

/**
 * /accounting/vendor-payments/new «سداد مورد» (vendor-payment:create; ?vendorId=&billId=): the vendor, the amount, where
 * it is paid from — a treasury (the user's open shift's drawer by default), or «جاري المالك» (the owner paid it himself:
 * approvers only); a cashier pays from her own open shift's drawer, today — the date, a reference (cheque / transfer) and a
 * note; then its allocation to the vendor's open bills: oldest first by default, or by hand. What no bill takes is the
 * vendor's advance «دفعة مقدمة» (said before saving). One Idempotency-Key per payment.
 */
@Component({
  selector: 'ecms-acc-vendor-payment-new',
  imports: [
    FormsModule, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiCalendar, TuiChevron, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput,
    TuiInputDate, TuiLabel, TuiNotification, TuiSelect, TuiSkeleton, TuiSwitch, TuiTextfield, PageHeader, EmptyState, AccNotLive, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page narrow enter" *transloco="let t" [attr.data-testid]="TID.acc.payNew">
      <ecms-page-header [title]="t('accounting.pay.newTitle')" [subtitle]="t('accounting.pay.newHint')" [pinnable]="false">
        <a tuiButton appearance="secondary" size="s" iconStart="@tui.list" routerLink="/m/vendor-payment">{{ t('accounting.vendors.payments') }}</a>
      </ecms-page-header>

      @if (!allowed()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else if (done(); as d) {
        <div class="card done" role="status" [attr.data-testid]="TID.acc.docDone">
          <tui-icon icon="@tui.circle-check" class="done-ico" />
          <div class="done-text"><strong>{{ t('accounting.pay.done') }}</strong><span><bdi dir="ltr" class="num">{{ d.no }}</bdi> · {{ d.amount | money }}</span></div>
          <div class="done-actions">
            <a tuiButton appearance="flat" size="s" iconStart="@tui.file-text" [routerLink]="['/m/vendor-payment', d.id]">{{ t('accounting.doc.open') }}</a>
            @if (vendorId) { <a tuiButton appearance="flat" size="s" iconStart="@tui.truck" [routerLink]="['/accounting/vendors', vendorId]">{{ t('accounting.bill.toVendor') }}</a> }
            <button tuiButton type="button" appearance="primary" size="s" iconStart="@tui.plus" (click)="again()">{{ t('accounting.doc.again') }}</button>
          </div>
        </div>
      } @else if (vendorsRes.isLoading() && !vendors()) {
        <div class="card"><span class="sk" [tuiSkeleton]="true">—</span></div>
      } @else if (vendors(); as vs) {
        @if (opts(); as o) { @if (!o.live) { <ecms-acc-not-live /> } }
        <form class="card grid-form" (submit)="$event.preventDefault(); save()" novalidate>
          <tui-textfield tuiChevron [stringify]="vendorLabel" class="wide">
            <label tuiLabel>{{ t('accounting.vendors.vendor') }}</label>
            <input tuiSelect name="vendor" [ngModel]="vendorId" (ngModelChange)="pickVendor($event)" [attr.data-testid]="TID.acc.payVendor" />
            <tui-data-list *tuiDropdown>
              @for (v of vs; track v.id) { <button tuiOption type="button" [value]="v.id">{{ v.name }} · {{ v.balance | money }}</button> }
            </tui-data-list>
          </tui-textfield>
          <tui-textfield>
            <label tuiLabel>{{ t('accounting.common.amount') }}</label>
            <input tuiInput name="amount" inputmode="decimal" dir="ltr" autocomplete="off" [ngModel]="amountText()" (ngModelChange)="amountText.set($event)"
                   [attr.data-testid]="TID.acc.payAmount" />
          </tui-textfield>
          @if (restricted()) {
            @if (ownShift(); as sh) {
              <p class="muted" [attr.data-testid]="TID.acc.docOwnShift">{{ t('accounting.doc.ownShift', { no: sh.shiftNo, drawer: sh.drawerName }) }}</p>
            } @else if (shiftLoaded()) {
              <div tuiNotification appearance="warning" size="s" icon="@tui.lock" class="wide" [attr.data-testid]="TID.acc.docNoShift">{{ t('accounting.pay.noShift') }}</div>
            }
          } @else {
            <tui-textfield tuiChevron [stringify]="treasuryLabel">
              <label tuiLabel>{{ t('accounting.doc.paidFrom') }}</label>
              <input tuiSelect name="treasury" [(ngModel)]="treasuryId" [attr.data-testid]="TID.acc.payTreasury" />
              <tui-data-list *tuiDropdown>
                <button tuiOption type="button" [value]="0">{{ t('accounting.doc.defaultTreasury') }}</button>
                @for (tr of opts()?.treasuries ?? []; track tr.id) { <button tuiOption type="button" [value]="tr.id">{{ tr.name | l }}</button> }
                @if (canOwner() && opts()?.ownerAccountId) { <button tuiOption type="button" [value]="opts()!.ownerAccountId">{{ t('accounting.pay.byOwner') }}</button> }
              </tui-data-list>
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>{{ t('accounting.common.date') }}</label>
              <input tuiInputDate name="date" [(ngModel)]="date" [max]="maxDay" [attr.data-testid]="TID.acc.payDate" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
          }
          <tui-textfield>
            <label tuiLabel>{{ t('accounting.pay.reference') }}</label>
            <input tuiInput name="reference" dir="auto" autocomplete="off" [maxlength]="refMax" [(ngModel)]="reference" [attr.data-testid]="TID.acc.payReference" />
          </tui-textfield>
          <tui-textfield class="wide">
            <label tuiLabel>{{ t('accounting.common.note') }}</label>
            <input tuiInput name="note" dir="auto" autocomplete="off" [maxlength]="noteMax" [(ngModel)]="note" [attr.data-testid]="TID.acc.payNote" />
          </tui-textfield>

          <div class="wide alloc">
            <div class="alloc-head">
              <h2 class="card-title">{{ t('accounting.pay.allocation') }}</h2>
              <label class="switch">
                <input tuiSwitch type="checkbox" size="s" name="auto" [ngModel]="auto()" (ngModelChange)="setAuto($event)" [attr.data-testid]="TID.acc.payAuto" />
                {{ t('accounting.pay.auto') }}
              </label>
            </div>
            @if (!vendorId) { <p class="muted">{{ t('accounting.bill.pickVendor') }}</p> }
            @else if (openRes.isLoading()) { <span class="sk small" [tuiSkeleton]="true">—</span> }
            @else if (!bills().length) { <p class="muted" [attr.data-testid]="TID.acc.payNoBills">{{ t('accounting.pay.noBills') }}</p> }
            @else {
              <div class="table-wrap">
                <table class="rep">
                  <thead><tr><th>{{ t('accounting.bill.no') }}</th><th>{{ t('accounting.bill.dueDate') }}</th><th class="n hide-s">{{ t('accounting.bill.open') }}</th>
                    <th class="n">{{ t('accounting.pay.allocated') }}</th></tr></thead>
                  <tbody>
                    @for (b of bills(); track b.id) {
                      <tr [attr.data-testid]="TID.acc.payBill(b.id)">
                        <td><bdi dir="ltr" class="num">{{ b.no }}</bdi>@if (b.reference) { <br /><small><bdi>{{ b.reference }}</bdi></small> }</td>
                        <td class="nowrap" [class.bad]="overdue(b.dueDate)">{{ b.dueDate | appDate }}</td>
                        <td class="n hide-s">{{ b.open | money }}</td>
                        <td class="n">
                          @if (auto()) { {{ (autoAlloc().get(b.id) ?? 0) | money }} } @else {
                            <input class="mini" [name]="'b' + b.id" inputmode="decimal" dir="ltr" autocomplete="off" [ngModel]="manual()[b.id] ?? ''"
                                   (ngModelChange)="setManual(b.id, $event)" [attr.aria-label]="b.no" />
                          }
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            }
            @if (amount() > 0) {
              <p class="muted" [attr.data-testid]="TID.acc.payUnallocated">{{ unallocated() > 0 ? t('accounting.pay.advance', { amount: (unallocated() | money) }) : t('accounting.pay.allAllocated') }}</p>
            }
          </div>
          <tui-error class="wide" [error]="tried() && invalid() ? t('accounting.pay.invalid.' + invalid()) : null" />
          <div class="actions wide">
            <button tuiButton type="submit" appearance="accent" size="m" iconStart="@tui.banknote-arrow-up" [loading]="saving()"
                    [disabled]="(restricted() && !ownShift()) || opts()?.live === false" [attr.data-testid]="TID.acc.paySave">{{ t('accounting.pay.save') }}</button>
          </div>
        </form>
      } @else {
        <div class="card"><div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div></div>
      }
    </section>
  `,
  styles: [ACC_STYLES, `
    .alloc { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .alloc-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--ecms-space-2); }
    .switch { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; }
    .mini { inline-size: 7rem; max-inline-size: 100%; padding: 6px 8px; border: 1px solid var(--ecms-border-strong); border-radius: var(--ecms-radius-s);
      background: var(--ecms-surface); color: inherit; font: inherit; text-align: end; }
    .sk.small { block-size: 60px; }
    .done { flex-direction: row; flex-wrap: wrap; align-items: center; }
    .done-ico { font-size: 28px; color: var(--ecms-ok); }
    .done-text { flex: 1 1 16rem; display: flex; flex-direction: column; gap: 4px; }
    .done-actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    @media (max-width: 599.98px) { .hide-s { display: none; } .mini { inline-size: 5.5rem; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VendorPaymentNewPage {
  private api = inject(AccountingApi);
  private auth = inject(AuthService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly today = cairoToday();
  /** past its due date (isOverdue: one definition everywhere) */
  protected readonly overdue = (due: string) => isOverdue(due, this.today);
  protected readonly maxDay = isoToDay(cairoToday());
  protected readonly noteMax = ACC_LIMITS.noteMax;
  protected readonly refMax = ACC_LIMITS.referenceMax;

  readonly vendorParam = input<string | undefined>(undefined, { alias: 'vendorId' });
  readonly billParam = input<string | undefined>(undefined, { alias: 'billId' });
  readonly allowed = computed(() => canPayVendor(this.auth.user()));
  /** a cashier: her own open shift's drawer, today (no treasury or date picker) */
  readonly restricted = computed(() => !canTransferCash(this.auth.user()) && !canApproveExpense(this.auth.user()));
  readonly canOwner = computed(() => canApproveExpense(this.auth.user()));

  protected readonly vendorsRes = rxResource({ params: () => (this.allowed() ? true : undefined), stream: () => this.api.vendors() });
  readonly vendors = computed(() => (this.vendorsRes.hasValue() ? this.vendorsRes.value().filter((v) => v.active) : null));
  protected readonly optsRes = rxResource({ params: () => (this.allowed() ? { lang: this.i18n.lang() } : undefined), stream: () => this.api.options() });
  readonly opts = computed(() => (this.optsRes.hasValue() ? this.optsRes.value() : null));
  protected readonly shiftRes = rxResource({
    params: () => (this.allowed() && this.restricted() && canUseShift(this.auth.user()) ? true : undefined),
    stream: () => this.api.currentShift(),
  });
  readonly ownShift = computed(() => {
    const s = this.shiftRes.hasValue() ? this.shiftRes.value().shift : null;
    return s && s.state === 'open' ? s : null;
  });
  readonly shiftLoaded = computed(() => !canUseShift(this.auth.user()) || this.shiftRes.hasValue() || !!this.shiftRes.error());

  protected vendorId: number | null = null;
  readonly vendorSig = signal<number | null>(null);
  protected readonly openRes = rxResource({ params: () => (this.vendorSig() ? { id: this.vendorSig()! } : undefined), stream: ({ params }) => this.api.vendorOpen(params.id) });
  readonly bills = computed(() => (this.openRes.hasValue() ? this.openRes.value().bills : []));
  readonly amountText = signal('');
  readonly amount = computed(() => parseMoney(this.amountText()) ?? 0);
  readonly auto = signal(true);
  readonly manual = signal<Record<number, string>>({});
  readonly autoAlloc = computed(() => oldestFirst(this.bills(), this.amount()));
  readonly allocated = computed(() => this.auto()
    ? round2([...this.autoAlloc().values()].reduce((s, v) => s + v, 0))
    : round2(Object.values(this.manual()).reduce((s, v) => s + (parseMoney(v) ?? 0), 0)));
  readonly unallocated = computed(() => round2(this.amount() - this.allocated()));
  protected treasuryId = 0;
  protected date: string | null = cairoToday();
  protected reference = '';
  protected note = '';
  readonly saving = signal(false);
  readonly tried = signal(false);
  readonly done = signal<VendorDocResponse | null>(null);
  private key = newKey();

  constructor() {
    effect(() => {
      const vs = this.vendors();
      const v = Number(this.vendorParam());
      if (!vs || !v || untracked(() => this.vendorId)) return;
      if (vs.some((x) => x.id === v)) untracked(() => this.pickVendor(v));
    });
    // ?billId=: that bill's open amount, by hand
    effect(() => {
      const b = Number(this.billParam());
      const bill = this.bills().find((x) => x.id === b);
      if (!bill || untracked(() => this.amountText())) return;
      untracked(() => {
        this.amountText.set(String(bill.open));
        this.auto.set(false);
        this.manual.set({ [bill.id]: String(bill.open) });
      });
    });
  }

  protected readonly vendorLabel = (id: number | null): string => this.vendors()?.find((v) => v.id === id)?.name ?? '';
  protected readonly treasuryLabel = (id: number): string => {
    if (!id) return this.i18n.t('accounting.doc.defaultTreasury');
    if (id === this.opts()?.ownerAccountId) return this.i18n.t('accounting.pay.byOwner');
    const tr = this.opts()?.treasuries.find((x) => x.id === id);
    return tr ? this.i18n.l(tr.name) : '';
  };

  pickVendor(id: number | null) {
    this.vendorId = id;
    this.vendorSig.set(id);
    this.manual.set({});
  }

  setAuto(on: boolean) {
    this.auto.set(on);
    // switching to «by hand» starts from what oldest-first would do
    if (!on) this.manual.set(Object.fromEntries([...this.autoAlloc()].map(([id, v]) => [id, String(v)])));
  }

  setManual(id: number, v: string) {
    this.manual.update((m) => ({ ...m, [id]: v }));
  }

  invalid(): string | null {
    if (!this.vendorId) return 'vendor';
    if (!(this.amount() > 0) || this.amount() > ACC_LIMITS.amountMax) return 'amount';
    if (!this.auto()) {
      for (const b of this.bills()) {
        const v = parseMoney(this.manual()[b.id] ?? '') ?? 0;
        if (v < 0 || v > b.open) return 'exceeds';
      }
      if (this.unallocated() < 0) return 'total';
    }
    return null;
  }

  async save() {
    this.tried.set(true);
    if (this.invalid() || this.saving()) return;
    this.saving.set(true);
    try {
      const free = !this.restricted();
      const allocations = this.auto() ? null : this.bills()
        .map((b) => ({ billId: b.id, amount: parseMoney(this.manual()[b.id] ?? '') ?? 0 })).filter((a) => a.amount > 0);
      const r = await firstValueFrom(this.api.vendorPayment({
        vendorId: this.vendorId!, amount: this.amount(), treasuryId: free ? (this.treasuryId || null) : null, date: free ? (this.date ?? null) : null,
        reference: this.reference.trim() || null, note: this.note.trim() || null, allocations,
      }, this.key));
      this.done.set(r);
      this.toast.success(this.i18n.t('accounting.pay.done'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.saving.set(false);
    }
  }

  again() {
    this.done.set(null);
    this.key = newKey();
    this.amountText.set('');
    this.auto.set(true);
    this.manual.set({});
    this.treasuryId = 0;
    this.date = cairoToday();
    this.reference = '';
    this.note = '';
    this.tried.set(false);
    this.openRes.reload();
  }
}
