import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import {
  API,
  type PlatformSettingDto, type PlatformSettings, type SaasAdminInvoiceAction, type SaasAdminInvoiceActionRequest, type SaasAdminInvoiceActionResponse,
  type SaasAdminIssueInvoiceRequest, type SaasAdminIssueResponse, type SaasAdminOrderAction, type SaasAdminOrderActionRequest, type SaasAdminOrderActionResponse,
  type SaasAgingReport, type SaasBillingReadiness, type SaasInvoiceAdminDetail, type SaasOrderAdminDetail, type SaasReconciliationReport, type SaasRevenueReport,
} from '@ecms/shared';

/**
 * «فواتير الاشتراكات» endpoints of the console (API.platform.billing.*, B1; docs/BILLING.md §5). The lists are the engine
 * models `saas-invoice` / `saas-payment` (ModelApi); `id` is the ENGINE id (billing_invoices.id), never the uuid ref.
 * Reads need `saas-invoice:read`, actions and `issue` `saas-invoice:manage`, the readiness checklist `integrations:test`.
 * Cart payments (B4 / W2): an order's detail (`saas-order:read`) and its actions; `issue` answers an ORDER in cart mode;
 * the `billing.mode` switch is the billing setting's PUT (with `force` for cart → invoice while attempts are live).
 */
@Injectable({ providedIn: 'root' })
export class BillingApi {
  private http = inject(HttpClient);

  invoice(id: number): Observable<SaasInvoiceAdminDetail> {
    return this.http.get<SaasInvoiceAdminDetail>(API.platform.billing.invoice(id));
  }

  /** resync / cancel / credit / refresh-link / cancel-reference — every one needs a reason (platform_audit + the timeline) */
  action(id: number, action: SaasAdminInvoiceAction, body: SaasAdminInvoiceActionRequest): Observable<SaasAdminInvoiceActionResponse> {
    return this.http.post<SaasAdminInvoiceActionResponse>(API.platform.billing.invoiceAction(id, action), body);
  }

  /** «إصدار فاتورة» for a center (founding → paid, a reactivation, a manual invoice); cart mode answers the new ORDER */
  issue(tenantId: number, body: SaasAdminIssueInvoiceRequest): Observable<SaasAdminIssueResponse> {
    return this.http.post<SaasAdminIssueResponse>(API.platform.billing.issue(tenantId), body);
  }

  /** an order's detail: the Odoo mirror, the attempts (never card data), the mirror invoice, payments, events, ops */
  order(id: number): Observable<SaasOrderAdminDetail> {
    return this.http.get<SaasOrderAdminDetail>(API.platform.billing.order(id));
  }

  /** resync / cancel / reset-payment / apply-late-payment — every one needs a reason (audited) */
  orderAction(id: number, action: SaasAdminOrderAction, body: SaasAdminOrderActionRequest): Observable<SaasAdminOrderActionResponse> {
    return this.http.post<SaasAdminOrderActionResponse>(API.platform.billing.orderAction(id, action), body);
  }

  /** the `billing.mode` switch: the billing setting with its new mode (the rest as loaded); `force` cancels live attempts */
  switchMode(value: PlatformSettings['billing'], version: number, force = false): Observable<PlatformSettingDto<'billing'>> {
    return this.http.put<PlatformSettingDto<'billing'>>(API.platform.settings('billing'), { value, version, ...(force ? { force: true } : {}) });
  }

  revenue(from?: string | null, to?: string | null): Observable<SaasRevenueReport> {
    let params = new HttpParams();
    if (from) params = params.set('from', from);
    if (to) params = params.set('to', to);
    return this.http.get<SaasRevenueReport>(API.platform.billing.revenue, { params });
  }

  aging(asOf?: string | null): Observable<SaasAgingReport> {
    return this.http.get<SaasAgingReport>(API.platform.billing.aging, { params: asOf ? new HttpParams().set('asOf', asOf) : undefined });
  }

  reconciliation(days = 7): Observable<SaasReconciliationReport> {
    return this.http.get<SaasReconciliationReport>(API.platform.billing.reconciliation, { params: new HttpParams().set('days', String(days)) });
  }

  readiness(): Observable<SaasBillingReadiness> {
    return this.http.get<SaasBillingReadiness>(API.platform.billing.readiness);
  }
}
