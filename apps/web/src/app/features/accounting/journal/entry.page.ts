import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiError, TuiInput, TuiLabel, TuiNotification, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiSkeleton } from '@taiga-ui/kit';
import { ACC_LIMITS, ACC_SOURCE_LABELS, TID, canPostJournal, canReadAccounts, round2 } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { ACC_STYLES } from '../acc-ui';
import { AccountingApi } from '../accounting-api';

/**
 * /accounting/entries/:id — one journal entry «قيد» (acc:read; also the engine's record page of `acc-entry`,
 * FORM_OVERRIDES): its date, kind, document (a link to it: the receipt, the expense, the student's account…), memo, total,
 * the entry it reverses or that reversed it, and its lines (account, party, debit, credit). A manual journal is reversed
 * here («عكس القيد», acc:journal, with a reason; dated today); an automatic one only by voiding its document.
 */
@Component({
  selector: 'ecms-acc-entry-page',
  imports: [
    FormsModule, RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiError, TuiInput, TuiLabel, TuiNotification, TuiSkeleton, TuiTextfield,
    PageHeader, EmptyState, ...I18N_PIPES,
  ],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.acc.entry">
      <ecms-page-header [title]="t('accounting.entry.title', { id: entryId() ?? '' })" [pinnable]="false">
        <a tuiButton appearance="secondary" size="s" iconStart="@tui.book-open-text" routerLink="/accounting/journal" class="no-print">{{ t('accounting.journal.title') }}</a>
        @if (entry()) { <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.printer" class="no-print" (click)="print()">{{ t('accounting.common.print') }}</button> }
      </ecms-page-header>
      @if (!canRead()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else if (res.isLoading() && !entry()) {
        <div class="card"><span class="sk" [tuiSkeleton]="true">—</span></div>
      } @else if (res.error() && !entry()) {
        <div class="card"><ecms-empty-state icon="search-x" [title]="t('accounting.entry.notFound')" message="" /></div>
      } @else if (entry(); as e) {
        <div class="card">
          <dl class="facts">
            <div><dt>{{ t('accounting.common.date') }}</dt><dd>{{ e.date | appDate }}</dd></div>
            <div><dt>{{ t('accounting.entry.kind') }}</dt><dd>{{ t('accounting.entryKind.' + e.kind) }}</dd></div>
            <div><dt>{{ t('accounting.common.document') }}</dt>
              <dd [attr.data-testid]="TID.acc.entrySource">{{ sourceLabel(e.source.type) }}
                @if (e.source.link) { <a [routerLink]="e.source.link"><bdi dir="ltr" class="num">{{ e.source.ref ?? ('#' + e.source.id) }}</bdi></a> }
                @else if (e.source.ref) { <bdi dir="ltr" class="num">{{ e.source.ref }}</bdi> }</dd></div>
            <div><dt>{{ t('accounting.common.total') }}</dt><dd>{{ e.total | money }}</dd></div>
            @if (e.reversalOf) { <div><dt>{{ t('accounting.entry.reverses') }}</dt><dd><a [routerLink]="['/accounting/entries', e.reversalOf]" class="num">#{{ e.reversalOf }}</a></dd></div> }
            @if (e.reversedBy) { <div><dt>{{ t('accounting.entry.reversedBy') }}</dt><dd [attr.data-testid]="TID.acc.entryReversal"><a [routerLink]="['/accounting/entries', e.reversedBy]" class="num">#{{ e.reversedBy }}</a></dd></div> }
            <div><dt>{{ t('accounting.entry.createdAt') }}</dt><dd>{{ e.createdAt | appDate: 'datetime' }}@if (e.createdBy) { · <bdi>{{ e.createdBy }}</bdi> }</dd></div>
            @if (e.memo) { <div class="wide"><dt>{{ t('accounting.common.memo') }}</dt><dd><bdi>{{ e.memo }}</bdi></dd></div> }
          </dl>
        </div>
        <div class="card">
          <div class="table-wrap">
            <table class="rep">
              <thead><tr><th>{{ t('accounting.common.account') }}</th><th>{{ t('accounting.common.party') }}</th><th>{{ t('accounting.common.memo') }}</th>
                <th class="n">{{ t('accounting.common.debit') }}</th><th class="n">{{ t('accounting.common.credit') }}</th></tr></thead>
              <tbody>
                @for (l of e.lines; track l.id; let i = $index) {
                  <tr [attr.data-testid]="TID.acc.entryLine(i)">
                    <td><a [routerLink]="['/accounting/reports']" [queryParams]="{ kind: 'ledger', accountId: l.accountId }"><bdi dir="ltr" class="num code">{{ l.accountCode }}</bdi> <bdi>{{ l.accountName }}</bdi></a></td>
                    <td><bdi>{{ l.partyName ?? '' }}</bdi></td><td><bdi>{{ l.memo ?? '' }}</bdi></td>
                    <td class="n">{{ l.debit ? (l.debit | money) : '' }}</td><td class="n">{{ l.credit ? (l.credit | money) : '' }}</td>
                  </tr>
                }
              </tbody>
              <tfoot><tr><th colspan="3">{{ t('accounting.common.total') }}</th><th class="n">{{ sum(e.lines, 'debit') | money }}</th><th class="n">{{ sum(e.lines, 'credit') | money }}</th></tr></tfoot>
            </table>
          </div>
        </div>
        @if (canReverse()) {
          <form class="card grid-form no-print" (submit)="$event.preventDefault(); reverse()" novalidate>
            <h2 class="card-title wide">{{ t('accounting.entry.reverseTitle') }}</h2>
            <p class="muted wide">{{ t('accounting.entry.reverseHint') }}</p>
            <tui-textfield class="wide">
              <label tuiLabel>{{ t('accounting.common.reason') }}</label>
              <input tuiInput name="reason" dir="auto" autocomplete="off" [maxlength]="reasonMax" [(ngModel)]="reason" [attr.data-testid]="TID.acc.reverseReason" />
            </tui-textfield>
            <tui-error class="wide" [error]="tried() && reason.trim().length < reasonMin ? t('accounting.common.reasonHint') : null" />
            <div class="actions wide">
              <button tuiButton type="submit" appearance="primary-destructive" size="m" iconStart="@tui.undo-2" [loading]="busy()" [attr.data-testid]="TID.acc.entryReverse">
                {{ t('accounting.entry.reverse') }}</button>
            </div>
          </form>
        } @else if (e.kind !== 'manual' && !e.reversalOf) {
          <p class="muted hint no-print">{{ t('accounting.entry.autoHint') }}</p>
        }
      }
    </section>
  `,
  styles: [ACC_STYLES, `
    .code { color: var(--ecms-text-2); margin-inline-end: 4px; }
    .hint { padding-inline: var(--ecms-space-2); }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EntryPage {
  private api = inject(AccountingApi);
  private auth = inject(AuthService);
  private router = inject(Router);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly reasonMax = ACC_LIMITS.reasonMax;
  protected readonly reasonMin = ACC_LIMITS.reasonMin;

  /** route param (/accounting/entries/:id) */
  readonly id = input<string | undefined>(undefined);
  /** the engine form host's input (FORM_OVERRIDES['acc-entry']) */
  readonly recordId = input<string | undefined>(undefined);
  readonly entryId = computed(() => {
    const n = Number(this.id() ?? this.recordId());
    return Number.isInteger(n) && n > 0 ? n : null;
  });
  readonly canRead = computed(() => canReadAccounts(this.auth.user()));
  private readonly version = signal(0);
  protected readonly res = rxResource({
    params: () => (this.canRead() && this.entryId() ? { id: this.entryId()!, v: this.version(), lang: this.i18n.lang() } : undefined),
    stream: ({ params }) => this.api.entry(params.id),
  });
  readonly entry = computed(() => (this.res.hasValue() ? this.res.value() : null));
  readonly canReverse = computed(() => {
    const e = this.entry();
    return !!e && e.kind === 'manual' && !e.reversedBy && canPostJournal(this.auth.user());
  });

  protected reason = '';
  readonly busy = signal(false);
  readonly tried = signal(false);

  protected sourceLabel(type: string): string {
    const l = ACC_SOURCE_LABELS[type];
    return l ? this.i18n.l(l) : type;
  }
  protected sum(lines: readonly { debit: number; credit: number }[], k: 'debit' | 'credit'): number {
    return round2(lines.reduce((s, l) => s + l[k], 0));
  }

  async reverse() {
    this.tried.set(true);
    const e = this.entry();
    if (!e || this.busy() || this.reason.trim().length < ACC_LIMITS.reasonMin) return;
    this.busy.set(true);
    try {
      const r = await firstValueFrom(this.api.reverse(e.id, this.reason.trim()));
      this.toast.success(this.i18n.t('accounting.entry.reversed'));
      void this.router.navigate(['/accounting/entries', r.id]);
    } catch (err) {
      this.toast.error(err);
    } finally {
      this.busy.set(false);
    }
  }

  print() {
    window.print();
  }
}
