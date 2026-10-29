import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiCalendar, TuiDropdown, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiInputDate, TuiSkeleton } from '@taiga-ui/kit';
import { TID, cairoToday, canPostJournal, canReadAccounts, type AccEntryDto } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { ACC_STYLES } from '../acc-ui';
import { AccountingApi, saveBlob } from '../accounting-api';

/**
 * /accounting/journal «القيود» (acc:read): the entries of a period (default this month) with their lines and documents —
 * automatic ones from receipts, refunds, sales, stock, shifts and cash documents, and the accountant's manual journals —
 * each opening its page; «قيد يدوي جديد» (acc:journal); «عرض كقائمة» (the engine list: search, filters, groups, export).
 */
@Component({
  selector: 'ecms-acc-journal-page',
  imports: [
    FormsModule, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiCalendar, TuiDropdown, TuiInputDate, TuiLabel, TuiNotification, TuiSkeleton, TuiTextfield,
    PageHeader, EmptyState, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.acc.journal">
      <ecms-page-header [title]="t('accounting.journal.title')" [subtitle]="t('accounting.journal.subtitle')">
        @if (canPost()) {
          <a tuiButton appearance="accent" size="s" iconStart="@tui.plus" routerLink="/accounting/journal/new" class="no-print" [attr.data-testid]="TID.acc.journalNew">
            {{ t('accounting.journal.new') }}</a>
        }
        @if (canRead()) {
          <a tuiButton appearance="secondary" size="s" iconStart="@tui.list" routerLink="/m/acc-entry" class="no-print" [attr.data-testid]="TID.acc.journalList">{{ t('accounting.journal.asList') }}</a>
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.file-spreadsheet" class="no-print" [loading]="exporting()" (click)="exportXlsx()">
            {{ t('accounting.common.export') }}</button>
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.printer" class="no-print" (click)="print()">{{ t('accounting.common.print') }}</button>
        }
      </ecms-page-header>
      @if (!canRead()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else {
        <form class="card filters no-print" (submit)="$event.preventDefault(); apply()">
          <tui-textfield><label tuiLabel>{{ t('accounting.reports.from') }}</label><input tuiInputDate name="from" [(ngModel)]="fromDraft" /><tui-calendar *tuiDropdown /></tui-textfield>
          <tui-textfield><label tuiLabel>{{ t('accounting.reports.to') }}</label><input tuiInputDate name="to" [(ngModel)]="toDraft" /><tui-calendar *tuiDropdown /></tui-textfield>
          <button tuiButton type="submit" appearance="secondary" size="m" iconStart="@tui.filter">{{ t('accounting.reports.apply') }}</button>
        </form>
        <div class="card">
          @if (res.isLoading() && !data()) {
            <span class="sk" [tuiSkeleton]="true">—</span>
          } @else if (res.error() && !data()) {
            <div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div>
          } @else if (data(); as d) {
            @if (!d.entries.length) {
              <ecms-empty-state icon="book-open-text" [title]="t('accounting.journal.empty')" [message]="t('accounting.journal.emptyHint')" />
            } @else {
              <ul class="entries">
                @for (e of d.entries; track e.id) {
                  <li class="entry" [attr.data-testid]="TID.acc.journalEntry(e.id)">
                    <header class="e-head">
                      <a [routerLink]="['/accounting/entries', e.id]" class="num strong">#{{ e.id }}</a>
                      <span>{{ e.date | appDate }}</span>
                      <span class="kind">{{ t('accounting.entryKind.' + e.kind) }}</span>
                      @if (e.source.ref) { <bdi dir="ltr" class="num ref">{{ e.source.ref }}</bdi> }
                      <bdi class="memo">{{ e.memo ?? '' }}</bdi>
                      <strong class="n">{{ e.total | money }}</strong>
                    </header>
                    <table class="rep lines">
                      <tbody>
                        @for (l of e.lines; track l.id) {
                          <tr>
                            <td [class.cr]="l.credit > 0"><bdi dir="ltr" class="num code">{{ l.accountCode }}</bdi> <bdi>{{ l.accountName }}</bdi>
                              @if (l.partyName) { <small> · <bdi>{{ l.partyName }}</bdi></small> }</td>
                            <td class="n">{{ l.debit ? (l.debit | money) : '' }}</td><td class="n">{{ l.credit ? (l.credit | money) : '' }}</td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  </li>
                }
              </ul>
              @if (d.truncated) { <p class="muted">{{ t('accounting.reports.truncated') }}</p> }
            }
          }
        </div>
      }
    </section>
  `,
  styles: [ACC_STYLES, `
    .filters { flex-direction: row; flex-wrap: wrap; align-items: flex-end; gap: var(--ecms-space-3); }
    .filters tui-textfield { inline-size: 12rem; }
    .entries { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .entry { border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); padding: var(--ecms-space-2) var(--ecms-space-3); break-inside: avoid; }
    .e-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px var(--ecms-space-3); }
    .e-head .memo { flex: 1 1 12rem; color: var(--ecms-text-2); }
    .e-head .kind, .e-head .ref { font-size: 12px; color: var(--ecms-text-2); }
    .strong { font-weight: 700; }
    .lines td { border-block-end: none; padding-block: 2px; }
    .lines td.cr { padding-inline-start: 28px; }
    .code { color: var(--ecms-text-2); margin-inline-end: 4px; }
    @media (max-width: 599.98px) { .filters tui-textfield { inline-size: 100%; } }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class JournalPage {
  private api = inject(AccountingApi);
  private auth = inject(AuthService);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  readonly canRead = computed(() => canReadAccounts(this.auth.user()));
  readonly canPost = computed(() => canPostJournal(this.auth.user()));

  private readonly today = cairoToday();
  protected fromDraft: string | null = `${this.today.slice(0, 8)}01`;
  protected toDraft: string | null = this.today;
  private readonly period = signal({ from: `${this.today.slice(0, 8)}01`, to: this.today });
  protected readonly res = rxResource({
    params: () => (this.canRead() ? { ...this.period(), lang: this.i18n.lang() } : undefined),
    stream: ({ params }) => this.api.report<{ entries: AccEntryDto[]; truncated: boolean }>('journal', { from: params.from, to: params.to }),
  });
  readonly data = computed(() => (this.res.hasValue() ? this.res.value() : null));
  readonly exporting = signal(false);

  apply() {
    let from = this.fromDraft ?? `${this.today.slice(0, 8)}01`;
    let to = this.toDraft ?? this.today;
    if (from > to) [from, to] = [to, from];
    this.period.set({ from, to });
  }

  async exportXlsx() {
    if (this.exporting()) return;
    this.exporting.set(true);
    try {
      saveBlob(await firstValueFrom(this.api.exportReport('journal', this.period())));
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.exporting.set(false);
    }
  }

  print() {
    window.print();
  }
}
