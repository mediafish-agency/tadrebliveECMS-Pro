import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TuiButton, TuiCheckbox, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiTextfield } from '@taiga-ui/core';
import { TuiButtonLoading, TuiChevron, TuiSelect } from '@taiga-ui/kit';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { ACC_LIMITS, TID, TREASURY_KINDS, type AccAccountDto, type AccCategory, type TreasuryKind } from '@ecms/shared';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { dialogContext } from '../../../core/ui/dialogs';
import { AccountingApi } from '../accounting-api';
import { accName } from '../acc-ui';

export interface AccountDialogData {
  /** add a sub-account under this heading */
  parent?: AccAccountDto;
  /** edit this account */
  account?: AccAccountDto;
}

/**
 * «إضافة حساب فرعي» / «تعديل الحساب» (acc:journal): the code (digits), the names, a heading or not, and — by the
 * parent's type — a treasury kind (assets) or a category (expenses / revenue) with «يظهر في شاشة الاستقبال». A system
 * account keeps its code, parent and kinds (the API refuses them): only its names change here.
 */
@Component({
  selector: 'ecms-acc-account-dialog',
  imports: [
    FormsModule, TuiButton, TuiButtonLoading, TuiCheckbox, TuiChevron, TuiDataList, TuiDropdown, TuiError, TuiIcon, TuiInput, TuiLabel, TuiSelect,
    TuiTextfield, TranslocoDirective,
  ],
  providers: [provideTranslocoScope('accounting')],
  template: `
    <ng-container *transloco="let t">
      <div class="head" [attr.data-testid]="TID.acc.accountDialog">
        <span class="ico" aria-hidden="true"><tui-icon [icon]="editing ? '@tui.pencil' : '@tui.plus'" /></span>
        <div>
          <h2>{{ editing ? t('accounting.chart.edit') : t('accounting.chart.add') }}</h2>
          @if (parent(); as p) { <p class="sub">{{ t('accounting.chart.under') }} <bdi dir="ltr" class="num">{{ p.code }}</bdi>&ngsp;<bdi>{{ name(p) }}</bdi></p> }
        </div>
      </div>
      <form class="form" (ngSubmit)="submit()" novalidate>
        <tui-textfield>
          <label tuiLabel>{{ t('accounting.chart.code') }}</label>
          <input tuiInput name="code" inputmode="numeric" dir="ltr" autocomplete="off" [maxlength]="codeMax" [(ngModel)]="code" [disabled]="system"
                 [attr.data-testid]="TID.acc.accountCode" />
        </tui-textfield>
        <tui-textfield>
          <label tuiLabel>{{ t('accounting.chart.nameAr') }}</label>
          <input tuiInput name="nameAr" dir="rtl" autocomplete="off" [maxlength]="nameMax" [(ngModel)]="nameAr" [attr.data-testid]="TID.acc.accountNameAr" />
        </tui-textfield>
        <tui-textfield>
          <label tuiLabel>{{ t('accounting.chart.nameEn') }}</label>
          <input tuiInput name="nameEn" dir="ltr" autocomplete="off" [maxlength]="nameMax" [(ngModel)]="nameEn" [attr.data-testid]="TID.acc.accountNameEn" />
        </tui-textfield>
        @if (!system) {
          <label class="check">
            <input tuiCheckbox type="checkbox" name="isGroup" [(ngModel)]="isGroup" [attr.data-testid]="TID.acc.accountGroup" />
            {{ t('accounting.chart.isGroup') }}
          </label>
          @if (!isGroup && type() === 'asset') {
            <tui-textfield tuiChevron [stringify]="treasuryLabel">
              <label tuiLabel>{{ t('accounting.chart.treasuryKind') }}</label>
              <input tuiSelect name="treasury" [(ngModel)]="treasuryKind" [attr.data-testid]="TID.acc.accountTreasury" />
              <tui-data-list *tuiDropdown>
                <button tuiOption type="button" [value]="''">{{ t('accounting.chart.notTreasury') }}</button>
                @for (k of treasuryKinds; track k) { <button tuiOption type="button" [value]="k">{{ treasuryLabel(k) }}</button> }
              </tui-data-list>
            </tui-textfield>
          }
          @if (!isGroup && categoryFor()) {
            <label class="check">
              <input tuiCheckbox type="checkbox" name="category" [(ngModel)]="isCategory" [attr.data-testid]="TID.acc.accountCategory" />
              {{ t('accounting.chart.category.' + categoryFor()) }}
            </label>
            @if (isCategory) {
              <label class="check">
                <input tuiCheckbox type="checkbox" name="pos" [(ngModel)]="posVisible" [attr.data-testid]="TID.acc.accountPos" />
                {{ t('accounting.chart.posVisible') }}
              </label>
            }
          }
        } @else {
          <p class="note">{{ t('accounting.chart.systemNote') }}</p>
        }
        <tui-error [error]="invalid() ? t('accounting.chart.invalid') : null" />
        <div class="actions">
          <button tuiButton type="button" appearance="secondary" size="m" (click)="close()" [disabled]="busy()">{{ t('accounting.common.back') }}</button>
          <button tuiButton type="submit" appearance="primary" size="m" [loading]="busy()" [attr.data-testid]="TID.acc.accountSave">{{ t('accounting.common.save') }}</button>
        </div>
      </form>
    </ng-container>
  `,
  styles: `
    .head { display: flex; align-items: center; gap: 12px; margin-block-end: 12px; }
    .ico { inline-size: 40px; block-size: 40px; border-radius: var(--ecms-radius-m); display: grid; place-items: center; flex: none;
      background: var(--ecms-surface-2); font-size: 20px; }
    h2 { font: var(--ecms-font-heading); font-size: 17px; margin: 0; }
    .sub, .note { margin: 0; color: var(--ecms-text-2); font-size: 13px; }
    .form { display: flex; flex-direction: column; gap: 12px; }
    .check { display: flex; align-items: center; gap: 8px; cursor: pointer; }
    .actions { display: flex; justify-content: flex-end; gap: 8px; margin-block-start: 8px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountDialog {
  private readonly ctx = dialogContext<AccountDialogData, AccAccountDto | undefined>();
  protected readonly data = this.ctx.data;
  private api = inject(AccountingApi);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  protected readonly TID = TID;
  protected readonly codeMax = ACC_LIMITS.codeMax;
  protected readonly nameMax = ACC_LIMITS.nameMax;
  protected readonly treasuryKinds = TREASURY_KINDS;

  protected readonly editing = !!this.data.account;
  protected readonly system = !!this.data.account?.systemKey;
  readonly parent = signal<AccAccountDto | null>(this.data.parent ?? null);
  readonly type = computed(() => this.data.account?.type ?? this.data.parent?.type ?? 'asset');
  /** expense accounts can be expense categories, revenue accounts income categories */
  readonly categoryFor = computed<AccCategory | null>(() => (this.type() === 'expense' ? 'expense' : this.type() === 'revenue' ? 'income' : null));

  protected code = this.data.account?.code ?? `${this.data.parent?.code ?? ''}`;
  protected nameAr = this.data.account?.nameAr ?? '';
  protected nameEn = this.data.account?.nameEn ?? '';
  protected isGroup = this.data.account?.isGroup ?? false;
  protected treasuryKind: TreasuryKind | '' = this.data.account?.treasuryKind ?? '';
  protected isCategory = !!this.data.account?.category;
  protected posVisible = this.data.account?.posVisible ?? true;

  readonly busy = signal(false);
  readonly invalid = signal(false);

  protected name = (a: AccAccountDto) => accName(a, this.i18n.lang());
  protected readonly treasuryLabel = (k: TreasuryKind | ''): string => (k ? this.i18n.t(`accounting.treasuryKind.${k}`) : this.i18n.t('accounting.chart.notTreasury'));

  submit(): void {
    const code = this.code.trim();
    const nameAr = this.nameAr.trim();
    if (this.busy()) return;
    if (!/^[0-9]{1,12}$/.test(code) || !nameAr) {
      this.invalid.set(true);
      return;
    }
    this.invalid.set(false);
    const category = !this.isGroup && this.isCategory ? this.categoryFor() : null;
    const body = this.system
      ? { nameAr, nameEn: this.nameEn.trim() || null }
      : {
        code, nameAr, nameEn: this.nameEn.trim() || null, isGroup: this.isGroup,
        treasuryKind: !this.isGroup && this.type() === 'asset' && this.treasuryKind ? this.treasuryKind : null,
        category, posVisible: !!category && this.posVisible,
      };
    this.busy.set(true);
    this.ctx.busy(true);
    const req = this.data.account
      ? this.api.updateAccount(this.data.account.id, body)
      : this.api.createAccount({ ...body, code, nameAr, parentId: this.data.parent!.id });
    req.subscribe({
      next: (a) => {
        this.busy.set(false);
        this.ctx.busy(false);
        this.toast.success(this.i18n.t('accounting.chart.saved'));
        this.ctx.close(a);
      },
      error: (e) => {
        this.busy.set(false);
        this.ctx.busy(false);
        this.toast.error(e);
      },
    });
  }

  close(): void {
    if (!this.busy()) this.ctx.close(undefined);
  }
}
