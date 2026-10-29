import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiNotification } from '@taiga-ui/core';
import { TuiSkeleton, TuiSwitch } from '@taiga-ui/kit';
import { FormsModule } from '@angular/forms';
import { TID, canPostJournal, canReadAccounts, type AccAccountDto } from '@ecms/shared';
import { AuthService } from '../../../core/auth/auth.service';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18N_PIPES } from '../../../core/i18n/pipes';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { PageHeader } from '../../../core/ui/page-header';
import { EmptyState } from '../../../shared/ui/empty-state';
import { ACC_STYLES, accName, depths, treeOrder } from '../acc-ui';
import { AccountingApi } from '../accounting-api';
import { AccountDialog, type AccountDialogData } from './account.dialog';

/**
 * /accounting/chart «شجرة الحسابات» (acc:read reads it with the balances; acc:journal edits): the accounts in tree order
 * (a heading's balance = its sub-accounts'), each in its type's normal side. A heading takes «إضافة حساب فرعي»; an account
 * «تعديل», «أرشفة» / «استعادة» and — the center's own, never used — «حذف». The system accounts (the posting service's)
 * are marked and keep their code, place and kind. Expense categories («بنود المصروفات») and income categories are the
 * accounts marked as such (their «يظهر في شاشة الاستقبال» puts them on the POS forms).
 */
@Component({
  selector: 'ecms-acc-chart-page',
  imports: [FormsModule, RouterLink, TranslocoDirective, TuiButton, TuiNotification, TuiSkeleton, TuiSwitch, PageHeader, EmptyState, ...I18N_PIPES],
  providers: [provideTranslocoScope('accounting')],
  host: { class: 'ecms-canvas' },
  template: `
    <section class="page enter" *transloco="let t" [attr.data-testid]="TID.acc.chart">
      <ecms-page-header [title]="t('accounting.chart.title')" [subtitle]="t('accounting.chart.subtitle')">
        @if (canRead()) {
          <label class="switch no-print">
            <input tuiSwitch type="checkbox" [ngModel]="showInactive()" (ngModelChange)="showInactive.set($event)" [attr.data-testid]="TID.acc.chartInactive" />
            {{ t('accounting.chart.showArchived') }}
          </label>
          <button tuiButton type="button" appearance="secondary" size="s" iconStart="@tui.printer" class="no-print" (click)="print()">{{ t('accounting.common.print') }}</button>
        }
      </ecms-page-header>

      @if (!canRead()) {
        <div class="card" [attr.data-testid]="TID.acc.notAllowed"><ecms-empty-state icon="ban" [title]="t('accounting.common.notAllowed')" [message]="t('accounting.common.notAllowedHint')" /></div>
      } @else {
        <div class="card">
          @if (res.isLoading() && !rows().length) {
            <span class="sk" [tuiSkeleton]="true">—</span>
          } @else if (res.error() && !rows().length) {
            <div tuiNotification appearance="negative" size="s" icon="@tui.cloud-off">{{ t('accounting.common.loadFailed') }}</div>
          } @else {
            <div class="table-wrap">
              <table class="rep tree">
                <thead><tr>
                  <th>{{ t('accounting.common.account') }}</th><th>{{ t('accounting.chart.kind') }}</th>
                  @if (withBalances()) { <th class="n">{{ t('accounting.common.balance') }}</th> }
                  @if (canEdit()) { <th class="no-print"><span class="sr">{{ t('accounting.common.actions') }}</span></th> }
                </tr></thead>
                <tbody>
                  @for (a of rows(); track a.id) {
                    <tr [class.head]="a.isGroup" [class.inactive]="!a.active" [attr.data-testid]="TID.acc.chartRow(a.id)">
                      <td [style.padding-inline-start.px]="8 + depth(a) * 18">
                        <bdi dir="ltr" class="num code">{{ a.code }}</bdi> <bdi>{{ name(a) }}</bdi>
                        @if (a.systemKey) { <span class="tag" [title]="t('accounting.chart.systemHint')">{{ t('accounting.chart.system') }}</span> }
                        @if (!a.active) { <span class="tag muted-tag">{{ t('accounting.chart.archived') }}</span> }
                      </td>
                      <td class="kind">
                        {{ t('accounting.type.' + a.type) }}@if (a.treasuryKind) { · {{ t('accounting.treasuryKind.' + a.treasuryKind) }} }
                        @if (a.category) { · {{ t('accounting.chart.categoryShort.' + a.category) }}@if (a.posVisible) { <small> ({{ t('accounting.chart.pos') }})</small> } }
                      </td>
                      @if (withBalances()) {
                        <td class="n">@if (!a.isGroup) { <a [routerLink]="['/accounting/reports']" [queryParams]="{ kind: 'ledger', accountId: a.id }">{{ a.balance | money }}</a> } @else { {{ a.balance | money }} }</td>
                      }
                      @if (canEdit()) {
                        <td class="acts no-print">
                          @if (a.isGroup && a.active) {
                            <button tuiIconButton type="button" appearance="flat" size="xs" iconStart="@tui.plus" (click)="add(a)" [attr.data-testid]="TID.acc.chartAdd(a.id)">{{ t('accounting.chart.add') }}</button>
                          }
                          <button tuiIconButton type="button" appearance="flat" size="xs" iconStart="@tui.pencil" (click)="edit(a)" [attr.data-testid]="TID.acc.chartEdit(a.id)">{{ t('accounting.chart.edit') }}</button>
                          @if (!a.systemKey) {
                            <button tuiIconButton type="button" appearance="flat" size="xs" [iconStart]="a.active ? '@tui.archive' : '@tui.archive-restore'" (click)="archive(a)"
                                    [attr.data-testid]="TID.acc.chartArchive(a.id)">{{ a.active ? t('accounting.chart.archive') : t('accounting.chart.restore') }}</button>
                            <button tuiIconButton type="button" appearance="flat" size="xs" iconStart="@tui.trash-2" (click)="remove(a)" [attr.data-testid]="TID.acc.chartDelete(a.id)">{{ t('accounting.chart.delete') }}</button>
                          }
                        </td>
                      }
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </div>
      }
    </section>
  `,
  styles: [ACC_STYLES, `
    .switch { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; }
    .code { color: var(--ecms-text-2); margin-inline-end: 4px; }
    .tag { display: inline-block; margin-inline-start: 6px; padding: 0 6px; border-radius: var(--ecms-radius-s); background: var(--ecms-surface-2); font-size: 11px; color: var(--ecms-text-2); }
    .tree tr.inactive td { color: var(--ecms-text-3); }
    .kind { color: var(--ecms-text-2); font-size: 12.5px; }
    .acts { white-space: nowrap; text-align: end; }
    .sr { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChartPage {
  private api = inject(AccountingApi);
  private auth = inject(AuthService);
  private dialogs = inject(EcmsDialogs);
  private confirm = inject(ConfirmService);
  private toast = inject(Toast);
  private destroyRef = inject(DestroyRef);
  protected i18n = inject(I18nService);
  protected readonly TID = TID;

  readonly canRead = computed(() => canReadAccounts(this.auth.user()) || canPostJournal(this.auth.user()));
  readonly canEdit = computed(() => canPostJournal(this.auth.user()));
  readonly withBalances = computed(() => canReadAccounts(this.auth.user()));
  readonly showInactive = signal(false);

  protected readonly res = rxResource({
    params: () => (this.canRead() ? { lang: this.i18n.lang() } : undefined),
    stream: () => this.api.accounts(),
  });
  private readonly all = computed(() => (this.res.hasValue() ? this.res.value() : []));
  private readonly depthMap = computed(() => depths(this.all()));
  readonly rows = computed(() => treeOrder(this.all()).filter((a) => this.showInactive() || a.active));

  protected name = (a: AccAccountDto) => accName(a, this.i18n.lang());
  protected depth = (a: AccAccountDto) => this.depthMap().get(a.id) ?? 0;

  async add(parent: AccAccountDto) {
    const r = await this.dialogs.open<AccAccountDto | undefined, AccountDialogData>(AccountDialog, { data: { parent }, size: 's', destroyRef: this.destroyRef });
    if (r) this.res.reload();
  }

  async edit(account: AccAccountDto) {
    const r = await this.dialogs.open<AccAccountDto | undefined, AccountDialogData>(AccountDialog, { data: { account }, size: 's', destroyRef: this.destroyRef });
    if (r) this.res.reload();
  }

  async archive(a: AccAccountDto) {
    try {
      await firstValueFrom(this.api.archiveAccount(a.id, !a.active));
      this.res.reload();
    } catch (e) {
      this.toast.error(e);
    }
  }

  async remove(a: AccAccountDto) {
    const ok = await this.confirm.ask({
      title: this.i18n.t('accounting.chart.deleteTitle'), message: this.i18n.t('accounting.chart.deleteBody', { name: `${a.code} ${this.name(a)}` }),
      confirmText: this.i18n.t('accounting.chart.delete'), danger: true, icon: 'trash-2',
    });
    if (!ok) return;
    try {
      await firstValueFrom(this.api.deleteAccount(a.id));
      this.toast.success(this.i18n.t('accounting.chart.deleted'));
      this.res.reload();
    } catch (e) {
      this.toast.error(e);
    }
  }

  print() {
    window.print();
  }
}
