import { Injectable, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import type { CollectPaymentResponse } from '@ecms/shared';
import { openAssignPlan, type AssignPlanData } from './assign-plan.dialog';
import { openReceivePayment, type ReceivePaymentData } from './receive-payment.dialog';

/**
 * STABLE API for the payment dialogs (used by students/* and dashboard). Callers never depend on the dialog
 * implementation (Material today, Taiga after the migration — only this file's internals change).
 */
@Injectable({ providedIn: 'root' })
export class PaymentDialogs {
  private readonly dialog = inject(MatDialog);

  /** Receive-payment dialog; resolves to the last payment recorded in it, or null when closed without paying. */
  async receivePayment(data: ReceivePaymentData = {}): Promise<CollectPaymentResponse | null> {
    return (await firstValueFrom(openReceivePayment(this.dialog, data).afterClosed())) ?? null;
  }

  /** Assign-plan dialog; resolves true when a plan was assigned. */
  async assignPlan(data: AssignPlanData): Promise<boolean> {
    return (await firstValueFrom(openAssignPlan(this.dialog, data).afterClosed())) === true;
  }
}

export type { AssignPlanData, ReceivePaymentData };
