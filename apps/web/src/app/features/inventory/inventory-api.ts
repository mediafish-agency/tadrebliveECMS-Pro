import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import {
  API,
  type BookSlipData, type CheckoutRequest, type CheckoutResponse, type CountCreateRequest, type CountLinesRequest, type DeliverRequest,
  type GoodsReceiptRequest, type GoodsReceiptResponse, type InvCountDto, type InvOrderDto, type InvReport, type InvReportKind, type ItemStockCard,
  type LabelItem, type PosBookItem, type PosBooksCard, type PreOrderRequest, type ReturnRequest, type ReturnResponse, type StockAdjustRequest,
  type StudentBooks,
} from '@ecms/shared';

const keyed = (key: string) => ({ headers: { 'Idempotency-Key': key } });

/**
 * «الكتب والمذكرات» (inventory.ts, API.inventory.*). The money writes (checkout, «تسليم», «إرجاع») carry an Idempotency-Key
 * the caller keeps until the answer arrives (a retry can never take or give money twice).
 */
@Injectable({ providedIn: 'root' })
export class InventoryApi {
  private http = inject(HttpClient);

  /* ---------- the reception ---------- */

  catalog(q: { q?: string; barcode?: string }): Observable<PosBookItem[]> {
    const params: Record<string, string> = {};
    if (q.q) params['q'] = q.q;
    if (q.barcode) params['barcode'] = q.barcode;
    return this.http.get<PosBookItem[]>(API.inventory.posCatalog, { params });
  }

  posStudent(studentId: number): Observable<PosBooksCard> {
    return this.http.get<PosBooksCard>(API.inventory.posStudent(studentId));
  }

  checkout(body: CheckoutRequest, idempotencyKey: string): Observable<CheckoutResponse> {
    return this.http.post<CheckoutResponse>(API.inventory.checkout, body, keyed(idempotencyKey));
  }

  /* ---------- orders ---------- */

  preOrder(body: PreOrderRequest): Observable<InvOrderDto> {
    return this.http.post<InvOrderDto>(API.inventory.orders, body);
  }

  order(id: number): Observable<InvOrderDto> {
    return this.http.get<InvOrderDto>(API.inventory.order(id));
  }

  deliver(id: number, body: DeliverRequest, idempotencyKey: string): Observable<CheckoutResponse> {
    return this.http.post<CheckoutResponse>(API.inventory.deliver(id), body, keyed(idempotencyKey));
  }

  cancel(id: number, reason: string): Observable<InvOrderDto> {
    return this.http.post<InvOrderDto>(API.inventory.cancel(id), { reason });
  }

  returnLines(id: number, body: ReturnRequest, idempotencyKey: string): Observable<ReturnResponse> {
    return this.http.post<ReturnResponse>(API.inventory.returnOrder(id), body, keyed(idempotencyKey));
  }

  /** the hand-over slip or the walk-in sale; `cashSaleId` a walk-in return */
  slip(orderId: number, cashSaleId?: number | null): Observable<BookSlipData> {
    return this.http.get<BookSlipData>(API.inventory.slip(orderId), cashSaleId ? { params: { cashSaleId: String(cashSaleId) } } : {});
  }

  studentBooks(studentId: number): Observable<StudentBooks> {
    return this.http.get<StudentBooks>(API.inventory.studentBooks(studentId));
  }

  /* ---------- stock ---------- */

  receive(body: GoodsReceiptRequest): Observable<GoodsReceiptResponse> {
    return this.http.post<GoodsReceiptResponse>(API.inventory.receipts, body);
  }

  adjust(body: StockAdjustRequest): Observable<ItemStockCard> {
    return this.http.post<ItemStockCard>(API.inventory.adjust, body);
  }

  createCount(body: CountCreateRequest): Observable<InvCountDto> {
    return this.http.post<InvCountDto>(API.inventory.counts, body);
  }

  count(id: number): Observable<InvCountDto> {
    return this.http.get<InvCountDto>(API.inventory.count(id));
  }

  saveCount(id: number, body: CountLinesRequest): Observable<InvCountDto> {
    return this.http.put<InvCountDto>(API.inventory.count(id), body);
  }

  postCount(id: number): Observable<InvCountDto> {
    return this.http.post<InvCountDto>(API.inventory.postCount(id), null);
  }

  cancelCount(id: number): Observable<InvCountDto> {
    return this.http.post<InvCountDto>(API.inventory.cancelCount(id), null);
  }

  itemCard(itemId: number): Observable<ItemStockCard> {
    return this.http.get<ItemStockCard>(API.inventory.itemCard(itemId));
  }

  labels(ids: readonly number[]): Observable<LabelItem[]> {
    return this.http.get<LabelItem[]>(API.inventory.labels, { params: { ids: ids.join(',') } });
  }

  report(kind: InvReportKind, period: { from?: string | null; to?: string | null } = {}): Observable<InvReport> {
    const params: Record<string, string> = {};
    if (period.from) params['from'] = period.from;
    if (period.to) params['to'] = period.to;
    return this.http.get<InvReport>(API.inventory.report(kind), { params });
  }
}
