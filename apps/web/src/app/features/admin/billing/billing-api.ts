import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import {
  API,
  type SaasAdminInvoiceAction, type SaasAdminInvoiceActionRequest, type SaasAdminInvoiceActionResponse, type SaasAdminIssueInvoiceRequest, type SaasAgingReport,
  type SaasBillingReadiness, type SaasInvoiceAdminDetail, type SaasReconciliationReport, type SaasRevenueReport,
} from '@ecms/shared';

/**
 * «فواتير الاشتراكات» endpoints of the console (API.platform.billing.*, B1; docs/BILLING.md §5). The lists are the engine
 * models `saas-invoice` / `saas-payment` (ModelApi); `id` is the ENGINE id (billing_invoices.id), never the uuid ref.
 * Reads need `saas-invoice:read`, actions and `issue` `saas-invoice:manage`, the readiness checklist `integrations:test`.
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

  /** «إصدار فاتورة» for a center (founding → paid, a reactivation, a manual invoice) */
  issue(tenantId: number, body: SaasAdminIssueInvoiceRequest): Observable<SaasAdminInvoiceActionResponse> {
    return this.http.post<SaasAdminInvoiceActionResponse>(API.platform.billing.issue(tenantId), body);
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
