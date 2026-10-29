import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import {
  API,
  type AccAccountDto, type AccAccountInput, type AccDashboard, type AccEntryDto, type AccGoLiveRequest, type AccGoLiveState, type AccOptions,
  type AccReconciliation, type AccReportKind, type AccReportQuery, type AccSettings,
  type AccSettingsUpdate, type CashDocKind, type CashDocResponse, type CashVoucherData, type CurrentShift, type ExpenseRequest, type IncomeRequest,
  type ManualJournalRequest, type ShiftCloseRequest, type ShiftReport, type TransferRequest, type VoidDocRequest,
  type OpeningRequest, type OpeningResponse, type OpeningState, type PeriodLockRequest, type PeriodLockState, type VendorBillDto, type VendorBillRequest,
  type VendorDocResponse, type VendorOpenItems, type VendorPaymentDto, type VendorPaymentRequest, type VendorSummary,
} from '@ecms/shared';
import { ModelApi, saveBlob } from '../../core/api/model-api.service';

const keyed = (key: string) => ({ headers: { 'Idempotency-Key': key } });

/** The query string of a report (only the values set). */
export function reportParams(q: AccReportQuery & { format?: 'xlsx' }): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== null && v !== '') out[k] = String(v);
  return out;
}

/** A fresh Idempotency-Key for one document (kept by the form until the answer arrives). */
export const newKey = (): string => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/**
 * «الحسابات» (accounting.ts, API.acc.*). The documents (expenses, other income, transfers, manual journals) carry an
 * Idempotency-Key the form keeps until the answer arrives: a retry never records a document twice.
 */
@Injectable({ providedIn: 'root' })
export class AccountingApi {
  private http = inject(HttpClient);
  private models = inject(ModelApi);

  settings(): Observable<AccSettings> {
    return this.http.get<AccSettings>(API.acc.settings);
  }

  saveSettings(body: AccSettingsUpdate): Observable<AccSettings> {
    return this.http.put<AccSettings>(API.acc.settings, body);
  }

  options(): Observable<AccOptions> {
    return this.http.get<AccOptions>(API.acc.options);
  }

  accounts(): Observable<AccAccountDto[]> {
    return this.http.get<AccAccountDto[]>(API.acc.accounts);
  }

  createAccount(body: AccAccountInput): Observable<AccAccountDto> {
    return this.http.post<AccAccountDto>(API.acc.accounts, body);
  }

  updateAccount(id: number, body: Partial<AccAccountInput>): Observable<AccAccountDto> {
    return this.http.patch<AccAccountDto>(API.acc.account(id), body);
  }

  archiveAccount(id: number, active: boolean): Observable<AccAccountDto> {
    return this.http.post<AccAccountDto>(API.acc.archiveAccount(id), { active });
  }

  deleteAccount(id: number): Observable<{ ok: true }> {
    return this.http.delete<{ ok: true }>(API.acc.account(id));
  }

  currentShift(): Observable<CurrentShift> {
    return this.http.get<CurrentShift>(API.acc.currentShift);
  }

  shiftReport(id: number): Observable<ShiftReport> {
    return this.http.get<ShiftReport>(API.acc.shiftReport(id));
  }

  closeShift(id: number, body: ShiftCloseRequest): Observable<ShiftReport> {
    return this.http.post<ShiftReport>(API.acc.closeShift(id), body);
  }

  expense(body: ExpenseRequest, key: string): Observable<CashDocResponse> {
    return this.http.post<CashDocResponse>(API.acc.expenses, body, keyed(key));
  }

  income(body: IncomeRequest, key: string): Observable<CashDocResponse> {
    return this.http.post<CashDocResponse>(API.acc.income, body, keyed(key));
  }

  transfer(body: TransferRequest, key: string): Observable<CashDocResponse> {
    return this.http.post<CashDocResponse>(API.acc.transfers, body, keyed(key));
  }

  approve(id: number): Observable<CashDocResponse> {
    return this.http.post<CashDocResponse>(API.acc.approveExpense(id), null);
  }

  voidDoc(kind: CashDocKind, id: number, body: VoidDocRequest): Observable<CashDocResponse> {
    return this.http.post<CashDocResponse>(API.acc.voidDoc(kind, id), body);
  }

  voucher(kind: CashDocKind, id: number): Observable<CashVoucherData> {
    return this.http.get<CashVoucherData>(API.acc.voucher(kind, id));
  }

  /** an expense's photo or receipt (multipart `file`) → its id */
  attach(file: File): Observable<{ id: number }> {
    const fd = new FormData();
    fd.append('file', file, file.name);
    return this.http.post<{ id: number }>(API.acc.attachments, fd);
  }

  entry(id: number): Observable<AccEntryDto> {
    return this.http.get<AccEntryDto>(API.acc.entry(id));
  }

  journal(body: ManualJournalRequest, key: string): Observable<AccEntryDto> {
    return this.http.post<AccEntryDto>(API.acc.journals, body, keyed(key));
  }

  reverse(id: number, reason: string): Observable<AccEntryDto> {
    return this.http.post<AccEntryDto>(API.acc.reverseJournal(id), { reason });
  }

  report<T>(kind: AccReportKind, q: AccReportQuery = {}): Observable<T> {
    return this.http.get<T>(API.acc.report(kind), { params: reportParams(q) });
  }

  /** the report as an Excel file, downloaded */
  exportReport(kind: AccReportKind, q: AccReportQuery = {}): Observable<{ blob: Blob; filename: string }> {
    const qs = new URLSearchParams(reportParams({ ...q, format: 'xlsx' })).toString();
    return this.models.download(`${API.acc.report(kind)}?${qs}`, `${kind}.xlsx`);
  }

  dashboard(): Observable<AccDashboard> {
    return this.http.get<AccDashboard>(API.acc.dashboard);
  }

  /** the go-live step: the treasuries with what the books say */
  goLiveState(): Observable<AccGoLiveState> {
    return this.http.get<AccGoLiveState>(API.acc.goLive);
  }

  /** the go-live step: the real balances (each difference posts against «جاري المالك»), then the center is live */
  goLive(body: AccGoLiveRequest): Observable<AccSettings> {
    return this.http.post<AccSettings>(API.acc.goLive, body);
  }

  /** run the reconciliation now (stored; GET report('reconciliation') reads the stored one) */
  reconcile(): Observable<AccReconciliation> {
    return this.http.post<AccReconciliation>(API.acc.reconcile, null);
  }

  /* ACC-2 */

  vendors(): Observable<VendorSummary[]> {
    return this.http.get<VendorSummary[]>(API.acc.vendors);
  }

  vendorOpen(id: number): Observable<VendorOpenItems> {
    return this.http.get<VendorOpenItems>(API.acc.vendorOpen(id));
  }

  /** «تسوية الدفعات المقدمة»: the vendor's advances to its open bills, oldest first */
  vendorAllocate(id: number): Observable<VendorOpenItems> {
    return this.http.post<VendorOpenItems>(API.acc.vendorAllocate(id), null);
  }

  vendorBill(body: VendorBillRequest, key: string): Observable<VendorDocResponse> {
    return this.http.post<VendorDocResponse>(API.acc.vendorBills, body, keyed(key));
  }

  vendorBillOf(id: number): Observable<VendorBillDto> {
    return this.http.get<VendorBillDto>(API.acc.vendorBill(id));
  }

  voidVendorBill(id: number, reason: string): Observable<VendorDocResponse> {
    return this.http.post<VendorDocResponse>(API.acc.voidVendorBill(id), { reason });
  }

  vendorPayment(body: VendorPaymentRequest, key: string): Observable<VendorDocResponse> {
    return this.http.post<VendorDocResponse>(API.acc.vendorPayments, body, keyed(key));
  }

  vendorPaymentOf(id: number): Observable<VendorPaymentDto> {
    return this.http.get<VendorPaymentDto>(API.acc.vendorPayment(id));
  }

  voidVendorPayment(id: number, reason: string): Observable<VendorDocResponse> {
    return this.http.post<VendorDocResponse>(API.acc.voidVendorPayment(id), { reason });
  }

  periodLock(date?: string): Observable<PeriodLockState> {
    return this.http.get<PeriodLockState>(API.acc.periodLock, { params: date ? { date } : {} });
  }

  setPeriodLock(body: PeriodLockRequest): Observable<PeriodLockState> {
    return this.http.post<PeriodLockState>(API.acc.periodLock, body);
  }

  opening(): Observable<OpeningState> {
    return this.http.get<OpeningState>(API.acc.opening);
  }

  postOpening(body: OpeningRequest, key: string): Observable<OpeningResponse> {
    return this.http.post<OpeningResponse>(API.acc.opening, body, keyed(key));
  }
}

export { saveBlob };
