import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import {
  API,
  type AccOptions, type CashDocKind, type CashDocResponse, type CashVoucherData, type CurrentShift, type ExpenseRequest, type IncomeRequest,
  type ShiftCloseRequest, type ShiftDto, type ShiftOpenRequest, type ShiftReport, type TransferRequest,
} from '@ecms/shared';

/**
 * The reception screen's «الحسابات» endpoints (accounting.ts, API.acc.*): the user's cash shift «وردية الصندوق», the
 * «إيرادات ومصروفات أخرى» documents and their vouchers. The documents carry an Idempotency-Key (a retry over a slow link
 * records nothing twice).
 */
@Injectable({ providedIn: 'root' })
export class CashApi {
  private http = inject(HttpClient);

  currentShift(): Observable<CurrentShift> {
    return this.http.get<CurrentShift>(API.acc.currentShift);
  }

  openShift(req: ShiftOpenRequest): Observable<ShiftDto> {
    return this.http.post<ShiftDto>(API.acc.openShift, req);
  }

  closeShift(id: number, req: ShiftCloseRequest): Observable<ShiftReport> {
    return this.http.post<ShiftReport>(API.acc.closeShift(id), req);
  }

  shiftReport(id: number): Observable<ShiftReport> {
    return this.http.get<ShiftReport>(API.acc.shiftReport(id));
  }

  options(): Observable<AccOptions> {
    return this.http.get<AccOptions>(API.acc.options);
  }

  expense(req: ExpenseRequest, key: string): Observable<CashDocResponse> {
    return this.http.post<CashDocResponse>(API.acc.expenses, req, { headers: { 'Idempotency-Key': key } });
  }

  income(req: IncomeRequest, key: string): Observable<CashDocResponse> {
    return this.http.post<CashDocResponse>(API.acc.income, req, { headers: { 'Idempotency-Key': key } });
  }

  transfer(req: TransferRequest, key: string): Observable<CashDocResponse> {
    return this.http.post<CashDocResponse>(API.acc.transfers, req, { headers: { 'Idempotency-Key': key } });
  }

  /** An expense's photo or receipt (PNG / JPEG / WebP / PDF, ≤ 3 MB) → its id. */
  attach(file: File): Observable<{ id: number }> {
    const body = new FormData();
    body.append('file', file);
    return this.http.post<{ id: number }>(API.acc.attachments, body);
  }

  voucher(kind: CashDocKind, id: number): Observable<CashVoucherData> {
    return this.http.get<CashVoucherData>(API.acc.voucher(kind, id));
  }
}
