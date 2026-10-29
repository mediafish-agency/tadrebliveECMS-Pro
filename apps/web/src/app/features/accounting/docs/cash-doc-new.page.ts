import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiInputDate, TuiSelect, TuiSkeleton } from '@taiga-ui/kit';
import {
  ACC_LIMITS, TID, cairoToday, canApproveExpense, canCreateExpense, canCreateIncome, canTransferCash, canUseShift, parseMoney,
  type AccOption, type CashDocResponse,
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

type Kind = 'expense' | 'income';
const ATTACH_TYPES = 'image/png,image/jpeg,image/webp,application/pdf';
const ATTACH_MAX = 3 * 1024 * 1024;

/**
 * /accounting/expenses/new «مصروف جديد» (expense:create) and /accounting/income/new «إيراد متنوع جديد» (income:create): the
 * category (the accounts marked as categories), the amount, the date (today or earlier, in an open period), the treasury
 * (default: the user's open shift's drawer, else the main treasury), the payee / payer, a note and — an expense — its
 * photo or receipt. A cashier (neither cash:transfer nor expense:approve) records on their own open shift's drawer, today:
 * no date or treasury picker. Nothing while accounting has not started («لم تبدأ الحسابات بعد»). An expense that takes the
 * user's total for the day over the center's daily limit (a user who may not approve) waits for «اعتماد» (said before saving). One Idempotency-Key per document: a retry never records it twice.
 */
@Component({
  selector: 'ecms-acc-cash-doc-new',
  imports: [
    FormsModule, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiCalendar, TuiChevron, TuiDataList, TuiDropdown, TuiError, TuiIcon,
    TuiInput, TuiInputDate, TuiLabel, TuiNotification, TuiSelect, TuiSkeleton, TuiTextfield, PageHeader, EmptyState, AccNotLive, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page narrow enter" *transloco="let t" [attr.data-testid]="TID.acc.docNew(kind())">
      <ecms-page-header [title]="t('accounting.doc.new.' + kind())" [subtitle]="t('accounting.doc.newHint.' + kind())" [pinnable]="false">
        <a tuiButton appearance="secondary" size="s" iconStart="@tui.list" [routerLink]="listLink()">{{ t('accounting.doc.list.' + kind()) }}</a>
      </ecms-page-header>

      @if (!allowed()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else if (done(); as d) {
        <div class="card done" role="status" [attr.data-testid]="TID.acc.docDone">
          <tui-icon [icon]="d.state === 'pending' ? '@tui.hourglass' : '@tui.circle-check'" class="done-ico" [class.wait]="d.state === 'pending'" />
          <div class="done-text">
            <strong>{{ d.state === 'pending' ? t('accounting.doc.pendingDone') : t('accounting.doc.done.' + kind()) }}</strong>
            <span><bdi dir="ltr" class="num">{{ d.no }}</bdi> · {{ d.amount | money }}</span>
            @if (d.state === 'pending') { <span class="muted" [attr.data-testid]="TID.acc.docPending">{{ t('accounting.doc.pendingHint') }}</span> }
          </div>
          <div class="done-actions">
            <a tuiButton appearance="flat" size="s" iconStart="@tui.file-text" [routerLink]="[listLink(), d.id]">{{ t('accounting.doc.open') }}</a>
            <a tuiButton appearance="secondary" size="s" iconStart="@tui.printer" [href]="'/print/acc-voucher/' + kind() + '/' + d.id" target="_blank" rel="noopener">
              {{ t('accounting.doc.print') }}</a>
            <button tuiButton type="button" appearance="primary" size="s" iconStart="@tui.plus" (click)="again()">{{ t('accounting.doc.again') }}</button>
          </div>
        </div>
      } @else if (optsRes.isLoading() && !opts()) {
        <div class="card"><span class="sk" [tuiSkeleton]="true">—</span></div>
      } @else if (opts(); as o) {
        @if (!o.live) {
          <ecms-acc-not-live />
        } @else {
        <form class="card grid-form" (submit)="$event.preventDefault(); save()" novalidate>
          @if (restricted()) {
            @if (ownShift(); as sh) {
              <p class="muted wide" [attr.data-testid]="TID.acc.docOwnShift">{{ t('accounting.doc.ownShift', { no: sh.shiftNo, drawer: sh.drawerName }) }}</p>
            } @else if (shiftLoaded()) {
              <div tuiNotification appearance="warning" size="s" icon="@tui.lock" class="wide" [attr.data-testid]="TID.acc.docNoShift">{{ t('accounting.doc.noShift') }}</div>
            }
          }
          <tui-textfield tuiChevron [stringify]="categoryLabel" class="wide">
            <label tuiLabel>{{ t('accounting.common.category') }}</label>
            <input tuiSelect name="category" [(ngModel)]="categoryId" [attr.data-testid]="TID.acc.docCategory" />
            <tui-data-list *tuiDropdown>
              @for (c of categories(); track c.id) { <button tuiOption type="button" [value]="c.id">{{ c.name | l }}</button> }
            </tui-data-list>
          </tui-textfield>
          <tui-textfield>
            <label tuiLabel>{{ t('accounting.common.amount') }}</label>
            <input tuiInput name="amount" inputmode="decimal" dir="ltr" autocomplete="off" [ngModel]="amountText()" (ngModelChange)="amountText.set($event)"
                   [attr.data-testid]="TID.acc.docAmount" />
          </tui-textfield>
          @if (!restricted()) {
            <tui-textfield>
              <label tuiLabel>{{ t('accounting.common.date') }}</label>
              <input tuiInputDate name="date" [(ngModel)]="date" [max]="maxDay" [attr.data-testid]="TID.acc.docDate" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
            <tui-textfield tuiChevron [stringify]="treasuryLabel">
              <label tuiLabel>{{ kind() === 'expense' ? t('accounting.doc.paidFrom') : t('accounting.doc.receivedInto') }}</label>
              <input tuiSelect name="treasury" [(ngModel)]="treasuryId" [attr.data-testid]="TID.acc.docTreasury" />
              <tui-data-list *tuiDropdown>
                <button tuiOption type="button" [value]="0">{{ t('accounting.doc.defaultTreasury') }}</button>
                @for (tr of o.treasuries; track tr.id) { <button tuiOption type="button" [value]="tr.id">{{ tr.name | l }}</button> }
              </tui-data-list>
            </tui-textfield>
          }
          <tui-textfield>
            <label tuiLabel>{{ kind() === 'expense' ? t('accounting.doc.payee') : t('accounting.doc.payer') }}</label>
            <input tuiInput name="party" dir="auto" autocomplete="off" [maxlength]="partyMax" [(ngModel)]="party" [attr.data-testid]="TID.acc.docParty" />
          </tui-textfield>
          <tui-textfield class="wide">
            <label tuiLabel>{{ t('accounting.common.note') }}</label>
            <input tuiInput name="note" dir="auto" autocomplete="off" [maxlength]="noteMax" [(ngModel)]="note" [attr.data-testid]="TID.acc.docNote" />
          </tui-textfield>
          @if (kind() === 'expense') {
            <div class="wide attach">
              <label class="file">
                <tui-icon icon="@tui.paperclip" />
                <span>{{ file() ? file()!.name : t('accounting.doc.attach') }}</span>
                <input type="file" [accept]="attachTypes" (change)="pickFile($event)" [attr.data-testid]="TID.acc.docAttach" />
              </label>
              @if (file()) { <button tuiButton type="button" appearance="flat" size="xs" iconStart="@tui.x" (click)="file.set(null)">{{ t('accounting.common.remove') }}</button> }
              <small class="muted">{{ t('accounting.doc.attachHint') }}</small>
            </div>
            @if (willWait()) {
              <div tuiNotification appearance="warning" size="s" icon="@tui.hourglass" class="wide">
                {{ t('accounting.doc.overLimit', { spent: (spentToday() | money), limit: (o.expenseLimit | money) }) }}</div>
            }
          }
          <tui-error class="wide" [error]="tried() && !valid() ? t('accounting.doc.invalid') : null" />
          <div class="actions wide">
            <button tuiButton type="submit" appearance="accent" size="m" [iconStart]="kind() === 'expense' ? '@tui.receipt' : '@tui.hand-coins'" [loading]="saving()"
                    [disabled]="restricted() && !ownShift()" [attr.data-testid]="TID.acc.docSave">{{ t('accounting.doc.save.' + kind()) }}</button>
          </div>
        </form>
        }
      } @else {
        <div class="card"><div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div></div>
      }
    </section>
  `,
  styles: [ACC_STYLES, `
    .attach { display: flex; flex-wrap: wrap; align-items: center; gap: var(--ecms-space-2); }
    .file { position: relative; display: inline-flex; align-items: center; gap: 6px; padding: 8px 12px; border: 1px dashed var(--ecms-border-strong);
      border-radius: var(--ecms-radius-m); cursor: pointer; max-inline-size: 100%; overflow: hidden; }
    .file input { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
    .done { flex-direction: row; flex-wrap: wrap; align-items: center; }
    .done-ico { font-size: 28px; color: var(--ecms-ok); }
    .done-ico.wait { color: var(--ecms-warn); }
    .done-text { flex: 1 1 16rem; display: flex; flex-direction: column; gap: 4px; }
    .done-actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CashDocNewPage {
  private api = inject(AccountingApi);
  private auth = inject(AuthService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly maxDay = isoToDay(cairoToday());
  protected readonly noteMax = ACC_LIMITS.noteMax;
  protected readonly partyMax = ACC_LIMITS.payeeMax;
  protected readonly attachTypes = ATTACH_TYPES;

  /** route data: expense | income */
  readonly kindInput = input<string>('expense', { alias: 'kind' });
  readonly kind = computed<Kind>(() => (this.kindInput() === 'income' ? 'income' : 'expense'));
  readonly allowed = computed(() => (this.kind() === 'expense' ? canCreateExpense(this.auth.user()) : canCreateIncome(this.auth.user())));
  readonly listLink = computed(() => (this.kind() === 'expense' ? '/m/expense' : '/m/income'));

  protected readonly optsRes = rxResource({
    params: () => (this.allowed() ? { lang: this.i18n.lang() } : undefined),
    stream: () => this.api.options(),
  });
  readonly opts = computed(() => (this.optsRes.hasValue() ? this.optsRes.value() : null));
  readonly categories = computed<AccOption[]>(() => (this.kind() === 'expense' ? this.opts()?.expenseCategories : this.opts()?.incomeCategories) ?? []);

  protected categoryId: number | null = null;
  readonly amountText = signal('');
  protected date: string | null = cairoToday();
  protected treasuryId = 0;
  protected party = '';
  protected note = '';
  readonly file = signal<File | null>(null);
  readonly saving = signal(false);
  readonly tried = signal(false);
  readonly done = signal<CashDocResponse | null>(null);
  private key = newKey();

  /**
   * A cashier (neither cash:transfer nor expense:approve): only their own open shift's drawer and today — the server refuses
   * the rest (403 acc_own_drawer_only / 422 acc_today_only): no treasury or date picker, the shift said instead.
   */
  readonly restricted = computed(() => {
    const u = this.auth.user();
    return !canTransferCash(u) && !canApproveExpense(u);
  });
  protected readonly shiftRes = rxResource({
    params: () => (this.allowed() && this.restricted() && canUseShift(this.auth.user()) ? { lang: this.i18n.lang() } : undefined),
    stream: () => this.api.currentShift(),
  });
  readonly ownShift = computed(() => {
    const s = this.shiftRes.hasValue() ? this.shiftRes.value().shift : null;
    return s && s.state === 'open' ? s : null;
  });
  /** whether the shift is known (none without cash:shift) */
  readonly shiftLoaded = computed(() => !canUseShift(this.auth.user()) || this.shiftRes.hasValue() || !!this.shiftRes.error());

  readonly amount = computed(() => parseMoney(this.amountText()) ?? 0);
  /**
   * The expenses saved on this page since it loaded, posted or waiting: the limit is a running total per user per Cairo day
   * of every expense not void, so they count with the day's earlier ones (options.spentToday).
   */
  private readonly spentHere = signal(0);
  readonly spentToday = computed(() => (this.opts()?.spentToday ?? 0) + this.spentHere());
  readonly willWait = computed(() => {
    const o = this.opts();
    return this.kind() === 'expense' && !!o && !o.canApprove && !canApproveExpense(this.auth.user()) && this.amount() + this.spentToday() > o.expenseLimit;
  });
  protected valid(): boolean {
    return !!this.categoryId && this.amount() > 0 && this.amount() <= ACC_LIMITS.amountMax;
  }

  protected readonly categoryLabel = (id: number | null): string => {
    const c = this.categories().find((x) => x.id === id);
    return c ? this.i18n.l(c.name) : '';
  };
  protected readonly treasuryLabel = (id: number): string => {
    if (!id) return this.i18n.t('accounting.doc.defaultTreasury');
    const tr = this.opts()?.treasuries.find((x) => x.id === id);
    return tr ? this.i18n.l(tr.name) : '';
  };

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
    if (!this.valid() || this.saving()) return;
    this.saving.set(true);
    try {
      const free = !this.restricted();
      const base = {
        categoryId: this.categoryId!, amount: this.amount(), date: free ? (this.date ?? null) : null, treasuryId: free ? (this.treasuryId || null) : null,
        note: this.note.trim() || null,
      };
      let r: CashDocResponse;
      if (this.kind() === 'expense') {
        const f = this.file();
        const attachmentId = f ? (await firstValueFrom(this.api.attach(f))).id : null;
        r = await firstValueFrom(this.api.expense({ ...base, payee: this.party.trim() || null, attachmentId }, this.key));
        this.spentHere.update((v) => v + r.amount);
      } else {
        r = await firstValueFrom(this.api.income({ ...base, payer: this.party.trim() || null }, this.key));
      }
      this.done.set(r);
      this.toast.success(this.i18n.t(r.state === 'pending' ? 'accounting.doc.pendingDone' : `accounting.doc.done.${this.kind()}`));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.saving.set(false);
    }
  }

  again() {
    this.done.set(null);
    this.key = newKey();
    this.categoryId = null;
    this.amountText.set('');
    this.date = cairoToday();
    this.treasuryId = 0;
    this.party = '';
    this.note = '';
    this.file.set(null);
    this.tried.set(false);
  }
}
