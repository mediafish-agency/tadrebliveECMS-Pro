import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiInputDate, TuiSelect, TuiSkeleton } from '@taiga-ui/kit';
import { ACC_LIMITS, TID, cairoToday, canTransferCash, parseMoney, type CashDocResponse } from '@ecms/shared';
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

/**
 * /accounting/transfers/new «تحويل بين الخزائن» (cash:transfer): money from one treasury to another (the main treasury to the
 * bank, a drawer to the main treasury…) on a date in an open period; a drawer with an open shift counts it in that shift.
 * CT-…, one Idempotency-Key per transfer, printable «إذن تحويل».
 */
@Component({
  selector: 'ecms-acc-transfer-new',
  imports: [
    FormsModule, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiCalendar, TuiChevron, TuiDataList, TuiDropdown, TuiError, TuiIcon,
    TuiInput, TuiInputDate, TuiLabel, TuiNotification, TuiSelect, TuiSkeleton, TuiTextfield, PageHeader, EmptyState, AccNotLive, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page narrow enter" *transloco="let t" [attr.data-testid]="TID.acc.transfer">
      <ecms-page-header [title]="t('accounting.transfer.new')" [subtitle]="t('accounting.transfer.hint')" [pinnable]="false">
        <a tuiButton appearance="secondary" size="s" iconStart="@tui.list" routerLink="/m/cash-transfer">{{ t('accounting.treasuries.transfers') }}</a>
      </ecms-page-header>
      @if (!allowed()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else if (done(); as d) {
        <div class="card done" role="status" [attr.data-testid]="TID.acc.docDone">
          <tui-icon icon="@tui.circle-check" class="done-ico" />
          <div class="done-text"><strong>{{ t('accounting.transfer.done') }}</strong><span><bdi dir="ltr" class="num">{{ d.no }}</bdi> · {{ d.amount | money }}</span></div>
          <div class="done-actions">
            <a tuiButton appearance="secondary" size="s" iconStart="@tui.printer" [href]="'/print/acc-voucher/transfer/' + d.id" target="_blank" rel="noopener">{{ t('accounting.doc.print') }}</a>
            <a tuiButton appearance="flat" size="s" iconStart="@tui.vault" routerLink="/accounting/treasuries">{{ t('accounting.treasuries.title') }}</a>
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
          <tui-textfield tuiChevron [stringify]="label">
            <label tuiLabel>{{ t('accounting.transfer.from') }}</label>
            <input tuiSelect name="from" [(ngModel)]="fromId" [attr.data-testid]="TID.acc.transferFrom" />
            <tui-data-list *tuiDropdown>@for (tr of o.treasuries; track tr.id) { <button tuiOption type="button" [value]="tr.id">{{ tr.name | l }}</button> }</tui-data-list>
          </tui-textfield>
          <tui-textfield tuiChevron [stringify]="label">
            <label tuiLabel>{{ t('accounting.transfer.to') }}</label>
            <input tuiSelect name="to" [(ngModel)]="toId" [attr.data-testid]="TID.acc.transferTo" />
            <tui-data-list *tuiDropdown>@for (tr of o.treasuries; track tr.id) { <button tuiOption type="button" [value]="tr.id">{{ tr.name | l }}</button> }</tui-data-list>
          </tui-textfield>
          <tui-textfield>
            <label tuiLabel>{{ t('accounting.common.amount') }}</label>
            <input tuiInput name="amount" inputmode="decimal" dir="ltr" autocomplete="off" [ngModel]="amountText()" (ngModelChange)="amountText.set($event)"
                   [attr.data-testid]="TID.acc.transferAmount" />
          </tui-textfield>
          <tui-textfield>
            <label tuiLabel>{{ t('accounting.common.date') }}</label>
            <input tuiInputDate name="date" [(ngModel)]="date" [max]="maxDay" [attr.data-testid]="TID.acc.transferDate" />
            <tui-calendar *tuiDropdown />
          </tui-textfield>
          <tui-textfield class="wide">
            <label tuiLabel>{{ t('accounting.common.note') }}</label>
            <input tuiInput name="note" dir="auto" autocomplete="off" [maxlength]="noteMax" [(ngModel)]="note" [attr.data-testid]="TID.acc.transferNote" />
          </tui-textfield>
          <tui-error class="wide" [error]="tried() && !valid() ? t('accounting.transfer.invalid') : null" />
          <div class="actions wide">
            <button tuiButton type="submit" appearance="accent" size="m" iconStart="@tui.arrow-right-left" [loading]="saving()" [attr.data-testid]="TID.acc.transferSave">
              {{ t('accounting.transfer.save') }}</button>
          </div>
        </form>
        }
      } @else {
        <div class="card"><div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div></div>
      }
    </section>
  `,
  styles: [ACC_STYLES, `
    .done { flex-direction: row; flex-wrap: wrap; align-items: center; }
    .done-ico { font-size: 28px; color: var(--ecms-ok); }
    .done-text { flex: 1 1 16rem; display: flex; flex-direction: column; gap: 4px; }
    .done-actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TransferNewPage {
  private api = inject(AccountingApi);
  private auth = inject(AuthService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly maxDay = isoToDay(cairoToday());
  protected readonly noteMax = ACC_LIMITS.noteMax;

  readonly allowed = computed(() => canTransferCash(this.auth.user()));
  protected readonly optsRes = rxResource({ params: () => (this.allowed() ? { lang: this.i18n.lang() } : undefined), stream: () => this.api.options() });
  readonly opts = computed(() => (this.optsRes.hasValue() ? this.optsRes.value() : null));

  protected fromId: number | null = null;
  protected toId: number | null = null;
  readonly amountText = signal('');
  protected date: string | null = cairoToday();
  protected note = '';
  readonly saving = signal(false);
  readonly tried = signal(false);
  readonly done = signal<CashDocResponse | null>(null);
  private key = newKey();
  readonly amount = computed(() => parseMoney(this.amountText()) ?? 0);

  protected readonly label = (id: number | null): string => {
    const tr = this.opts()?.treasuries.find((x) => x.id === id);
    return tr ? this.i18n.l(tr.name) : '';
  };
  protected valid(): boolean {
    return !!this.fromId && !!this.toId && this.fromId !== this.toId && this.amount() > 0 && this.amount() <= ACC_LIMITS.amountMax;
  }

  async save() {
    this.tried.set(true);
    if (!this.valid() || this.saving()) return;
    this.saving.set(true);
    try {
      const r = await firstValueFrom(this.api.transfer({
        kind: 'transfer', fromId: this.fromId, toId: this.toId, amount: this.amount(), date: this.date ?? null, note: this.note.trim() || null,
      }, this.key));
      this.done.set(r);
      this.toast.success(this.i18n.t('accounting.transfer.done'));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.saving.set(false);
    }
  }

  again() {
    this.done.set(null);
    this.key = newKey();
    this.fromId = null;
    this.toId = null;
    this.amountText.set('');
    this.date = cairoToday();
    this.note = '';
    this.tried.set(false);
  }
}
