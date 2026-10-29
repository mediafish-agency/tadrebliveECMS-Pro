import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDataList, TuiDropdown, TuiError, TuiInput, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiInputDate, TuiSelect, TuiSkeleton } from '@taiga-ui/kit';
import { ACC_LIMITS, TID, cairoToday, canPostJournal, parseMoney, round2, type AccAccountDto } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { isoToDay } from '../../../core/ui/taiga.providers';
import { EmptyState } from '../../../shared/ui/empty-state';
import { ACC_STYLES, accName, treeOrder } from '../acc-ui';
import { AccountingApi, newKey } from '../accounting-api';
import { journalTotals, type DraftLine } from './journal-lines';

/**
 * /accounting/journal/new «قيد يدوي جديد» (acc:journal): the date (in an open period, today or earlier), the description,
 * and two lines or more — each a posting account (never a heading or an archived one) with a debit OR a credit. The
 * running totals and «القيد متوازن» / the difference show as the lines change; saving is offered only once the entry
 * balances (the API checks it again). One Idempotency-Key per entry. Opens the posted entry (MJ-…).
 */
@Component({
  selector: 'ecms-acc-manual-journal',
  imports: [
    FormsModule, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiCalendar, TuiChevron, TuiDataList, TuiDropdown, TuiError, TuiInput,
    TuiInputDate, TuiLabel, TuiNotification, TuiSelect, TuiSkeleton, TuiTextfield, PageHeader, EmptyState, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.acc.manual">
      <ecms-page-header [title]="t('accounting.journal.new')" [subtitle]="t('accounting.journal.newHint')" [pinnable]="false">
        <a tuiButton appearance="secondary" size="s" iconStart="@tui.book-open-text" routerLink="/accounting/journal">{{ t('accounting.journal.title') }}</a>
      </ecms-page-header>
      @if (!allowed()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else if (res.isLoading() && !accounts().length) {
        <div class="card"><span class="sk" [tuiSkeleton]="true">—</span></div>
      } @else if (res.error() && !accounts().length) {
        <div class="card"><div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div></div>
      } @else {
        <form class="card" (submit)="$event.preventDefault(); save()" novalidate>
          <div class="grid-form">
            <tui-textfield>
              <label tuiLabel>{{ t('accounting.common.date') }}</label>
              <input tuiInputDate name="date" [(ngModel)]="date" [max]="maxDay" [attr.data-testid]="TID.acc.manualDate" />
              <tui-calendar *tuiDropdown />
            </tui-textfield>
            <tui-textfield class="memo">
              <label tuiLabel>{{ t('accounting.common.memo') }}</label>
              <input tuiInput name="memo" dir="auto" autocomplete="off" [maxlength]="noteMax" [(ngModel)]="memo" [attr.data-testid]="TID.acc.manualMemo" />
            </tui-textfield>
          </div>

          <div class="table-wrap">
            <table class="rep lines">
              <thead><tr><th>{{ t('accounting.common.account') }}</th><th class="n">{{ t('accounting.common.debit') }}</th><th class="n">{{ t('accounting.common.credit') }}</th>
                <th>{{ t('accounting.common.memo') }}</th><th></th></tr></thead>
              <tbody>
                @for (l of lines(); track l.key; let i = $index) {
                  <tr [attr.data-testid]="TID.acc.manualLine(i)">
                    <td class="acc">
                      <tui-textfield tuiChevron [stringify]="accountLabel" tuiTextfieldSize="s">
                        <input tuiSelect [name]="'acc' + l.key" [ngModel]="l.accountId" (ngModelChange)="edit(i, { accountId: $event })"
                               [attr.aria-label]="t('accounting.common.account')" [attr.data-testid]="TID.acc.manualAccount(i)" />
                        <tui-data-list *tuiDropdown>
                          @for (a of postable(); track a.id) { <button tuiOption type="button" [value]="a.id">{{ a.code }} — {{ name(a) }}</button> }
                        </tui-data-list>
                      </tui-textfield>
                    </td>
                    <td><input class="cell" inputmode="decimal" dir="ltr" [name]="'dr' + l.key" [ngModel]="l.debit" (ngModelChange)="edit(i, { debit: $event, credit: $event ? '' : l.credit })"
                               [attr.aria-label]="t('accounting.common.debit')" [attr.data-testid]="TID.acc.manualDebit(i)" /></td>
                    <td><input class="cell" inputmode="decimal" dir="ltr" [name]="'cr' + l.key" [ngModel]="l.credit" (ngModelChange)="edit(i, { credit: $event, debit: $event ? '' : l.debit })"
                               [attr.aria-label]="t('accounting.common.credit')" [attr.data-testid]="TID.acc.manualCredit(i)" /></td>
                    <td><input class="cell wide-cell" dir="auto" [name]="'m' + l.key" [maxlength]="noteMax" [ngModel]="l.memo" (ngModelChange)="edit(i, { memo: $event })"
                               [attr.aria-label]="t('accounting.common.memo')" /></td>
                    <td>@if (lines().length > 2) {
                      <button tuiIconButton type="button" appearance="flat" size="xs" iconStart="@tui.x" (click)="remove(i)" [attr.data-testid]="TID.acc.manualRemove(i)">
                        {{ t('accounting.common.remove') }}</button>
                    }</td>
                  </tr>
                }
              </tbody>
              <tfoot><tr [attr.data-testid]="TID.acc.manualTotals">
                <th>{{ t('accounting.common.total') }}</th><th class="n">{{ totals().debit | money }}</th><th class="n">{{ totals().credit | money }}</th>
                <th colspan="2" [class.ok]="totals().balanced" [class.bad]="!totals().balanced">
                  {{ totals().balanced ? t('accounting.journal.balanced') : t('accounting.journal.difference', { amount: (totals().diff | money) }) }}</th>
              </tr></tfoot>
            </table>
          </div>
          <div class="row">
            <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.plus" (click)="add()" [disabled]="lines().length >= maxLines"
                    [attr.data-testid]="TID.acc.manualAddLine">{{ t('accounting.journal.addLine') }}</button>
          </div>
          <tui-error [error]="tried() && !valid() ? t('accounting.journal.invalid') : null" />
          <div class="actions">
            <button tuiButton type="submit" appearance="accent" size="m" iconStart="@tui.check" [loading]="saving()" [attr.data-testid]="TID.acc.manualSave">
              {{ t('accounting.journal.save') }}</button>
          </div>
        </form>
      }
    </section>
  `,
  styles: [ACC_STYLES, `
    .memo { grid-column: span 2; }
    .lines td { vertical-align: middle; }
    .lines td.acc { min-inline-size: 16rem; }
    .cell { inline-size: 8rem; block-size: 36px; padding-inline: 8px; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-s);
      background: var(--ecms-surface); color: var(--ecms-text); font: inherit; }
    .wide-cell { inline-size: 12rem; }
    .row { display: flex; gap: var(--ecms-space-2); }
    @media (max-width: 599.98px) { .memo { grid-column: auto; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ManualJournalPage {
  private api = inject(AccountingApi);
  private auth = inject(AuthService);
  private router = inject(Router);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly maxDay = isoToDay(cairoToday());
  protected readonly noteMax = ACC_LIMITS.noteMax;
  protected readonly maxLines = ACC_LIMITS.journalLinesMax;

  readonly allowed = computed(() => canPostJournal(this.auth.user()));
  protected readonly res = rxResource({ params: () => (this.allowed() ? { lang: this.i18n.lang() } : undefined), stream: () => this.api.accounts() });
  readonly accounts = computed<AccAccountDto[]>(() => (this.res.hasValue() ? treeOrder(this.res.value()) : []));
  readonly postable = computed(() => this.accounts().filter((a) => !a.isGroup && a.active));

  private seq = 0;
  private blank = (): DraftLine => ({ key: ++this.seq, accountId: null, debit: '', credit: '', memo: '' });
  readonly lines = signal<DraftLine[]>([this.blank(), this.blank()]);
  protected date: string | null = cairoToday();
  protected memo = '';
  readonly saving = signal(false);
  readonly tried = signal(false);
  private key = newKey();

  readonly totals = computed(() => journalTotals(this.lines()));
  protected valid(): boolean {
    const ls = this.lines();
    return this.memo.trim().length >= 3 && !!this.date && this.totals().balanced && this.totals().debit > 0
      && ls.every((l) => !!l.accountId && (parseMoney(l.debit) ?? 0) > 0 !== (parseMoney(l.credit) ?? 0) > 0);
  }

  protected name = (a: AccAccountDto) => accName(a, this.i18n.lang());
  protected readonly accountLabel = (id: number | null): string => {
    const a = id ? this.accounts().find((x) => x.id === id) : null;
    return a ? `${a.code} — ${this.name(a)}` : '';
  };

  edit(i: number, patch: Partial<DraftLine>) {
    this.lines.update((ls) => ls.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  }
  add() {
    this.lines.update((ls) => [...ls, this.blank()]);
  }
  remove(i: number) {
    this.lines.update((ls) => ls.filter((_, k) => k !== i));
  }

  async save() {
    this.tried.set(true);
    if (!this.valid() || this.saving()) return;
    this.saving.set(true);
    try {
      const e = await firstValueFrom(this.api.journal({
        date: this.date!, memo: this.memo.trim(),
        lines: this.lines().map((l) => {
          const d = round2(parseMoney(l.debit) ?? 0);
          const c = round2(parseMoney(l.credit) ?? 0);
          return { accountId: l.accountId!, ...(d > 0 ? { debit: d } : { credit: c }), memo: l.memo.trim() || null };
        }),
      }, this.key));
      this.toast.success(this.i18n.t('accounting.journal.saved', { no: e.source.ref ?? `#${e.id}` }));
      void this.router.navigate(['/accounting/entries', e.id]);
    } catch (err) {
      this.toast.error(err);
    } finally {
      this.saving.set(false);
    }
  }
}
