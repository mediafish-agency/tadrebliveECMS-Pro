import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  API,
  type SaasCardPayRequest, type SaasCenterBillingView, type SaasOrderView, type SaasPayStep, type SaasPeriod, type SaasSavedCardsResponse,
  type SaasWalletPayRequest,
} from '@ecms/shared';
import { resumeTarget, subscriptionTarget, type CartTarget } from './cart.view';

/**
 * The center's cart endpoints (API.saas.subscriptionOrders.*: center host, the owner, @BillingAccess — they answer in
 * the paywall too; every answer is no-store). Stateless: it keeps nothing of a request or an answer. `payCard` is the
 * ONE call that carries card data: the body goes straight to that request and nowhere else (docs/PCI.md §3 row 8).
 */
@Injectable({ providedIn: 'root' })
export class CartApi {
  private http = inject(HttpClient);

  /** «الاستمرار إلى الدفع»: offer + create_order (run now). */
  create(period: SaasPeriod): Promise<SaasOrderView> {
    return firstValueFrom(this.http.post<SaasOrderView>(API.saas.subscriptionOrders.create, { period }));
  }

  order(ref: string): Promise<SaasOrderView> {
    return firstValueFrom(this.http.get<SaasOrderView>(API.saas.subscriptionOrders.order(ref)));
  }

  /** Poll + apply (a live pull at most every 10 s per order); `display` answers a live wallet-QR / myFawry display again. */
  poll(ref: string, display = false): Promise<SaasOrderView> {
    const url = API.saas.subscriptionOrders.poll(ref) + (display ? '?display=1' : '');
    return firstValueFrom(this.http.post<SaasOrderView>(url, {}));
  }

  /** «البدء من جديد»: reset_payment (Fawry cancels the live attempt first), run now. */
  reset(ref: string): Promise<SaasOrderView> {
    return firstValueFrom(this.http.post<SaasOrderView>(API.saas.subscriptionOrders.reset(ref), {}));
  }

  savedCards(ref: string): Promise<SaasSavedCardsResponse> {
    return firstValueFrom(this.http.get<SaasSavedCardsResponse>(API.saas.subscriptionOrders.savedCards(ref)));
  }

  /** The card: a new one or a saved one + CVV. Never retried here (a second press is the page's to refuse). */
  payCard(ref: string, body: SaasCardPayRequest): Promise<SaasPayStep> {
    return firstValueFrom(this.http.post<SaasPayStep>(API.saas.subscriptionOrders.payCard(ref), body));
  }

  payReference(ref: string): Promise<SaasPayStep> {
    return firstValueFrom(this.http.post<SaasPayStep>(API.saas.subscriptionOrders.payReference(ref), {}));
  }

  payWallet(ref: string, body: SaasWalletPayRequest): Promise<SaasPayStep> {
    return firstValueFrom(this.http.post<SaasPayStep>(API.saas.subscriptionOrders.payWallet(ref), body));
  }

  payMyfawry(ref: string): Promise<SaasPayStep> {
    return firstValueFrom(this.http.post<SaasPayStep>(API.saas.subscriptionOrders.payMyfawry(ref), {}));
  }

  /**
   * The banner's «الدفع الآن»: the open order's page in cart mode (where it stands: the method list, a live attempt's
   * page, the CVV of a saved card), else «اشتراك المركز». Any failure → «اشتراك المركز» (it shows the rest).
   */
  async openOrderTarget(): Promise<CartTarget> {
    try {
      const b = await firstValueFrom(this.http.get<SaasCenterBillingView>(API.saas.subscriptionBilling.view));
      return b.mode === 'cart' && b.openOrder ? resumeTarget(b.openOrder) : subscriptionTarget();
    } catch {
      return subscriptionTarget();
    }
  }
}
