import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TuiButton, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { firstValueFrom, type Observable } from 'rxjs';
import { TID, type AccOption, type AccOptions, type CashDocKind, type CashDocResponse, type ShiftDto } from '@ecms/shared';
import { Toast } from '../../core/feedback/toast.service';
import { I18N_PIPES, MoneyPipe } from '../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../core/ui/dialogs';
import { newIdempotencyKey } from '../payments/billing-api';
import { CashApi } from './cash-api';
import { amountOf, needsApproval } from './cash-math';

export type CashAction = 'income' | 'expense' | 'in' | 'out';
type Side = 'main' | 'owner';

export interface CashPanelData {
  options: AccOptions;
  /** the user's open shift (cash in / out need it; the other documents go to its drawer when there is one) */
  shift: ShiftDto | null;
  can: { income: boolean; expense: boolean; shift: boolean; approve: boolean; transfer: boolean };
  /** print a recorded document's voucher on the page's printer */
  print: (kind: CashDocKind, id: number) => void;
  autoPrint: boolean;
  /** a document was recorded (the page refreshes its shift) */
  onRecorded: () => void;
}

interface Done {
  action: CashAction;
  res: CashDocResponse;
}

/**
 * «إيرادات ومصروفات أخرى» at the reception (docs/ACCOUNTING.md §6): «إيراد متنوع» (an income category of the POS, the
 * amount, from whom, a note), «مصروف» (an expense category, the amount, the payee, a note, a photo of the receipt), «إيداع
 * نقدية» / «سحب نقدية» (into / out of the drawer of the open shift; the other side the main treasury or «جاري المالك», a
 * cash out to it for the owner or an approver only). Each sending carries an Idempotency-Key, kept for a retry of the same
 * request and renewed when anything changes. An expense that takes the user's total for the day over the center's daily
 * limit (a user who may not approve) is announced before it is sent and recorded «في انتظار الاعتماد». The voucher prints at once with «طباعة تلقائية», else on «طباعة الإذن». The dialog stays open for the next one.
 */
@Component({
  selector: 'ecms-pos-cash-panel',
  imports: [TuiButton, TuiButtonLoading, TuiIcon, TuiInput, TuiLabel, TuiLoader, TuiTextfield, TranslocoDirective, ...I18N_PIPES],
  providers: [provideTranslocoScope('pos')],
  template: `
    <div class="panel" *transloco="let t; read: 'pos.cash'" [attr.data-testid]="TID.pos.cash.dialog">
      <div class="actions" role="tablist" [attr.aria-label]="t('title')">
        @for (a of actions(); track a) {
          <button tuiButton type="button" size="l" role="tab" class="action" [iconStart]="icon[a]" [appearance]="a === action() ? 'primary' : 'secondary'"
                  [attr.aria-selected]="a === action()" [disabled]="pending()" [attr.data-testid]="TID.pos.cash.action(a)" (click)="pick(a)">{{ t('actions.' + a) }}</button>
        }
      </div>

      @if (done(); as d) {
        <section class="result" role="status" [attr.data-testid]="TID.pos.cash.result">
          <tui-icon [icon]="d.res.state === 'pending' ? '@tui.hourglass' : '@tui.circle-check'" class="big" [attr.data-state]="d.res.state" />
          <p class="r-title">{{ t('done', { no: d.res.no }) }} · {{ d.res.amount | money }}</p>
          <p class="r-state" [attr.data-state]="d.res.state" [attr.data-testid]="TID.pos.cash.state">{{ t(d.res.state === 'pending' ? 'pending' : 'posted') }}</p>
          @if (d.res.state === 'pending') { <p class="muted">{{ t('pendingHint') }}</p> }
          <div class="row">
            <button tuiButton type="button" size="l" appearance="secondary" iconStart="@tui.printer" [attr.data-testid]="TID.pos.cash.print" (click)="print(d)">{{ t('print') }}</button>
            <button tuiButton type="button" size="l" appearance="primary" iconStart="@tui.plus" [attr.data-testid]="TID.pos.cash.another" (click)="another()">{{ t('another') }}</button>
          </div>
        </section>
      } @else {
        <p class="hint">{{ t('hints.' + action()) }}</p>

        @if (isDoc()) {
          @if (categories().length) {
            <fieldset class="cats" [attr.data-testid]="TID.pos.cash.category">
              <legend>{{ t('category') }}</legend>
              @for (c of categories(); track c.id) {
                <button tuiButton type="button" size="m" class="cat" [appearance]="c.id === categoryId() ? 'primary' : 'secondary'"
                        [attr.aria-pressed]="c.id === categoryId()" [attr.data-testid]="TID.pos.cash.categoryOption(c.id)" (click)="setCategory(c.id)"><bdi>{{ i18n.l(c.name) }}</bdi></button>
              }
            </fieldset>
          } @else {
            <p class="warn" role="alert"><tui-icon icon="@tui.triangle-alert" />{{ t('noCategories') }}</p>
          }
        } @else {
          <fieldset class="sides">
            <legend>{{ t(action() === 'in' ? 'from' : 'to') }}</legend>
            <button tuiButton type="button" size="m" [appearance]="side() === 'main' ? 'primary' : 'secondary'" [attr.aria-pressed]="side() === 'main'"
                    [attr.data-testid]="TID.pos.cash.side('main')" (click)="setSide('main')">{{ t('sideMain') }}</button>
            @if (ownerSide()) {
              <button tuiButton type="button" size="m" [appearance]="side() === 'owner' ? 'primary' : 'secondary'" [attr.aria-pressed]="side() === 'owner'"
                      [attr.data-testid]="TID.pos.cash.side('owner')" (click)="setSide('owner')">{{ t('sideOwner') }}</button>
            }
          </fieldset>
        }

        <div class="fields">
          <tui-textfield class="amount">
            <label tuiLabel>{{ t('amount') }}</label>
            <input tuiInput dir="ltr" inputmode="decimal" autocomplete="off" [value]="amountText()" [attr.data-testid]="TID.pos.cash.amount"
                   (input)="setText('amount', $any($event.target).value)" (keydown.enter)="$event.preventDefault()" />
          </tui-textfield>
          @if (isDoc()) {
            <tui-textfield class="grow">
              <label tuiLabel>{{ t(action() === 'expense' ? 'payee' : 'payer') }}</label>
              <input tuiInput autocomplete="off" [value]="party()" [attr.data-testid]="TID.pos.cash.party"
                     (input)="setText('party', $any($event.target).value)" (keydown.enter)="$event.preventDefault()" />
            </tui-textfield>
          }
        </div>
        <tui-textfield>
          <label tuiLabel>{{ t('note') }}</label>
          <input tuiInput autocomplete="off" [value]="note()" [attr.data-testid]="TID.pos.cash.note"
                 (input)="setText('note', $any($event.target).value)" (keydown.enter)="$event.preventDefault()" />
        </tui-textfield>

        @if (action() === 'expense') {
          <div class="photo">
            <input #file type="file" accept="image/*,application/pdf" capture="environment" hidden [attr.data-testid]="TID.pos.cash.photo"
                   (change)="upload(file)" />
            @if (uploading()) {
              <span class="muted"><tui-loader size="s" />{{ t('photoUploading') }}</span>
            } @else if (attachmentId()) {
              <span class="ok"><tui-icon icon="@tui.paperclip" /><bdi>{{ fileName() }}</bdi></span>
              <button tuiButton type="button" size="s" appearance="flat" iconStart="@tui.x" [attr.data-testid]="TID.pos.cash.photoRemove"
                      (click)="clearPhoto(file)">{{ t('photoRemove') }}</button>
            } @else {
              <button tuiButton type="button" size="m" appearance="secondary" iconStart="@tui.camera" (click)="file.click()">{{ t('photoAdd') }}</button>
            }
          </div>
        }

        <p class="where">{{ whereText() }}</p>
        @if (approval()) {
          <p class="warn" role="alert" [attr.data-testid]="TID.pos.cash.approval"><tui-icon icon="@tui.hourglass" />{{ t('approval', { spent: (spentToday() | money), limit: (ctx.data.options.expenseLimit | money) }) }}</p>
        }
        @if (blocked(); as b) { <p class="warn" role="alert"><tui-icon icon="@tui.triangle-alert" />{{ t(b) }}</p> }
        @if (error(); as e) { <p class="bad" role="alert"><tui-icon icon="@tui.circle-x" />{{ e }}</p> }
      }

      <div class="dialog-actions">
        <button tuiButton type="button" size="l" appearance="secondary" [disabled]="pending()" (click)="ctx.dismiss()">{{ t('close') }}</button>
        @if (!done()) {
          <button tuiButton type="button" size="l" appearance="primary" iconStart="@tui.check" [loading]="pending()" [disabled]="!canSend()"
                  [attr.data-testid]="TID.pos.cash.submit" (click)="send()">{{ t('submit') }}</button>
        }
      </div>
    </div>
  `,
  styles: `
    .panel { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .actions { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: var(--ecms-space-2); }
    .action { block-size: 3.5rem; }
    .hint, .where, .muted { margin: 0; color: var(--ecms-text-2); }
    .muted { display: inline-flex; align-items: center; gap: 6px; }
    fieldset { border: 0; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    legend { font: var(--ecms-font-label); color: var(--ecms-text-2); margin-block-end: var(--ecms-space-2); inline-size: 100%; }
    .cat { max-inline-size: 100%; }
    .fields { display: flex; flex-wrap: wrap; gap: var(--ecms-space-3); }
    .amount { inline-size: 12rem; flex: 0 1 12rem; }
    .grow { flex: 1 1 14rem; }
    .photo { display: flex; align-items: center; gap: var(--ecms-space-2); flex-wrap: wrap; }
    .ok { display: inline-flex; align-items: center; gap: 6px; color: var(--ecms-ok); }
    .warn { margin: 0; display: flex; align-items: center; gap: 6px; color: var(--ecms-warn); }
    .bad { margin: 0; display: flex; align-items: center; gap: 6px; color: var(--ecms-bad); }
    .result { display: flex; flex-direction: column; align-items: center; gap: var(--ecms-space-2); text-align: center; padding-block: var(--ecms-space-3); }
    .big { font-size: 3rem; color: var(--ecms-ok); }
    .big[data-state='pending'] { color: var(--ecms-warn); }
    .r-title { margin: 0; font: var(--ecms-font-subheading); }
    .r-state { margin: 0; font-weight: 700; color: var(--ecms-ok); }
    .r-state[data-state='pending'] { color: var(--ecms-warn); }
    .row { display: flex; gap: var(--ecms-space-2); flex-wrap: wrap; justify-content: center; }
    .dialog-actions { display: flex; gap: var(--ecms-space-2); justify-content: flex-end; flex-wrap: wrap; margin-block-start: var(--ecms-space-2); }
    @media (max-width: 599.98px) { .amount { inline-size: 100%; flex-basis: 100%; } }
    /* an action that does not fit its column («إيراد متنوع», «سحب نقدية») wraps to two lines instead of being cut */
    @media (max-width: 860px) { .action { white-space: normal; block-size: auto; min-block-size: 3.5rem; line-height: 1.2; text-align: center; } }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CashPanelDialog {
  protected readonly ctx = dialogContext<CashPanelData, void>();
  protected readonly i18n = inject(I18nService);
  private readonly toast = inject(Toast);
  private readonly api = inject(CashApi);
  private readonly money = new MoneyPipe();
  protected readonly TID = TID;
  protected readonly icon: Record<CashAction, string> = {
    income: '@tui.hand-coins', expense: '@tui.receipt', in: '@tui.arrow-down-to-line', out: '@tui.arrow-up-from-line',
  };

  readonly actions = computed<CashAction[]>(() => {
    const c = this.ctx.data.can;
    return [...(c.income ? ['income' as const] : []), ...(c.expense ? ['expense' as const] : []), ...(c.shift ? ['in' as const, 'out' as const] : [])];
  });
  readonly action = signal<CashAction>(this.actions()[0] ?? 'expense');
  readonly categoryId = signal<number | null>(null);
  readonly amountText = signal('');
  readonly party = signal('');
  readonly note = signal('');
  readonly side = signal<Side>('main');
  readonly attachmentId = signal<number | null>(null);
  readonly fileName = signal('');
  readonly uploading = signal(false);
  readonly pending = signal(false);
  readonly error = signal<string | null>(null);
  readonly done = signal<Done | null>(null);
  /** the key of the request on screen: kept for a retry, renewed when anything changes */
  private key = newIdempotencyKey();

  readonly isDoc = computed(() => this.action() === 'income' || this.action() === 'expense');
  readonly categories = computed<AccOption[]>(() => {
    const o = this.ctx.data.options;
    const list = this.action() === 'income' ? o.incomeCategories : this.action() === 'expense' ? o.expenseCategories : [];
    return list.filter((c) => c.pos);
  });
  readonly amount = computed(() => {
    const a = amountOf(this.amountText());
    return a !== null && a > 0 ? a : null;
  });
  /**
   * The expenses this panel recorded since it opened, posted or waiting: the limit is a running total per cashier per
   * Cairo day of every expense whose cash is out (posted, pending, rejected with the cash kept), so they count with the
   * day's earlier ones (options.spentToday).
   */
  private readonly spentHere = signal(0);
  readonly spentToday = computed(() => this.ctx.data.options.spentToday + this.spentHere());
  readonly approval = computed(() => {
    const a = this.amount();
    const o = this.ctx.data.options;
    return this.action() === 'expense' && needsApproval(a === null ? null : a + this.spentToday(), o.expenseLimit, o.canApprove || this.ctx.data.can.approve);
  });
  /** «جاري المالك» as the other side: cash in from it for anyone, cash out to it for the owner or an approver only */
  readonly ownerSide = computed(() => !!this.ctx.data.options.ownerAccountId && (this.action() !== 'out' || this.ctx.data.options.canApprove));
  /** a cashier (neither expense:approve nor cash:transfer) records on their own open shift's drawer only */
  private readonly restricted = computed(() => !this.ctx.data.can.approve && !this.ctx.data.can.transfer);
  /** why this action cannot be sent at all (a cash in / out — and a cashier's document — needs an open shift) */
  readonly blocked = computed<string | null>(() => {
    if (!this.isDoc() && !this.ctx.data.shift) return 'needShift';
    if (this.isDoc() && !this.ctx.data.shift && (this.ctx.data.options.requireShift || this.restricted())) return 'needShiftDoc';
    return null;
  });
  readonly whereText = computed(() => {
    const s = this.ctx.data.shift;
    if (!this.isDoc()) return s ? this.i18n.t('pos.cash.whereDrawer', { no: s.shiftNo, drawer: s.drawerName }) : '';
    return s ? this.i18n.t('pos.cash.whereDrawer', { no: s.shiftNo, drawer: s.drawerName }) : this.i18n.t('pos.cash.whereMain');
  });
  readonly canSend = computed(() => !this.pending() && !this.uploading() && this.amount() !== null && !this.blocked()
    && (!this.isDoc() || this.categoryId() !== null));

  pick(a: CashAction): void {
    if (a === this.action()) return;
    this.action.set(a);
    this.categoryId.set(null);
    if (!this.ownerSide()) this.side.set('main');
    this.error.set(null);
    this.key = newIdempotencyKey();
  }

  /** a change of the request: a new key (the server would refuse the old key with other details) */
  private changed(): void {
    this.error.set(null);
    this.key = newIdempotencyKey();
  }

  setCategory(id: number): void {
    this.categoryId.set(id);
    this.changed();
  }

  setSide(side: Side): void {
    this.side.set(side);
    this.changed();
  }

  setText(field: 'amount' | 'party' | 'note', value: string): void {
    (field === 'amount' ? this.amountText : field === 'party' ? this.party : this.note).set(value);
    this.changed();
  }

  async upload(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    if (!file) return;
    this.uploading.set(true);
    this.error.set(null);
    try {
      const r = await firstValueFrom(this.api.attach(file));
      this.attachmentId.set(r.id);
      this.fileName.set(file.name);
      this.key = newIdempotencyKey();
    } catch (e) {
      this.error.set(this.toast.message(e));
      input.value = '';
    } finally {
      this.uploading.set(false);
    }
  }

  clearPhoto(input: HTMLInputElement): void {
    input.value = '';
    this.attachmentId.set(null);
    this.fileName.set('');
    this.changed();
  }

  async send(): Promise<void> {
    const amount = this.amount();
    if (!this.canSend() || amount === null) return;
    const action = this.action();
    const o = this.ctx.data.options;
    const note = this.note().trim() || null;
    const party = this.party().trim() || null;
    const other = this.side() === 'owner' ? o.ownerAccountId : o.mainTreasuryId;
    let req: Observable<CashDocResponse>;
    switch (action) {
      case 'income': req = this.api.income({ categoryId: this.categoryId()!, amount, payer: party, note }, this.key); break;
      case 'expense': req = this.api.expense({ categoryId: this.categoryId()!, amount, payee: party, note, attachmentId: this.attachmentId() }, this.key); break;
      case 'in': req = this.api.transfer({ kind: 'in', amount, fromId: other, note }, this.key); break;
      case 'out': req = this.api.transfer({ kind: 'out', amount, toId: other, note }, this.key); break;
    }
    this.pending.set(true);
    this.ctx.busy(true);
    this.error.set(null);
    try {
      const res = await firstValueFrom(req);
      if (action === 'expense') this.spentHere.update((v) => v + res.amount);
      this.done.set({ action, res });
      this.ctx.data.onRecorded();
      if (this.ctx.data.autoPrint) this.print({ action, res });
      this.toast.success(this.i18n.t('pos.cash.done', { no: res.no }) + ' · ' + this.money.transform(res.amount));
    } catch (e) {
      this.error.set(this.toast.message(e));
    } finally {
      this.pending.set(false);
      this.ctx.busy(false);
    }
  }

  print(d: Done): void {
    this.ctx.data.print(d.action === 'expense' ? 'expense' : d.action === 'income' ? 'income' : 'transfer', d.res.id);
  }

  /** a new document of the same kind: the form empties, a new key */
  another(): void {
    this.done.set(null);
    this.amountText.set('');
    this.party.set('');
    this.note.set('');
    this.categoryId.set(null);
    this.attachmentId.set(null);
    this.fileName.set('');
    this.error.set(null);
    this.key = newIdempotencyKey();
  }
}
