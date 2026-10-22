import { ChangeDetectionStrategy, Component, effect, inject, input, untracked } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { TuiIcon } from '@taiga-ui/core';
import { TuiSkeleton } from '@taiga-ui/kit';
import { TID, type PortalBalanceResponse, type PortalReceiptsResponse } from '@ecms/shared';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { PortalApi } from '@ecms/client/portal/portal-api';
import { PortalProblem } from '../ui/portal-problem';
import { SectionLoad } from './section-load';
import { SECTION_STYLES } from './section-styles';

/** Payment methods the portal names (registry PAYMENT_METHODS keys); another key shows «أخرى». */
const METHODS = new Set(['cash', 'vodafone_cash', 'instapay', 'bank_transfer', 'card', 'other']);

/**
 * OWNER: W6 (Phase 4). «المستحقات والإيصالات» — drawn (and asked for) ONLY when the center shows money (`showMoney`: the
 * sections the API returned say `balance` / `receipts`): the dues «المستحق الآن», «المتأخرات», «إجمالي المستحقات», the
 * next due date and the credit «الرصيد»; the receipts with «عرض الإيصال» opening the public receipt `/r/<token>` (an
 * absolute link the API built) in a new tab. A voided receipt says «ملغى».
 */
@Component({
  selector: 'ecms-portal-money-tab',
  imports: [TranslocoDirective, TuiIcon, TuiSkeleton, PortalProblem, ...I18N_PIPES],
  template: `
    <div class="panel" *transloco="let t">
      @if (showBalance()) {
        <section class="panel" [attr.data-testid]="TID.portal.section('balance')">
          <div class="panel-head"><h2>{{ t('portal.money.balance') }}</h2></div>
          @switch (balance.state()) {
            @case ('loading') { <div class="box"><span class="sk sk-row" [tuiSkeleton]="true"></span></div> }
            @case ('failed') { <div class="box"><ecms-portal-problem [problem]="balance.problem()" (retry)="loadBalance()" /></div> }
            @default {
              @let b = balance.data()!;
              <dl class="box dues">
                <div class="due" [class.tone-bad]="b.dueNow > 0"><dt>{{ t('portal.money.dueNow') }}</dt><dd class="num">{{ b.dueNow | money }}</dd></div>
                <div class="due" [class.tone-bad]="b.overdue > 0"><dt>{{ t('portal.money.overdue') }}</dt><dd class="num">{{ b.overdue | money }}</dd></div>
                <div class="due"><dt>{{ t('portal.money.totalOpen') }}</dt><dd class="num">{{ b.totalOpen | money }}</dd></div>
                <div class="due"><dt>{{ t('portal.money.nextDue') }}</dt><dd class="num">{{ b.nextDue ? (b.nextDue | appDate) : '—' }}</dd></div>
                @if (b.credit > 0) { <div class="due tone-ok"><dt>{{ t('portal.money.credit') }}</dt><dd class="num">{{ b.credit | money }}</dd></div> }
              </dl>
            }
          }
        </section>
      }
      @if (showReceipts()) {
        <section class="panel" [attr.data-testid]="TID.portal.section('receipts')">
          <div class="panel-head"><h2>{{ t('portal.money.receipts') }}</h2></div>
          @switch (receipts.state()) {
            @case ('loading') { <div class="box rows">@for (i of [0, 1]; track i) { <span class="sk sk-row" [tuiSkeleton]="true"></span> }</div> }
            @case ('failed') { <div class="box"><ecms-portal-problem [problem]="receipts.problem()" (retry)="loadReceipts()" /></div> }
            @default {
              @if (receipts.data()?.rows?.length) {
                <ul class="box rows" role="list">
                  @for (r of receipts.data()!.rows; track r.receiptNo) {
                    <li class="row" [class.void]="r.state === 'void'">
                      <div class="row-main">
                        <span class="row-title"><bdi dir="ltr" class="num">{{ r.receiptNo }}</bdi></span>
                        <span class="row-sub">
                          <span>{{ r.date | appDate }}</span>
                          <span>{{ t('portal.money.method.' + method(r.method)) }}</span>
                        </span>
                      </div>
                      <div class="row-end">
                        <span class="amount num">{{ r.amount | money }}</span>
                        @if (r.state === 'void') { <span class="chip plain tone-bad">{{ t('portal.money.void') }}</span> }
                        <a class="open" [href]="r.receiptUrl" target="_blank" rel="noopener noreferrer">{{ t('portal.money.open') }}<tui-icon icon="@tui.external-link" /></a>
                      </div>
                    </li>
                  }
                </ul>
              } @else {
                <div class="box empty"><tui-icon icon="@tui.receipt-text" /><strong>{{ t('portal.money.noReceipts') }}</strong></div>
              }
            }
          }
        </section>
      }
    </div>
  `,
  styles: [SECTION_STYLES, `
    .dues { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin: 0; padding: 12px; }
    @media (min-width: 720px) { .dues { grid-template-columns: repeat(5, minmax(0, 1fr)); } }
    .due { --c: var(--ecms-text); display: flex; flex-direction: column; gap: 2px; padding: 8px 12px; border-radius: var(--ecms-radius-m); background: var(--ecms-surface-2); min-inline-size: 0; }
    .due.tone-bad { --c: var(--ecms-bad); } .due.tone-ok { --c: var(--ecms-ok); }
    .due dt { font-size: 12px; color: var(--ecms-text-2); }
    .due dd { margin: 0; font-size: 18px; font-weight: 600; color: var(--c); white-space: nowrap; }
    .amount { font-weight: 600; white-space: nowrap; }
    .void .amount { text-decoration: line-through; color: var(--ecms-text-3); }
    .open { position: relative; display: inline-flex; align-items: center; gap: 4px; color: var(--ecms-link); font-size: 13px; font-weight: 500; text-decoration: none;
      tui-icon { font-size: 14px; } }
    .open:hover { text-decoration: underline; }
    .open::after { content: ''; position: absolute; inset: 50% auto auto 50%; inline-size: 100%; min-inline-size: 44px; block-size: 44px; transform: translate(-50%, -50%); }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PortalMoneyTab {
  protected readonly TID = TID;
  private api = inject(PortalApi);
  private i18n = inject(I18nService);
  readonly studentId = input.required<number>();
  readonly showBalance = input(false);
  readonly showReceipts = input(false);
  protected readonly balance = new SectionLoad<PortalBalanceResponse>();
  protected readonly receipts = new SectionLoad<PortalReceiptsResponse>();

  constructor() {
    effect(() => {
      this.studentId();
      this.i18n.lang();
      const b = this.showBalance();
      const r = this.showReceipts();
      untracked(() => {
        if (b) this.loadBalance();
        if (r) this.loadReceipts();
      });
    });
  }

  protected loadBalance(): void {
    const id = this.studentId();
    void this.balance.run(() => this.api.balance(id));
  }

  protected loadReceipts(): void {
    const id = this.studentId();
    void this.receipts.run(() => this.api.receipts(id));
  }

  protected method(m: string): string {
    return METHODS.has(m) ? m : 'other';
  }
}
