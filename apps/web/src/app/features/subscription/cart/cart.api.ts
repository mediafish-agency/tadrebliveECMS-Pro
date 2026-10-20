import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  API,
  type SaasCardAddResponse, type SaasCardPayRequest, type SaasCenterBillingView, type SaasOrderView, type SaasPayStep, type SaasPeriod,
  type SaasSavedCardsResponse, type SaasWalletPayRequest,
} from '@ecms/shared';
import { resumeTarget, subscriptionTarget, type CartTarget } from './cart.view';

/**
 * The center's cart endpoints (API.saas.subscriptionOrders.*: center host, the owner, @BillingAccess — they answer in
 * the paywall too; every answer is no-store). Stateless: it keeps nothing of a request or an answer. No call carries
 * card data (v1.3, docs/PCI.md): a card is added on Fawry's plugin page (`addCard` answers its URL) and paid by its
 * saved token (`payCard`, `{tokenId}` only).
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

  /** A saved card, by its token (no CVV, 3DS on). Never retried here (a second press is the page's to refuse). */
  payCard(ref: string, body: SaasCardPayRequest): Promise<SaasPayStep> {
    return firstValueFrom(this.http.post<SaasPayStep>(API.saas.subscriptionOrders.payCard(ref), body));
  }

  /** «إضافة بطاقة جديدة»: Fawry's plugin page for this order (opened by the page as a top-level navigation). */
  addCard(ref: string): Promise<SaasCardAddResponse> {
    return firstValueFrom(this.http.post<SaasCardAddResponse>(API.saas.subscriptionOrders.addCard(ref), {}));
  }

  /** «إزالة»: the saved card archived (in Odoo only; Fawry keeps its token). */
  async deleteSavedCard(tokenId: number): Promise<void> {
    await firstValueFrom(this.http.delete<void>(API.saas.subscriptionOrders.deleteSavedCard(tokenId)));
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
