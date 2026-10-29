import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, input, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { HttpClient } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { TranslocoDirective, provideTranslocoScope } from '@jsverse/transloco';
import { TuiButton, TuiNotification } from '@taiga-ui/core';
import { TuiButtonLoading } from '@taiga-ui/kit';
import {
  API, TID, canApproveExpense, canPostJournal, canTransferCash,
  type CashDocKind, type CashDocState,
} from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { AuthService } from '../../../core/auth/auth.service';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../../core/ui/dialogs';
import { FormStore } from '../../../engine/form/form-store';
import { encodeJson } from '../../../engine/domain/url-state';
import { AccountingApi } from '../accounting-api';
import { VoidDocDialog, type VoidDocData } from './void-doc.dialog';

const MODEL: Record<CashDocKind, string> = { expense: 'expense', income: 'income', transfer: 'cash-transfer' };

/**
 * The actions of a cash document's record page (the engine form extension «الإجراءات» of `expense`, `income` and
 * `cash-transfer`, features/form-extensions.ts): «اعتماد» a pending expense (expense:approve), «إلغاء» with a reason (an
 * expense: expense:approve; other income: acc:journal or expense:approve; a transfer: cash:transfer) — for a pending
 * expense «صُرف المبلغ بالفعل» charges it to «عُهد وسلف» — «طباعة الإذن», and an expense's photo or receipt.
 */
@Component({
  selector: 'ecms-acc-cash-doc-actions',
  imports: [RouterLink, TranslocoDirective, TuiButton, TuiButtonLoading, TuiNotification],
  providers: [provideTranslocoScope('accounting')],
  template: `
    <div class="panel" *transloco="let t" [attr.data-testid]="TID.acc.docPanel">
      @if (state(); as st) {
        @if (st === 'pending') {
          <div tuiNotification appearance="warning" size="s" icon="@tui.hourglass" [attr.data-testid]="TID.acc.docState">{{ t('accounting.doc.pendingPanel') }}</div>
        }
        <div class="actions">
          @if (st === 'pending' && ownDoc() && canApproveExpense()) {
            <p class="muted" [attr.data-testid]="TID.acc.docSelfApproval">{{ t('accounting.doc.selfApproval') }}</p>
          }
          @if (st === 'pending' && canApprove()) {
            <button tuiButton type="button" appearance="accent" size="s" iconStart="@tui.check" [loading]="busy()" (click)="approve()"
                    [attr.data-testid]="TID.acc.docApprove">{{ t('accounting.doc.approve') }}</button>
          }
          <a tuiButton appearance="secondary" size="s" iconStart="@tui.printer" [href]="'/print/acc-voucher/' + kind() + '/' + recordId()" target="_blank" rel="noopener"
             [attr.data-testid]="TID.acc.docPrint">{{ t('accounting.doc.print') }}</a>
          @if (st !== 'void' && canVoid()) {
            <button tuiButton type="button" appearance="flat" size="s" iconStart="@tui.circle-x" (click)="voidIt(st)" [attr.data-testid]="TID.acc.docVoid">
              {{ t('accounting.doc.void') }}</button>
          }
          @if (canSeeJournal()) {
            <a tuiButton appearance="flat" size="s" iconStart="@tui.book-open-text" routerLink="/m/acc-entry" [queryParams]="entriesQuery()" [attr.data-testid]="TID.acc.docEntry">
              {{ t('accounting.doc.entries') }}</a>
          }
        </div>
      }
      @if (kind() === 'expense') {
        @if (attachmentUrl(); as url) {
          <figure class="attachment" [attr.data-testid]="TID.acc.docAttachment">
            @if (attachmentType() === 'application/pdf') {
              <a tuiButton appearance="secondary" size="s" iconStart="@tui.file-text" [href]="url" target="_blank" rel="noopener">{{ t('accounting.doc.openAttachment') }}</a>
            } @else {
              <a [href]="url" target="_blank" rel="noopener"><img [src]="url" [alt]="t('accounting.doc.attachment')" /></a>
            }
          </figure>
        } @else if (attachmentId() === null && state()) {
          <p class="muted">{{ t('accounting.doc.noAttachment') }}</p>
        }
      }
    </div>
  `,
  styles: `
    .panel { display: flex; flex-direction: column; gap: var(--ecms-space-3); }
    .actions { display: flex; flex-wrap: wrap; gap: var(--ecms-space-2); }
    .attachment { margin: 0; }
    .attachment img { max-inline-size: min(100%, 28rem); max-block-size: 24rem; border: 1px solid var(--ecms-border); border-radius: var(--ecms-radius-m); }
    .muted { margin: 0; color: var(--ecms-text-2); font-size: 13px; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CashDocActions {
  private api = inject(AccountingApi);
  private models = inject(ModelApi);
  private http = inject(HttpClient);
  private auth = inject(AuthService);
  private dialogs = inject(EcmsDialogs);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private destroyRef = inject(DestroyRef);
  private store = inject(FormStore, { optional: true });
  protected readonly TID = TID;

  readonly kind = input.required<CashDocKind>();
  readonly recordId = input.required<number>();
  private readonly version = signal(0);

  protected readonly res = rxResource({
    params: () => ({ model: MODEL[this.kind()], id: this.recordId(), v: this.version() }),
    stream: ({ params }) => this.models.get<{ state: CashDocState; attachmentId?: number | null; expenseNo?: string; incomeNo?: string; transferNo?: string; createdBy?: { id: number } | null }>(params.model, params.id),
  });
  readonly state = computed(() => (this.res.hasValue() ? this.res.value().state : null));
  readonly no = computed(() => {
    const r = this.res.hasValue() ? this.res.value() : null;
    return r?.expenseNo ?? r?.incomeNo ?? r?.transferNo ?? '';
  });
  /** the engine list of the journal, searched for this document's number */
  readonly entriesQuery = computed(() => ({ q: encodeJson([{ kind: 'field', field: 'sourceRef', values: [{ value: this.no(), label: this.no(), op: 'ilike' }] }]) }));
  readonly attachmentId = computed(() => (this.res.hasValue() ? (this.res.value().attachmentId ?? null) : undefined));
  /** the photo / PDF as a blob URL (the API needs the sign-in header: no plain <img src>) */
  protected readonly attachment = rxResource({
    params: () => (this.attachmentId() ? { id: this.attachmentId()! } : undefined),
    stream: ({ params }) => this.http.get(API.acc.attachment(params.id), { responseType: 'blob' }),
  });
  private lastUrl: string | null = null;
  readonly attachmentUrl = computed(() => {
    if (!this.attachment.hasValue()) return null;
    if (this.lastUrl) URL.revokeObjectURL(this.lastUrl);
    this.lastUrl = URL.createObjectURL(this.attachment.value());
    return this.lastUrl;
  });
  readonly attachmentType = computed(() => (this.attachment.hasValue() ? this.attachment.value().type : null));

  /** no self-approval: the recorder of an expense never approves it (403 acc_self_approval) */
  readonly ownDoc = computed(() => {
    const by = this.res.hasValue() ? this.res.value().createdBy?.id : undefined;
    return by !== undefined && by === this.auth.user()?.id;
  });
  readonly canApprove = computed(() => canApproveExpense(this.auth.user()) && !this.ownDoc());
  protected readonly canApproveExpense = () => canApproveExpense(this.auth.user());
  readonly canVoid = computed(() => {
    const u = this.auth.user();
    return this.kind() === 'expense' ? canApproveExpense(u) : this.kind() === 'income' ? canPostJournal(u) || canApproveExpense(u) : canTransferCash(u);
  });
  readonly canSeeJournal = computed(() => this.auth.can('acc-entry:read'));
  readonly busy = signal(false);

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.lastUrl) URL.revokeObjectURL(this.lastUrl);
    });
  }

  private reload() {
    this.version.update((v) => v + 1);
    void this.store?.reload().catch(() => undefined);
  }

  async approve() {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.approve(this.recordId()));
      this.toast.success(this.i18n.t('accounting.doc.approved'));
      this.reload();
    } catch (e) {
      this.toast.error(e);
    } finally {
      this.busy.set(false);
    }
  }

  async voidIt(state: CashDocState) {
    const r = await this.dialogs.open<boolean | undefined, VoidDocData>(VoidDocDialog, {
      data: { kind: this.kind(), id: this.recordId(), no: this.no(), pending: state === 'pending' }, size: 's', closable: false, destroyRef: this.destroyRef,
    });
    if (r) this.reload();
  }
}

/** «الإجراءات» of an expense's record page. */
@Component({
  selector: 'ecms-acc-expense-panel',
  imports: [CashDocActions],
  template: `<ecms-acc-cash-doc-actions kind="expense" [recordId]="recordId()" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExpensePanel {
  readonly recordId = input.required<number>();
}

/** «الإجراءات» of an other-income record page. */
@Component({
  selector: 'ecms-acc-income-panel',
  imports: [CashDocActions],
  template: `<ecms-acc-cash-doc-actions kind="income" [recordId]="recordId()" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IncomePanel {
  readonly recordId = input.required<number>();
}

/** «الإجراءات» of a cash transfer's record page. */
@Component({
  selector: 'ecms-acc-transfer-panel',
  imports: [CashDocActions],
  template: `<ecms-acc-cash-doc-actions kind="transfer" [recordId]="recordId()" />`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TransferPanel {
  readonly recordId = input.required<number>();
}

/** A shift's record page: its report (and the close) at /accounting/shifts/:id. */
@Component({
  selector: 'ecms-acc-shift-panel',
  imports: [RouterLink, TranslocoDirective, TuiButton],
  providers: [provideTranslocoScope('accounting')],
  template: `
    <div class="panel" *transloco="let t" [attr.data-testid]="TID.acc.shiftPanel">
      <a tuiButton appearance="accent" size="s" iconStart="@tui.file-text" [routerLink]="['/accounting/shifts', recordId()]">{{ t('accounting.shift.openReport') }}</a>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShiftPanel {
  protected readonly TID = TID;
  readonly recordId = input.required<number>();
}
