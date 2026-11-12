import { Injectable, inject } from '@angular/core';
import type { CollectPaymentResponse, RefundResponse, RefundVoidResponse } from '@ecms/shared';
import { EcmsDialogs } from '../../core/ui/dialogs';
import { AssignPlanDialog, type AssignPlanData } from './assign-plan.dialog';
import type { EditPlanData } from './edit-plan.dialog';
import { ReceivePaymentDialog, type ReceivePaymentData } from './receive-payment.dialog';
import type { RefundDialogData } from './refund.dialog';
import type { VoidRefundData } from './void-refund.dialog';

/**
 * STABLE API for the payment dialogs (used by students/* and dashboard). Callers never depend on the dialog
 * implementation (Taiga UI dialogs through EcmsDialogs; only this file's internals change).
 *
 * Both dialogs draw their own title (their translation scope may not be loaded yet when they open) and close
 * button: Esc, the backdrop and × go through the component, which refuses to close while a request is in flight.
 */
@Injectable({ providedIn: 'root' })
export class PaymentDialogs {
  private readonly dialogs = inject(EcmsDialogs);

  /** Receive-payment dialog; resolves to the last payment recorded in it, or null when closed without paying. */
  async receivePayment(data: ReceivePaymentData = {}): Promise<CollectPaymentResponse | null> {
    const r = await this.dialogs.open<CollectPaymentResponse | undefined, ReceivePaymentData>(ReceivePaymentDialog, {
      data,
      size: 'l',
      closable: false,
    });
    return r ?? null;
  }

  /** Assign-plan dialog; resolves true when a plan was assigned. */
  async assignPlan(data: AssignPlanData): Promise<boolean> {
    return (await this.dialogs.open<boolean, AssignPlanData>(AssignPlanDialog, { data, size: 'l', closable: false })) === true;
  }

  /**
   * «تعديل الخطة» of an active monthly plan (new price / discount from the current month); resolves true when the plan was
   * edited. Loaded on first use.
   */
  async editPlan(data: EditPlanData): Promise<boolean> {
    const { EditPlanDialog } = await import('./edit-plan.dialog');
    return (await this.dialogs.open<boolean, EditPlanData>(EditPlanDialog, { data, size: 'l', closable: false })) === true;
  }

  /**
   * «استرداد» (payment:refund); resolves to the refund made, or null when closed without one. Loaded on first use (only
   * money staff open it).
   */
  async refund(data: RefundDialogData): Promise<RefundResponse | null> {
    const { RefundDialog } = await import('./refund.dialog');
    return (await this.dialogs.open<RefundResponse | undefined, RefundDialogData>(RefundDialog, { data, size: 'l', closable: false })) ?? null;
  }

  /** «إلغاء الاسترداد»; resolves to the void result, or null when cancelled. */
  async voidRefund(data: VoidRefundData): Promise<RefundVoidResponse | null> {
    const { VoidRefundDialog } = await import('./void-refund.dialog');
    return (await this.dialogs.open<RefundVoidResponse | undefined, VoidRefundData>(VoidRefundDialog, { data, size: 's', closable: false })) ?? null;
  }
}

export type { AssignPlanData, EditPlanData, ReceivePaymentData, RefundDialogData, VoidRefundData };
