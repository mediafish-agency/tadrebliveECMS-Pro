import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDataList, TuiDropdown, TuiError, TuiInput, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiInputDate, TuiSelect, TuiSkeleton } from '@taiga-ui/kit';
import { ACC_LIMITS, TID, cairoToday, canPostJournal, parseMoney, round2, type OpeningResponse } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { isoToDay } from '../../../core/ui/taiga.providers';
import { EmptyState } from '../../../shared/ui/empty-state';
import { ACC_STYLES } from '../acc-ui';
import { AccountingApi, newKey } from '../accounting-api';
import { AccNotLive } from '../acc-not-live';

interface VendorDraft { vendorId: number | null; amount: string; dueDate: string | null; reference: string }
interface LineDraft { accountId: number | null; debit: string; credit: string }

/**
 * /accounting/opening «الأرصدة الافتتاحية» (ACC-2; acc:journal): what the center owed and owned before its accounting
 * started that the go-live step does not hold — each vendor's balance (an opening bill: paid and aged like any bill) and
 * the other balance sheet accounts (fixed assets, accrued expenses, capital…), posted as one entry whose difference goes to
 * 3104 «أرصدة افتتاحية». The treasuries are the go-live step's; the students', the stock's and goods received come from
 * their records (none offered here). The earlier runs listed. One Idempotency-Key per run.
 */
@Component({
  selector: 'ecms-acc-opening-page',
  imports: [
    FormsModule, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiCalendar, TuiChevron, TuiDataList, TuiDropdown, TuiError, TuiInput, TuiInputDate,
    TuiLabel, TuiNotification, TuiSelect, TuiSkeleton, TuiTextfield, PageHeader, EmptyState, AccNotLive, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.acc.opening">
      <ecms-page-header [title]="t('accounting.opening.title')" [subtitle]="t('accounting.opening.subtitle')" />

      @if (!allowed()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else if (res.isLoading() && !state()) {
        <div class="card"><span class="sk" [tuiSkeleton]="true">—</span></div>
      } @else if (state(); as s) {
        @if (!s.live) { <ecms-acc-not-live /> }
        <div tuiNotification appearance="info" size="s" icon="@tui.info">{{ t('accounting.opening.what') }}</div>
        @if (done(); as d) {
          <div tuiNotification appearance="positive" size="s" icon="@tui.circle-check" role="status">
            {{ t('accounting.opening.done', { bills: d.bills.length }) }}
            @if (d.entryId) { <a [routerLink]="['/accounting/entries', d.entryId]">{{ t('accounting.opening.openEntry') }}</a> }
          </div>
        }
        <form class="card form" (submit)="$event.preventDefault(); save()" novalidate>
          <div class="grid-form">
            <tui-textfield>
              <label tuiLabel>{{ t('accounting.opening.date') }}</label>
              <input tuiInputDate name="date" [(ngModel)]="date" [max]="maxDay" [attr.data-testid]="TID.acc.openingDate" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
            <tui-textfield class="wide-2">
              <label tuiLabel>{{ t('accounting.common.memo') }}</label>
              <input tuiInput name="memo" dir="auto" autocomplete="off" [maxlength]="noteMax" [(ngModel)]="memo" [attr.data-testid]="TID.acc.openingMemo" />
            </tui-textfield>
          </div>
          @if (s.lockDate) { <p class="muted">{{ t('accounting.opening.lockHint', { date: (s.lockDate | appDate) }) }}</p> }

          <h2 class="card-title">{{ t('accounting.opening.vendors') }}</h2>
          <p class="muted">{{ t('accounting.opening.vendorsHint') }}</p>
          @for (v of vendors(); track $index; let i = $index) {
            <div class="row" [attr.data-testid]="TID.acc.openingVendor(i)">
              <tui-textfield tuiChevron [stringify]="vendorLabel" class="grow">
                <label tuiLabel>{{ t('accounting.vendors.vendor') }}</label>
                <input tuiSelect [name]="'v' + i" [(ngModel)]="v.vendorId" />
                <tui-data-list *tuiDropdown>
                  @for (o of s.vendors; track o.id) { <button tuiOption type="button" [value]="o.id">{{ o.name }}@if (o.balance) { · {{ o.balance | money }} }</button> }
                </tui-data-list>
              </tui-textfield>
              <tui-textfield class="amt">
                <label tuiLabel>{{ t('accounting.opening.owed') }}</label>
                <input tuiInput [name]="'va' + i" inputmode="decimal" dir="ltr" autocomplete="off" [ngModel]="v.amount" (ngModelChange)="v.amount = $event; bump()"
                       [attr.data-testid]="TID.acc.openingVendorAmount(i)" />
              </tui-textfield>
              <tui-textfield class="amt">
                <label tuiLabel>{{ t('accounting.bill.dueDate') }}</label>
                <input tuiInputDate [name]="'vd' + i" [(ngModel)]="v.dueDate" />
                <tui-calendar *tuiDropdown />
              </tui-textfield>
              <button tuiButton type="button" appearance="flat" size="s" iconStart="@tui.trash-2" [attr.aria-label]="t('accounting.common.remove')" (click)="removeVendor(i)"></button>
            </div>
            @if (unbilledOf(v.vendorId); as rs) {
              @if (rs.length) {
                <div tuiNotification appearance="warning" size="s" icon="@tui.package-plus" [attr.data-testid]="TID.acc.openingUnbilled(i)">
                  {{ t('accounting.opening.unbilled') }}
                  @for (r of rs; track r.id) {
                    <a routerLink="/accounting/vendor-bills/new" [queryParams]="{ vendorId: v.vendorId, receiptId: r.id }"><bdi dir="ltr" class="num">{{ r.no }}</bdi></a>&ngsp;
                  }
                </div>
              }
            }
          }
          <div><button tuiButton type="button" appearance="flat" size="s" iconStart="@tui.plus" (click)="addVendor()" [disabled]="!s.vendors.length"
                       [attr.data-testid]="TID.acc.openingAddVendor">{{ t('accounting.opening.addVendor') }}</button></div>

          <h2 class="card-title">{{ t('accounting.opening.accounts') }}</h2>
          <p class="muted">{{ t('accounting.opening.accountsHint') }}</p>
          @for (l of lines(); track $index; let i = $index) {
            <div class="row" [attr.data-testid]="TID.acc.openingLine(i)">
              <tui-textfield tuiChevron [stringify]="accountLabel" class="grow">
                <label tuiLabel>{{ t('accounting.common.account') }}</label>
                <input tuiSelect [name]="'a' + i" [(ngModel)]="l.accountId" [attr.data-testid]="TID.acc.openingLineAccount(i)" />
                <tui-data-list *tuiDropdown>
                  @for (a of s.accounts; track a.id) { <button tuiOption type="button" [value]="a.id">{{ a.code }} — {{ a.name | l }}</button> }
                </tui-data-list>
              </tui-textfield>
              <tui-textfield class="amt">
                <label tuiLabel>{{ t('accounting.common.debit') }}</label>
                <input tuiInput [name]="'d' + i" inputmode="decimal" dir="ltr" autocomplete="off" [ngModel]="l.debit" (ngModelChange)="l.debit = $event; bump()"
                       [attr.data-testid]="TID.acc.openingLineDebit(i)" />
              </tui-textfield>
              <tui-textfield class="amt">
                <label tuiLabel>{{ t('accounting.common.credit') }}</label>
                <input tuiInput [name]="'c' + i" inputmode="decimal" dir="ltr" autocomplete="off" [ngModel]="l.credit" (ngModelChange)="l.credit = $event; bump()"
                       [attr.data-testid]="TID.acc.openingLineCredit(i)" />
              </tui-textfield>
              <button tuiButton type="button" appearance="flat" size="s" iconStart="@tui.trash-2" [attr.aria-label]="t('accounting.common.remove')" (click)="removeLine(i)"></button>
            </div>
          }
          <div><button tuiButton type="button" appearance="flat" size="s" iconStart="@tui.plus" (click)="addLine()" [attr.data-testid]="TID.acc.openingAddLine">
            {{ t('accounting.opening.addLine') }}</button></div>

          <dl class="facts" [attr.data-testid]="TID.acc.openingBalance">
            <div><dt>{{ t('accounting.opening.vendorsTotal') }}</dt><dd>{{ vendorsTotal() | money }}</dd></div>
            <div><dt>{{ t('accounting.common.debit') }}</dt><dd>{{ totals().debit | money }}</dd></div>
            <div><dt>{{ t('accounting.common.credit') }}</dt><dd>{{ totals().credit | money }}</dd></div>
            <div><dt>{{ t('accounting.opening.toOpening') }}</dt><dd>{{ totals().diff | money }}</dd></div>
          </dl>
          <tui-error [error]="tried() && invalid() ? t('accounting.opening.invalid.' + invalid()) : null" />
          <div class="actions">
            <button tuiButton type="submit" appearance="accent" size="m" iconStart="@tui.check" [loading]="saving()" [disabled]="!s.live"
                    [attr.data-testid]="TID.acc.openingSave">{{ t('accounting.opening.save') }}</button>
          </div>
        </form>

        <div class="card" [attr.data-testid]="TID.acc.openingRuns">
          <h2 class="card-title">{{ t('accounting.opening.runs') }}</h2>
          @if (!s.runs.length) { <p class="muted">{{ t('accounting.opening.noRuns') }}</p> } @else {
            <div class="table-wrap">
              <table class="rep">
                <thead><tr><th>{{ t('accounting.common.date') }}</th><th>{{ t('accounting.common.memo') }}</th><th class="n">{{ t('accounting.opening.bills') }}</th>
                  <th class="n">{{ t('accounting.common.total') }}</th><th>{{ t('accounting.lock.by') }}</th></tr></thead>
                <tbody>
                  @for (r of s.runs; track r.id) {
                    <tr><td class="nowrap">{{ r.date | appDate }}</td>
                      <td>@if (r.entryId) { <a [routerLink]="['/accounting/entries', r.entryId]"><bdi>{{ r.memo ?? t('accounting.opening.title') }}</bdi></a> } @else { <bdi>{{ r.memo ?? '' }}</bdi> }</td>
                      <td class="n num">{{ r.bills | num }}</td><td class="n">{{ r.total | money }}</td><td><bdi>{{ r.createdBy ?? '' }}</bdi></td></tr>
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
    .form { gap: var(--ecms-space-3); }
    .wide-2 { grid-column: span 2; }
    .row { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) auto; gap: var(--ecms-space-2); align-items: end; }
    .actions { justify-content: flex-end; }
    @media (max-width: 599.98px) {
      .wide-2 { grid-column: auto; }
      .row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; }
      .row .grow { grid-column: 1 / -1; }
    }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OpeningPage {
  private api = inject(AccountingApi);
  private auth = inject(AuthService);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly maxDay = isoToDay(cairoToday());
  protected readonly noteMax = ACC_LIMITS.noteMax;

  readonly allowed = computed(() => canPostJournal(this.auth.user()));
  protected readonly res = rxResource({ params: () => (this.allowed() ? { lang: this.i18n.lang() } : undefined), stream: () => this.api.opening() });
  readonly state = computed(() => (this.res.hasValue() ? this.res.value() : null));

  protected date: string | null = null;
  protected memo = '';
  readonly vendors = signal<VendorDraft[]>([]);
  readonly lines = signal<LineDraft[]>([{ accountId: null, debit: '', credit: '' }]);
  private readonly version = signal(0);
  readonly saving = signal(false);
  readonly tried = signal(false);
  readonly done = signal<OpeningResponse | null>(null);
  private key = newKey();

  constructor() {
    effect(() => {
      const s = this.state();
      if (s && untracked(() => this.date) === null) untracked(() => { this.date = s.defaultDate; });
    });
  }

  protected bump() {
    this.version.update((v) => v + 1);
  }

  readonly vendorsTotal = computed(() => {
    this.version();
    return round2(this.vendors().reduce((s, v) => s + (parseMoney(v.amount) ?? 0), 0));
  });
  readonly totals = computed(() => {
    this.version();
    const debit = round2(this.lines().reduce((s, l) => s + (parseMoney(l.debit) ?? 0), 0));
    const credit = round2(this.lines().reduce((s, l) => s + (parseMoney(l.credit) ?? 0), 0));
    return { debit, credit, diff: round2(debit - credit) };
  });

  protected readonly vendorLabel = (id: number | null): string => this.state()?.vendors.find((v) => v.id === id)?.name ?? '';
  /** the vendor's goods receipts not billed, dated on or before the balances' date: its opening balance waits for their bills */
  protected unbilledOf(vendorId: number | null): { id: number; no: string; date: string }[] {
    if (!vendorId) return [];
    const d = this.date ?? cairoToday();
    return (this.state()?.vendors.find((v) => v.id === vendorId)?.unbilled ?? []).filter((r) => r.date <= d);
  }
  protected readonly accountLabel = (id: number | null): string => {
    const a = this.state()?.accounts.find((x) => x.id === id);
    return a ? `${a.code} — ${this.i18n.l(a.name)}` : '';
  };

  addVendor() {
    this.vendors.update((vs) => [...vs, { vendorId: null, amount: '', dueDate: null, reference: '' }]);
  }
  removeVendor(i: number) {
    this.vendors.update((vs) => vs.filter((_, j) => j !== i));
    this.bump();
  }
  addLine() {
    this.lines.update((ls) => [...ls, { accountId: null, debit: '', credit: '' }]);
  }
  removeLine(i: number) {
    this.lines.update((ls) => ls.filter((_, j) => j !== i));
    this.bump();
  }

  private usedLines(): LineDraft[] {
    return this.lines().filter((l) => l.accountId || l.debit.trim() || l.credit.trim());
  }

  invalid(): string | null {
    if (!this.date) return 'date';
    for (const v of this.vendors()) if (!v.vendorId || !((parseMoney(v.amount) ?? 0) > 0)) return 'vendor';
    if (this.vendors().some((v) => this.unbilledOf(v.vendorId).length)) return 'unbilled';
    for (const l of this.usedLines()) {
      const d = parseMoney(l.debit) ?? 0;
      const c = parseMoney(l.credit) ?? 0;
      if (!l.accountId || (d > 0) === (c > 0)) return 'line';
    }
    if (!this.vendors().length && !this.usedLines().length) return 'empty';
    return null;
  }

  async save() {
    this.tried.set(true);
    if (this.invalid() || this.saving()) return;
    const ok = await this.confirm.ask({
      title: this.i18n.t('accounting.opening.confirmTitle'), message: this.i18n.t('accounting.opening.confirmBody'),
      confirmText: this.i18n.t('accounting.opening.save'), icon: 'check',
    });
    if (!ok) return;
    this.saving.set(true);
    try {
      const r = await firstValueFrom(this.api.postOpening({
        date: this.date!, memo: this.memo.trim() || null,
        vendors: this.vendors().map((v) => ({ vendorId: v.vendorId!, amount: parseMoney(v.amount) ?? 0, dueDate: v.dueDate ?? null, reference: v.reference.trim() || null })),
        lines: this.usedLines().map((l) => {
          const d = parseMoney(l.debit) ?? 0;
          return d > 0 ? { accountId: l.accountId!, debit: d } : { accountId: l.accountId!, credit: parseMoney(l.credit) ?? 0 };
        }),
      }, this.key));
      this.done.set(r);
      this.toast.success(this.i18n.t('accounting.opening.done', { bills: r.bills.length }));
      this.key = newKey();
      this.vendors.set([]);
      this.lines.set([{ accountId: null, debit: '', credit: '' }]);
      this.memo = '';
      this.tried.set(false);
      this.bump();
      this.res.reload();
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.saving.set(false);
    }
  }
}
