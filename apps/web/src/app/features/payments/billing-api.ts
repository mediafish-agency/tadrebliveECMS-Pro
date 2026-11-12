import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, catchError, map, of, shareReplay } from 'rxjs';
import {
  API, type AssignPlanRequest, type CenterSettings, type CollectPaymentRequest, type CollectPaymentResponse,
  type InstallmentPreview, type PlanEditRequest, type PlanEditResult, type PublicReceiptData, type ReceiptData, type RefundPreview,
  type RefundPreviewRequest, type RefundRequest, type RefundResponse, type RefundVoidResponse, type RefundVoucherData, type StudentAccount,
} from '@ecms/shared';

export type PlanPreviewRequest = AssignPlanRequest & { studentId: number };

/** Typed client for the billing endpoints (student account, plans, payments, receipts). */
@Injectable({ providedIn: 'root' })
export class BillingApi {
  private http = inject(HttpClient);
  private center$: Observable<CenterSettings | null> | null = null;

  account(studentId: number): Observable<StudentAccount> {
    return this.http.get<StudentAccount>(API.billing.account(studentId));
  }

  previewPlan(req: PlanPreviewRequest): Observable<InstallmentPreview[]> {
    return this.http
      .post<InstallmentPreview[] | { installments: InstallmentPreview[] }>(API.billing.previewPlan, req)
      .pipe(map((r) => (Array.isArray(r) ? r : (r?.installments ?? []))));
  }

  assignPlan(studentId: number, req: AssignPlanRequest): Observable<unknown> {
    return this.http.post(API.billing.assignPlan(studentId), req);
  }

  /** What «تعديل الخطة» would do to an active monthly plan (a dry run on the server; nothing is kept). */
  previewPlanEdit(studentPlanId: number, body: PlanEditRequest): Observable<PlanEditResult> {
    return this.http.post<PlanEditResult>(API.billing.editPlanPreview(studentPlanId), body);
  }

  /** «تعديل الخطة»: the new monthly price / discount from the current month (the dues of this month and later are re-priced). */
  editPlan(studentPlanId: number, body: PlanEditRequest): Observable<PlanEditResult> {
    return this.http.post<PlanEditResult>(API.billing.editPlan(studentPlanId), body);
  }

  /** The Idempotency-Key makes retries / double clicks over slow links safe: the server returns the first result. */
  collect(req: CollectPaymentRequest, idempotencyKey: string): Observable<CollectPaymentResponse> {
    return this.http.post<CollectPaymentResponse>(API.billing.collect, req, { headers: { 'Idempotency-Key': idempotencyKey } });
  }

  /** What a refund would do (a dry run on the server; nothing is kept). */
  previewRefund(req: RefundPreviewRequest): Observable<RefundPreview> {
    return this.http.post<RefundPreview>(API.refunds.preview, req);
  }

  /** The Idempotency-Key is required: a retry over a slow link never pays the money out twice. */
  refund(req: RefundRequest, idempotencyKey: string): Observable<RefundResponse> {
    return this.http.post<RefundResponse>(API.refunds.create, req, { headers: { 'Idempotency-Key': idempotencyKey } });
  }

  /** «إلغاء الاسترداد»: the money goes back to the student's credit. */
  voidRefund(refundId: number, reason: string): Observable<RefundVoidResponse> {
    return this.http.post<RefundVoidResponse>(API.refunds.void(refundId), { reason });
  }

  refundVoucher(refundId: number): Observable<RefundVoucherData> {
    return this.http.get<RefundVoucherData>(API.refunds.voucher(refundId));
  }

  receipt(paymentId: number): Observable<ReceiptData> {
    return this.http.get<ReceiptData>(API.billing.receipt(paymentId));
  }

  /** The receipt behind a QR (no sign-in; 404 receipt_link_invalid for a bad or unknown token). */
  publicReceipt(token: string): Observable<PublicReceiptData> {
    return this.http.get<PublicReceiptData>(API.publicReceipt(token));
  }

  /**
   * Center settings (payment methods, WhatsApp templates…). Cached; `fresh` fetches them again (and refreshes the
   * cache). null when the user may not read them.
   */
  centerSettings(opts: { fresh?: boolean } = {}): Observable<CenterSettings | null> {
    if (opts.fresh) this.center$ = null;
    this.center$ ??= this.http.get<CenterSettings>(API.settings.center).pipe(
      catchError(() => of(null)),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    return this.center$;
  }

  /** Forget the cached center settings (they were just edited). */
  invalidateCenterSettings(): void {
    this.center$ = null;
  }
}

/** A fresh idempotency key (crypto.randomUUID with a fallback for old browsers / insecure origins). */
export function newIdempotencyKey(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  const bytes = new Uint8Array(16);
  c?.getRandomValues?.(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('') || `${Date.now()}-${Math.random()}`;
}
