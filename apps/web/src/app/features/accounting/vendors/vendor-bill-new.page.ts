import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom, of } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import {
  TuiButton, TuiCalendar, TuiCheckbox, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiNotification, TuiTextfield,
} from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiChip, TuiInputDate, TuiSelect, TuiSkeleton } from '@taiga-ui/kit';
import {
  ACC_LIMITS, TID, cairoToday, canPostJournal, canReadAccounts, canRecordVendorBill, canSeeCosts, parseMoney, round2,
  type AccAccountDto, type VendorDocResponse,
} from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { isoToDay } from '../../../core/ui/taiga.providers';
import { EmptyState } from '../../../shared/ui/empty-state';
import { ACC_STYLES, accName, treeOrder } from '../acc-ui';
import { AccountingApi, newKey } from '../accounting-api';
import { AccNotLive } from '../acc-not-live';

type Kind = 'receipt' | 'expense';
interface LineDraft { accountId: number | null; amount: string; memo: string }
const ATTACH_TYPES = 'image/png,image/jpeg,image/webp,application/pdf';
const ATTACH_MAX = 3 * 1024 * 1024;

/**
 * /accounting/vendor-bills/new «فاتورة مورد جديدة» (vendor-bill:create; ?vendorId=&receiptId= preselect): the vendor, then
 *   - «من أذون استلام»: its goods receipts not billed yet (and those received without a vendor), ticked; the amount on the
 *     vendor's invoice (default their received value); the difference shows as «فروق أسعار المشتريات» before saving;
 *   - «مصروفات بالآجل»: lines of an expense account (or a fixed asset) and an amount;
 * the date, the due date (the aging counts from it), the vendor's invoice number, a note and its photo / PDF. The vendor's
 * advances pay it at once (oldest first). One Idempotency-Key per bill.
 */
@Component({
  selector: 'ecms-acc-vendor-bill-new',
  imports: [
    FormsModule, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiCalendar, TuiCheckbox, TuiChevron, TuiChip, TuiDataList, TuiDropdown, TuiError,
    TuiIcon, TuiInput, TuiInputDate, TuiLabel, TuiNotification, TuiSelect, TuiSkeleton, TuiTextfield, PageHeader, EmptyState, AccNotLive, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page narrow enter" *transloco="let t" [attr.data-testid]="TID.acc.billNew">
      <ecms-page-header [title]="t('accounting.bill.newTitle')" [subtitle]="t('accounting.bill.newHint')" [pinnable]="false">
        <a tuiButton appearance="secondary" size="s" iconStart="@tui.list" routerLink="/m/vendor-bill">{{ t('accounting.vendors.bills') }}</a>
      </ecms-page-header>

      @if (!allowed()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else if (done(); as d) {
        <div class="card done" role="status" [attr.data-testid]="TID.acc.docDone">
          <tui-icon icon="@tui.circle-check" class="done-ico" />
          <div class="done-text"><strong>{{ t('accounting.bill.done') }}</strong><span><bdi dir="ltr" class="num">{{ d.no }}</bdi> · {{ d.amount | money }}</span></div>
          <div class="done-actions">
            <a tuiButton appearance="flat" size="s" iconStart="@tui.file-text" [routerLink]="['/m/vendor-bill', d.id]">{{ t('accounting.doc.open') }}</a>
            @if (vendorId) { <a tuiButton appearance="flat" size="s" iconStart="@tui.truck" [routerLink]="['/accounting/vendors', vendorId]">{{ t('accounting.bill.toVendor') }}</a> }
            <button tuiButton type="button" appearance="primary" size="s" iconStart="@tui.plus" (click)="again()">{{ t('accounting.doc.again') }}</button>
          </div>
        </div>
      } @else if (vendorsRes.isLoading() && !vendors()) {
        <div class="card"><span class="sk" [tuiSkeleton]="true">—</span></div>
      } @else if (vendors(); as vs) {
        @if (live() === false) { <ecms-acc-not-live /> }
        @if (!vs.length) {
          <div class="card"><ecms-empty-state icon="truck" [title]="t('accounting.vendors.empty')" [message]="t('accounting.vendors.emptyHint')" /></div>
        } @else {
          <form class="card grid-form" (submit)="$event.preventDefault(); save()" novalidate>
            <tui-textfield tuiChevron [stringify]="vendorLabel" class="wide">
              <label tuiLabel>{{ t('accounting.vendors.vendor') }}</label>
              <input tuiSelect name="vendor" [ngModel]="vendorId" (ngModelChange)="pickVendor($event)" [attr.data-testid]="TID.acc.billVendor" />
              <tui-data-list *tuiDropdown>
                @for (v of vs; track v.id) { <button tuiOption type="button" [value]="v.id">{{ v.name }}</button> }
              </tui-data-list>
            </tui-textfield>
            <div class="wide kinds" role="radiogroup" [attr.aria-label]="t('accounting.bill.kind')">
              @for (k of kinds; track k) {
                <button tuiChip type="button" size="s" role="radio" [attr.aria-checked]="kind() === k" [appearance]="kind() === k ? 'primary' : 'neutral'"
                        (click)="kind.set(k)" [attr.data-testid]="TID.acc.billKind(k)">{{ t('accounting.bill.kinds.' + k) }}</button>
              }
            </div>

            @if (kind() === 'receipt') {
              <div class="wide">
                @if (!vendorId) { <p class="muted">{{ t('accounting.bill.pickVendor') }}</p> }
                @else if (openRes.isLoading()) { <span class="sk small" [tuiSkeleton]="true">—</span> }
                @else if (!receipts().length) { <p class="muted" [attr.data-testid]="TID.acc.billNoReceipts">{{ t('accounting.bill.noReceipts') }}</p> }
                @else {
                  <ul class="checks">
                    @for (r of receipts(); track r.id) {
                      <li>
                        <label [attr.data-testid]="TID.acc.billReceipt(r.id)">
                          <input tuiCheckbox type="checkbox" [name]="'r' + r.id" [ngModel]="picked().has(r.id)" (ngModelChange)="toggle(r.id, $event)" />
                          <span><bdi dir="ltr" class="num">{{ r.no }}</bdi> · {{ r.date | appDate }}@if (r.reference) { · <bdi>{{ r.reference }}</bdi> }
                            @if (r.vendorId === null) { <small> · {{ t('accounting.bill.noVendor') }}</small> }</span>
                          @if (r.grni !== null) { <span class="n">{{ r.grni | money }}</span> }
                        </label>
                      </li>
                    }
                  </ul>
                  @if (costs()) { <p class="sum" [attr.data-testid]="TID.acc.billGrni">{{ t('accounting.bill.received') }}: <strong>{{ grni() | money }}</strong></p> }
                }
              </div>
              <tui-textfield>
                <label tuiLabel>{{ t('accounting.bill.invoiceAmount') }}</label>
                <input tuiInput name="amount" inputmode="decimal" dir="ltr" autocomplete="off" [placeholder]="grni() ? grni() + '' : ''" [ngModel]="amountText()"
                       (ngModelChange)="amountText.set($event)" [attr.data-testid]="TID.acc.billAmount" />
              </tui-textfield>
              @if (costs() && variance() !== 0 && picked().size) {
                <p class="muted variance" [attr.data-testid]="TID.acc.billVariance">
                  {{ (variance() > 0 ? t('accounting.bill.varianceUp') : t('accounting.bill.varianceDown')) }}: {{ abs(variance()) | money }}</p>
              }
            } @else {
              <div class="wide lines">
                @for (l of lines(); track $index; let i = $index) {
                  <div class="line" [attr.data-testid]="TID.acc.billLine(i)">
                    <tui-textfield tuiChevron [stringify]="accountLabel" class="acc">
                      <label tuiLabel>{{ t('accounting.common.account') }}</label>
                      <input tuiSelect [name]="'acc' + i" [(ngModel)]="l.accountId" [attr.data-testid]="TID.acc.billLineAccount(i)" />
                      <tui-data-list *tuiDropdown>
                        @for (a of accounts(); track a.id) { <button tuiOption type="button" [value]="a.id">{{ a.code }} — {{ name(a) }}</button> }
                      </tui-data-list>
                    </tui-textfield>
                    <tui-textfield class="amt">
                      <label tuiLabel>{{ t('accounting.common.amount') }}</label>
                      <input tuiInput [name]="'amt' + i" inputmode="decimal" dir="ltr" autocomplete="off" [ngModel]="l.amount" (ngModelChange)="setAmount(i, $event)"
                             [attr.data-testid]="TID.acc.billLineAmount(i)" />
                    </tui-textfield>
                    <tui-textfield class="memo">
                      <label tuiLabel>{{ t('accounting.common.memo') }}</label>
                      <input tuiInput [name]="'memo' + i" dir="auto" autocomplete="off" [maxlength]="noteMax" [(ngModel)]="l.memo" />
                    </tui-textfield>
                    @if (lines().length > 1) {
                      <button tuiButton type="button" appearance="flat" size="s" iconStart="@tui.trash-2" [attr.aria-label]="t('accounting.common.remove')"
                              (click)="removeLine(i)" [attr.data-testid]="TID.acc.billRemoveLine(i)"></button>
                    }
                  </div>
                }
                <div class="line-foot">
                  <button tuiButton type="button" appearance="flat" size="s" iconStart="@tui.plus" (click)="addLine()" [disabled]="lines().length >= linesMax"
                          [attr.data-testid]="TID.acc.billAddLine">{{ t('accounting.bill.addLine') }}</button>
                  <span>{{ t('accounting.common.total') }}: <strong>{{ linesTotal() | money }}</strong></span>
                </div>
              </div>
            }

            <tui-textfield>
              <label tuiLabel>{{ t('accounting.common.date') }}</label>
              <input tuiInputDate name="date" [(ngModel)]="date" [max]="maxDay" [attr.data-testid]="TID.acc.billDate" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>{{ t('accounting.bill.dueDate') }}</label>
              <input tuiInputDate name="due" [(ngModel)]="dueDate" [attr.data-testid]="TID.acc.billDue" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
            <tui-textfield>
              <label tuiLabel>{{ t('accounting.bill.reference') }}</label>
              <input tuiInput name="reference" dir="auto" autocomplete="off" [maxlength]="refMax" [(ngModel)]="reference" [attr.data-testid]="TID.acc.billReference" />
            </tui-textfield>
            <tui-textfield class="wide">
              <label tuiLabel>{{ t('accounting.common.note') }}</label>
              <input tuiInput name="note" dir="auto" autocomplete="off" [maxlength]="noteMax" [(ngModel)]="note" [attr.data-testid]="TID.acc.billNote" />
            </tui-textfield>
            <div class="wide attach">
              <label class="file">
                <tui-icon icon="@tui.paperclip" />
                <span>{{ file() ? file()!.name : t('accounting.bill.attach') }}</span>
                <input type="file" [accept]="attachTypes" (change)="pickFile($event)" [attr.data-testid]="TID.acc.billAttach" />
              </label>
              @if (file()) { <button tuiButton type="button" appearance="flat" size="xs" iconStart="@tui.x" (click)="file.set(null)">{{ t('accounting.common.remove') }}</button> }
            </div>
            <tui-error class="wide" [error]="tried() && invalid() ? t('accounting.bill.invalid.' + invalid()) : null" />
            <div class="actions wide">
              <button tuiButton type="submit" appearance="accent" size="m" iconStart="@tui.file-plus" [loading]="saving()" [disabled]="live() === false"
                      [attr.data-testid]="TID.acc.billSave">{{ t('accounting.bill.save') }}</button>
            </div>
          </form>
        }
      } @else {
        <div class="card"><div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div></div>
      }
    </section>
  `,
  styles: [ACC_STYLES, `
    .kinds { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .checks { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
    .checks label { display: flex; align-items: center; gap: 8px; cursor: pointer; padding: 6px 8px; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .checks label span:first-of-type { flex: 1 1 auto; min-inline-size: 0; overflow-wrap: anywhere; }
    .checks .n { white-space: nowrap; font-weight: 600; }
    .sum, .variance { margin: 8px 0 0; }
    .sk.small { block-size: 60px; }
    .lines { display: flex; flex-direction: column; gap: var(--ecms-space-2); }
    .line { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1.5fr) auto; gap: var(--ecms-space-2); align-items: end; }
    .line-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--ecms-space-2); }
    .attach { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .file { position: relative; display: inline-flex; align-items: center; gap: 6px; padding: 8px 12px; border: 1px dashed var(--ecms-border-strong);
      border-radius: var(--ecms-radius-m); cursor: pointer; max-inline-size: 100%; overflow: hidden; }
    .file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
    .done { flex-direction: row; flex-wrap: wrap; align-items: center; }
    .done-ico { font-size: 28px; color: var(--ecms-ok); }
    .done-text { flex: 1 1 16rem; display: flex; flex-direction: column; gap: 4px; }
    .done-actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    @media (max-width: 599.98px) { .line { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } .line .acc, .line .memo { grid-column: 1 / -1; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VendorBillNewPage {
  private api = inject(AccountingApi);
  private auth = inject(AuthService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly kinds: readonly Kind[] = ['receipt', 'expense'];
  protected readonly maxDay = isoToDay(cairoToday());
  protected readonly noteMax = ACC_LIMITS.noteMax;
  protected readonly refMax = ACC_LIMITS.referenceMax;
  protected readonly linesMax = ACC_LIMITS.billLinesMax;
  protected readonly attachTypes = ATTACH_TYPES;
  protected readonly abs = Math.abs;

  /** ?vendorId=, ?receiptId= (component input binding) */
  readonly vendorParam = input<string | undefined>(undefined, { alias: 'vendorId' });
  readonly receiptParam = input<string | undefined>(undefined, { alias: 'receiptId' });
  readonly allowed = computed(() => canRecordVendorBill(this.auth.user()));

  protected readonly vendorsRes = rxResource({ params: () => (this.allowed() ? true : undefined), stream: () => this.api.vendors() });
  readonly vendors = computed(() => (this.vendorsRes.hasValue() ? this.vendorsRes.value().filter((v) => v.active) : null));
  protected readonly optionsRes = rxResource({ params: () => (this.allowed() ? true : undefined), stream: () => this.api.options() });
  readonly live = computed(() => (this.optionsRes.hasValue() ? this.optionsRes.value().live : null));
  /** what an expense line may post to: an expense account, or an asset that is neither a treasury nor a system account */
  protected readonly accountsRes = rxResource({
    params: () => (this.allowed() ? { full: canReadAccounts(this.auth.user()) || canPostJournal(this.auth.user()), lang: this.i18n.lang() } : undefined),
    stream: ({ params }) => (params.full ? this.api.accounts() : of(null)),
  });
  readonly accounts = computed<Pick<AccAccountDto, 'id' | 'code' | 'nameAr' | 'nameEn'>[]>(() => {
    const all = this.accountsRes.hasValue() ? this.accountsRes.value() : null;
    if (all) return treeOrder(all).filter((a) => !a.isGroup && a.active && (a.type === 'expense' || (a.type === 'asset' && !a.treasuryKind && !a.systemKey)));
    const o = this.optionsRes.hasValue() ? this.optionsRes.value() : null;
    return (o?.expenseCategories ?? []).map((c) => ({ id: c.id, code: c.code, nameAr: c.name.ar, nameEn: c.name.en }));
  });

  protected vendorId: number | null = null;
  readonly vendorSig = signal<number | null>(null);
  readonly kind = signal<Kind>('receipt');
  protected readonly openRes = rxResource({
    params: () => (this.vendorSig() ? { id: this.vendorSig()! } : undefined),
    stream: ({ params }) => this.api.vendorOpen(params.id),
  });
  readonly receipts = computed(() => (this.openRes.hasValue() ? this.openRes.value().receipts : []));
  readonly picked = signal<ReadonlySet<number>>(new Set());
  /** the goods' value: report:finance only (the API sends null otherwise — then the invoice amount is typed) */
  readonly costs = computed(() => canSeeCosts(this.auth.user()));
  readonly grni = computed(() => round2(this.receipts().filter((r) => this.picked().has(r.id)).reduce((s, r) => s + (r.grni ?? 0), 0)));
  readonly amountText = signal('');
  readonly amount = computed(() => (this.amountText().trim() ? (parseMoney(this.amountText()) ?? 0) : this.grni()));
  readonly variance = computed(() => round2(this.amount() - this.grni()));
  readonly lines = signal<LineDraft[]>([{ accountId: null, amount: '', memo: '' }]);
  private readonly linesVersion = signal(0);
  readonly linesTotal = computed(() => {
    this.linesVersion();
    return round2(this.lines().reduce((s, l) => s + (parseMoney(l.amount) ?? 0), 0));
  });
  protected date: string | null = cairoToday();
  protected dueDate: string | null = null;
  protected reference = '';
  protected note = '';
  readonly file = signal<File | null>(null);
  readonly saving = signal(false);
  readonly tried = signal(false);
  readonly done = signal<VendorDocResponse | null>(null);
  private key = newKey();

  constructor() {
    // the URL's vendor (and receipt) once the vendors are known
    effect(() => {
      const vs = this.vendors();
      const v = Number(this.vendorParam());
      if (!vs || !v || untracked(() => this.vendorId)) return;
      if (vs.some((x) => x.id === v)) untracked(() => this.pickVendor(v));
      const r = Number(this.receiptParam());
      if (r) untracked(() => this.picked.set(new Set([r])));
    });
  }

  protected name = (a: Pick<AccAccountDto, 'nameAr' | 'nameEn'>) => accName(a, this.i18n.lang());
  protected readonly vendorLabel = (id: number | null): string => this.vendors()?.find((v) => v.id === id)?.name ?? '';
  protected readonly accountLabel = (id: number | null): string => {
    const a = this.accounts().find((x) => x.id === id);
    return a ? `${a.code} — ${this.name(a)}` : '';
  };

  pickVendor(id: number | null) {
    this.vendorId = id;
    this.vendorSig.set(id);
    this.picked.set(new Set());
  }

  toggle(id: number, on: boolean) {
    const s = new Set(this.picked());
    if (on) s.add(id);
    else s.delete(id);
    this.picked.set(s);
  }

  setAmount(i: number, v: string) {
    this.lines()[i]!.amount = v;
    this.linesVersion.update((x) => x + 1);
  }

  addLine() {
    this.lines.update((ls) => [...ls, { accountId: null, amount: '', memo: '' }]);
  }

  removeLine(i: number) {
    this.lines.update((ls) => ls.filter((_, j) => j !== i));
    this.linesVersion.update((x) => x + 1);
  }

  /** the first thing wrong (its message key), or null */
  invalid(): string | null {
    if (!this.vendorId) return 'vendor';
    if (this.kind() === 'receipt') {
      if (!this.picked().size) return 'receipts';
      if (!(this.amount() > 0)) return 'amount';
    } else {
      const ls = this.lines();
      if (ls.some((l) => !l.accountId || !((parseMoney(l.amount) ?? 0) > 0))) return 'lines';
    }
    if (this.dueDate && this.date && this.dueDate < this.date) return 'due';
    return null;
  }

  pickFile(ev: Event) {
    const f = (ev.target as HTMLInputElement).files?.[0] ?? null;
    if (f && f.size > ATTACH_MAX) {
      this.toast.error({ message: this.i18n.t('accounting.doc.attachTooLarge') });
      return;
    }
    this.file.set(f);
  }

  async save() {
    this.tried.set(true);
    if (this.invalid() || this.saving()) return;
    this.saving.set(true);
    try {
      const f = this.file();
      const attachmentId = f ? (await firstValueFrom(this.api.attach(f))).id : null;
      const common = {
        vendorId: this.vendorId!, date: this.date ?? null, dueDate: this.dueDate ?? null, reference: this.reference.trim() || null,
        note: this.note.trim() || null, attachmentId,
      };
      const body = this.kind() === 'receipt'
        ? { ...common, kind: 'receipt' as const, receiptIds: [...this.picked()], amount: this.amountText().trim() ? this.amount() : null }
        : { ...common, kind: 'expense' as const, lines: this.lines().map((l) => ({ accountId: l.accountId!, amount: parseMoney(l.amount) ?? 0, memo: l.memo.trim() || null })) };
      const r = await firstValueFrom(this.api.vendorBill(body, this.key));
      this.done.set(r);
      this.toast.success(this.i18n.t('accounting.bill.done'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.saving.set(false);
    }
  }

  again() {
    this.done.set(null);
    this.key = newKey();
    this.picked.set(new Set());
    this.amountText.set('');
    this.lines.set([{ accountId: null, amount: '', memo: '' }]);
    this.date = cairoToday();
    this.dueDate = null;
    this.reference = '';
    this.note = '';
    this.file.set(null);
    this.tried.set(false);
    this.openRes.reload();
  }
}
