import { HttpClient } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  API,
  type CenterSubscriptionView, type SaasBillingDetails, type SaasBillingDetailsRequest, type SaasCancelReferenceResponse, type SaasCancelSubscriptionRequest,
  type SaasCenterBillingView, type SaasChangeQuote, type SaasChangeRequest, type SaasCheckoutRequest, type SaasCheckoutResponse, type SaasCreateOrderRequest,
  type SaasInvoiceDto, type SaasInvoiceRefreshResponse, type SaasOrderView, type SaasPayResponse, type SaasPeriod, type SaasRenewalChoiceRequest,
} from '@ecms/shared';

export type BillingLoad = 'idle' | 'loading' | 'ready' | 'failed';
/** One billing action runs at a time on the page (no double submit: a second press while one runs is ignored). */
export type BillingAction = 'details' | 'checkout' | 'pay' | 'refresh' | 'cancelReference' | 'cancel' | 'keep' | 'reset' | 'change' | 'renewal';

/** Phase 10: what the checkout chose besides the period (absent = the plan in force, no packs — Phase 9's request). */
export interface CheckoutChoice {
  planCode?: string;
  /** the WHOLE pack quantities (cart mode with order lines only) */
  addons?: Record<string, number>;
}

/**
 * The billing part of «اشتراك المركز» (API.saas.subscriptionBilling.*, center host, the owner; every route
 * @BillingAccess, so it works in the paywall too). Provided by the page (one per page view, not root): the shell's
 * banner never needs it. Every write goes through `run()`, which refuses a second action while one is in flight.
 */
@Injectable()
export class CenterBillingStore {
  private http = inject(HttpClient);

  readonly view = signal<SaasCenterBillingView | null>(null);
  readonly load = signal<BillingLoad>('idle');
  readonly busy = signal<BillingAction | null>(null);
  private loading: Promise<void> | null = null;

  /** GET the billing view (single-flight). */
  reload(): Promise<void> {
    if (this.loading) return this.loading;
    if (!this.view()) this.load.set('loading');
    this.loading = (async () => {
      try {
        this.view.set(await firstValueFrom(this.http.get<SaasCenterBillingView>(API.saas.subscriptionBilling.view)));
        this.load.set('ready');
      } catch {
        // keep what is shown; only an empty page says it failed
        if (!this.view()) this.load.set('failed');
      } finally {
        this.loading = null;
      }
    })();
    return this.loading;
  }

  /**
   * Runs one action unless another one is running (then resolves `undefined` without calling it). Errors are thrown to
   * the caller (the page turns them into its own words).
   */
  async run<T>(action: BillingAction, fn: () => Promise<T>): Promise<T | undefined> {
    if (this.busy()) return undefined;
    this.busy.set(action);
    try {
      return await fn();
    } finally {
      this.busy.set(null);
    }
  }

  saveDetails(req: SaasBillingDetailsRequest): Promise<SaasBillingDetails> {
    return firstValueFrom(this.http.put<SaasBillingDetails>(API.saas.subscriptionBilling.details, req)).then((d) => {
      const v = this.view();
      if (v) this.view.set({ ...v, details: d, checkout: v.checkout.blockedBy === 'details_required' ? { ...v.checkout, available: true, blockedBy: null } : v.checkout });
      return d;
    });
  }

  /** Invoice mode «الاشتراك الآن» (Phase 10: with the chosen plan; packs are cart mode only). */
  checkout(period: SaasPeriod, choice: Pick<CheckoutChoice, 'planCode'> = {}): Promise<SaasCheckoutResponse> {
    const body: SaasCheckoutRequest = { period, ...(choice.planCode ? { planCode: choice.planCode } : {}) };
    return firstValueFrom(this.http.post<SaasCheckoutResponse>(API.saas.subscriptionBilling.checkout, body)).then((r) => {
      this.patchInvoice(r.invoice);
      return r;
    });
  }

  /**
   * Cart mode «الاستمرار إلى الدفع» (POST API.saas.subscriptionOrders.create): the order for the period (offer +
   * create_order, run now); the page then opens its method list. The view's open order follows at once.
   */
  createOrder(period: SaasPeriod, choice: CheckoutChoice = {}): Promise<SaasOrderView> {
    const body: SaasCreateOrderRequest = { period, ...(choice.planCode ? { planCode: choice.planCode } : {}), ...(choice.addons ? { addons: choice.addons } : {}) };
    return firstValueFrom(this.http.post<SaasOrderView>(API.saas.subscriptionOrders.create, body)).then((r) => {
      const v = this.view();
      if (v) this.view.set({ ...v, openOrder: r.order });
      return r;
    });
  }

  /** «تغيير طريقة الدفع» on the open order: reset_payment (Fawry cancels the live attempt first), run now. */
  resetOrder(ref: string): Promise<SaasOrderView> {
    return firstValueFrom(this.http.post<SaasOrderView>(API.saas.subscriptionOrders.reset(ref), {})).then((r) => {
      const v = this.view();
      if (v) this.view.set({ ...v, openOrder: r.order });
      return r;
    });
  }

  pay(ref: string): Promise<SaasPayResponse> {
    return firstValueFrom(this.http.post<SaasPayResponse>(API.saas.subscriptionBilling.pay(ref), {}));
  }

  refresh(ref: string): Promise<SaasInvoiceRefreshResponse> {
    return firstValueFrom(this.http.post<SaasInvoiceRefreshResponse>(API.saas.subscriptionBilling.refresh(ref), {})).then((r) => {
      this.patchInvoice(r.invoice);
      return r;
    });
  }

  cancelReference(ref: string): Promise<SaasCancelReferenceResponse> {
    return firstValueFrom(this.http.post<SaasCancelReferenceResponse>(API.saas.subscriptionBilling.cancelReference(ref), {})).then((r) => {
      this.patchInvoice(r.invoice);
      return r;
    });
  }

  /** Phase 10 «ترقية الباقة / زيادة المساحة»: the prorated price of a change now (stores nothing). */
  quoteChange(req: SaasChangeRequest): Promise<SaasChangeQuote> {
    return firstValueFrom(this.http.post<SaasChangeQuote>(API.saas.subscriptionOrders.changeQuote, req));
  }

  /**
   * Phase 10: the `change` order of the quote the owner saw (`expectedGross`; 409 change_quote_changed with the fresh
   * quote otherwise). The view's open order follows at once (a voided renewal comes back after the payment).
   */
  change(req: SaasChangeRequest): Promise<SaasOrderView> {
    return firstValueFrom(this.http.post<SaasOrderView>(API.saas.subscriptionOrders.change, req)).then((r) => {
      const v = this.view();
      if (v && r?.order) this.view.set({ ...v, openOrder: r.order });
      return r;
    });
  }

  /** Phase 10 «تغيير الباقة عند التجديد»: the plan, period and packs of the next renewal (answers the subscription view). */
  saveRenewal(req: SaasRenewalChoiceRequest): Promise<CenterSubscriptionView> {
    return firstValueFrom(this.http.put<CenterSubscriptionView>(API.saas.subscriptionBilling.renewal, req));
  }

  /** «إلغاء الاشتراك» at the period end / «الإبقاء على الاشتراك» (B3; answers the subscription view). */
  cancel(req: SaasCancelSubscriptionRequest): Promise<CenterSubscriptionView> {
    return firstValueFrom(this.http.post<CenterSubscriptionView>(API.saas.subscriptionBilling.cancel, req));
  }

  /** An invoice the API answered: it replaces the shown one (open invoice and history) at once; reload() settles the rest. */
  patchInvoice(inv: SaasInvoiceDto): void {
    const v = this.view();
    if (!v) return;
    const isOpen = inv.state === 'open' || inv.state === 'pending';
    const known = v.invoices.some((i) => i.ref === inv.ref);
    const invoices = known ? v.invoices.map((i) => (i.ref === inv.ref ? inv : i)) : [inv, ...v.invoices];
    const openInvoice = isOpen ? inv : v.openInvoice?.ref === inv.ref ? null : v.openInvoice;
    this.view.set({ ...v, invoices, openInvoice });
  }
}
