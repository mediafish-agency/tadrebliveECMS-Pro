import { APP_BASE_HREF } from '@angular/common';
import { DOCUMENT, DestroyRef, Injectable, Injector, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  SAAS_STORAGE_ADDON,
  type ApiError, type CenterSubscriptionView, type SaasCenterBillingView, type SaasInvoiceDto, type SaasInvoiceRefreshResponse, type SaasLineDto, type SaasOrderDto,
  type SaasOrderView, type SaasPeriod,
} from '@ecms/shared';
import { AppContext } from '../../core/context/app-context';
import { ConfirmService } from '../../core/feedback/confirm.dialog';
import { Toast } from '../../core/feedback/toast.service';
import { I18nService } from '@ecms/client/i18n/i18n.service';
import { EcmsDialogs } from '../../core/ui/dialogs';
import type { BillingDetailsForm } from './billing-details.form';
import { CenterBillingStore, type CheckoutChoice } from './billing.store';
import { billingErrorText, isPayUrl } from './billing.view';
import { CancelSubscriptionDialog, type CancelSubscriptionData } from './cancel-subscription.dialog';
import { CenterSubscriptionStore } from './subscription.store';
import { attemptLive, checkoutTarget, resumeTarget, type CartTarget } from './cart/cart.view';
import { orderPacks, type ChangeKind } from './plans.view';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The owner's billing actions on «اشتراك المركز» (provided by the page, so one set per page view). Every write goes
 * through CenterBillingStore.run(): one action at a time, a second press is ignored (no double checkout or payment).
 * The pay page is ALWAYS a top-level navigation (`location.assign`) — never an iframe, never a new window: Odoo's page
 * refuses to be framed and comes back to `return_url` (`/subscription?inv=<ref>`).
 */
@Injectable()
export class SubscriptionActions {
  private billing = inject(CenterBillingStore);
  private subscription = inject(CenterSubscriptionStore);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private router = inject(Router);
  private ctx = inject(AppContext);
  private confirm = inject(ConfirmService);
  private dialogs = inject(EcmsDialogs);
  private injector = inject(Injector);
  private doc = inject(DOCUMENT);
  private destroyRef = inject(DestroyRef);
  private base = inject(APP_BASE_HREF, { optional: true }) ?? '/';

  /** the page is on its way to the pay page: every button stays disabled until it unloads */
  readonly leaving = signal(false);
  private leavingTimer: ReturnType<typeof setTimeout> | null = null;
  /** a payment was just confirmed on this page view (the success notice) */
  readonly paidNow = signal<SaasInvoiceDto | null>(null);
  /** the boot still says `billing_only` after a payment that lifted the lock (the «الدخول إلى المركز» fallback) */
  readonly stuckOnPaywall = signal(false);

  constructor() {
    // «رجوع» from the pay page may restore this page from the back/forward cache with `leaving` still set: wake it up
    const win = this.doc.defaultView;
    const onShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      this.stopLeaving();
      void this.billing.reload();
    };
    win?.addEventListener('pageshow', onShow);
    this.destroyRef.onDestroy(() => {
      win?.removeEventListener('pageshow', onShow);
      this.stopLeaving();
    });
  }

  private stopLeaving(): void {
    if (this.leavingTimer) clearTimeout(this.leavingTimer);
    this.leavingTimer = null;
    this.leaving.set(false);
  }

  /** «حفظ» of «بيانات الفاتورة». */
  async saveDetails(form: BillingDetailsForm): Promise<void> {
    const req = form.request();
    if (!req) return;
    await this.billing.run('details', async () => {
      try {
        await this.billing.saveDetails(req);
        form.saved();
        this.toast.success(this.i18n.t('subscription.details.saved'));
      } catch (e) {
        this.detailsFailed(e, form);
      }
    });
  }

  /**
   * «الاشتراك الآن»: the details first when the form is open (one press saves them and checks out), then the checkout,
   * then the pay page. Another period than the open invoice's re-issues it (B1 voids the old one: `plan_change`).
   */
  async subscribe(period: SaasPeriod, form: BillingDetailsForm | null, opts: { replaces?: SaasInvoiceDto | null; planCode?: string } = {}): Promise<void> {
    if (this.leaving()) return;
    const req = form?.needsSave() ? form.request() : null;
    if (form?.needsSave() && !req) return;
    if (opts.replaces && opts.replaces.period !== period) {
      const ok = await this.confirm.ask({
        title: this.i18n.t('subscription.change.title'),
        message: this.i18n.t('subscription.change.message', { period: this.i18n.t(`subscription.periods.${period}`) }),
        confirmText: this.i18n.t('subscription.change.confirm'), icon: 'repeat',
      });
      if (!ok) return;
    }
    await this.billing.run('checkout', async () => {
      if (req && form) {
        try {
          await this.billing.saveDetails(req);
          form.saved();
        } catch (e) {
          this.detailsFailed(e, form);
          return;
        }
      }
      try {
        const r = await this.billing.checkout(period, { planCode: opts.planCode });
        if (r.payUrl) this.goToPay(r.payUrl);
        else {
          // a dry run, or create_invoice still in doubt: the invoice shows; «الدفع الآن» once Odoo answered
          this.toast.info(this.i18n.t('subscription.invoice.issuing'));
          void this.billing.reload();
        }
      } catch (e) {
        this.failed(e);
      }
    });
  }

  /**
   * Cart mode «الاستمرار إلى الدفع»: the details first when the form is open (one press saves them), then the order for
   * the period (POST orders, run now), then its method list `/subscription/checkout/<ref>` — inside ECMS, never Odoo.
   * Another period than the open order's (`replaces`) asks first: the API cancels that order and creates the new one.
   */
  async continueToPayment(
    period: SaasPeriod, form: BillingDetailsForm | null,
    opts: { replaces?: (Pick<SaasOrderDto, 'period'> & { planCode?: string; lines?: SaasLineDto[] }) | null; choice?: CheckoutChoice } = {},
  ): Promise<void> {
    const req = form?.needsSave() ? form.request() : null;
    if (form?.needsSave() && !req) return;
    const choice = opts.choice ?? {};
    // another period (Phase 10: or plan, or packs) than the open order's: the API cancels that order (plan_change) and creates a new one
    const r0 = opts.replaces;
    const otherChoice = !!r0 && ((!!choice.planCode && !!r0.planCode && choice.planCode !== r0.planCode)
      || (!!choice.addons && orderPacks(r0.lines) !== null && (choice.addons[SAAS_STORAGE_ADDON] ?? 0) !== orderPacks(r0.lines)));
    if (r0 && (r0.period !== period || otherChoice)) {
      const ok = await this.confirm.ask({
        title: this.i18n.t('subscription.change.title'),
        message: r0.period === period
          ? this.i18n.t('subscription.plans.checkout.replaceMessage')
          : this.i18n.t('subscription.cart.change.message', { period: this.i18n.t(`subscription.periods.${period}`) }),
        confirmText: this.i18n.t('subscription.change.confirm'), icon: 'repeat',
      });
      if (!ok) return;
    }
    await this.billing.run('checkout', async () => {
      if (req && form) {
        try {
          await this.billing.saveDetails(req);
          form.saved();
        } catch (e) {
          this.detailsFailed(e, form);
          return;
        }
      }
      try {
        const r = await this.billing.createOrder(period, choice);
        await this.go(r.order.state === 'draft' || r.order.state === 'awaiting_payment' ? checkoutTarget(r.order.ref) : resumeTarget(r.order));
      } catch (e) {
        this.failed(e);
      }
    });
  }

  /**
   * Phase 10 «ترقية إلى باقة التعلّم» / «زيادة المساحة»: the change dialog (the prorated quote with its lines and dates,
   * then «تأكيد والدفع» → the `change` order) and, once ordered, its method list — the usual cart pages pay it.
   */
  async openChange(kind: ChangeKind, view: CenterSubscriptionView, billing: SaasCenterBillingView, o: { morePacks?: boolean } = {}): Promise<void> {
    if (this.billing.busy()) return;
    const { ChangeDialog } = await import('./change.dialog');
    const res = await this.dialogs.open<SaasOrderView | { applied: true } | { renewal: true }, { view: CenterSubscriptionView; billing: SaasCenterBillingView; kind: ChangeKind; morePacks?: boolean }>(ChangeDialog, {
      label: this.i18n.t(kind === 'upgrade' ? 'subscription.plans.change.titleUpgrade' : 'subscription.plans.change.titleStorage'),
      size: 'm', data: { view, billing, kind, ...(o.morePacks ? { morePacks: true } : {}) }, injector: this.injector, destroyRef: this.destroyRef,
    });
    if (!res) return;
    // nothing to charge for the days left: the renewal choice instead
    if ('renewal' in res) {
      await this.openRenewal(view, billing);
      return;
    }
    if ('order' in res && res.order?.ref) {
      await this.go(res.order.state === 'draft' || res.order.state === 'awaiting_payment' ? checkoutTarget(res.order.ref) : resumeTarget(res.order));
      return;
    }
    // a zero total applies without an order (equal prices): the plan state follows
    this.toast.success(this.i18n.t('subscription.plans.change.applied'));
    void this.subscription.reload();
    void this.billing.reload();
  }

  /** Phase 10 «تغيير الباقة عند التجديد»: the renewal's plan, period and packs (PUT renewal); the page follows the answer. */
  async openRenewal(view: CenterSubscriptionView, billing: SaasCenterBillingView): Promise<void> {
    if (this.billing.busy()) return;
    const { RenewalDialog } = await import('./renewal.dialog');
    const res = await this.dialogs.open<CenterSubscriptionView, { view: CenterSubscriptionView; billing: SaasCenterBillingView }>(RenewalDialog, {
      label: this.i18n.t('subscription.plans.renewal.title'), size: 'm', data: { view, billing }, injector: this.injector, destroyRef: this.destroyRef,
    });
    if (!res) return;
    this.subscription.set(res);
    this.toast.success(this.i18n.t('subscription.plans.renewal.saved'));
    // an unpaid renewal of other lines was voided and re-offered
    void this.billing.reload();
  }

  /** «متابعة» on the open order: the page that picks it up where it stands. */
  resumeOrder(order: SaasOrderDto): Promise<boolean> {
    return this.go(resumeTarget(order));
  }

  /**
   * «تغيير طريقة الدفع» on the open order: with a live attempt it asks first (a reference already paid at an outlet, a
   * payment approved a moment ago, must not be thrown away) and resets it (Fawry cancels it first); then the method list.
   */
  async changeMethod(order: SaasOrderDto): Promise<void> {
    if (!attemptLive(order)) {
      await this.go(checkoutTarget(order.ref));
      return;
    }
    const ok = await this.confirm.ask({
      title: this.i18n.t('subscription.cart.startOver.title'),
      message: this.i18n.t(order.attempt?.method === 'pay_at_fawry' ? 'subscription.cart.startOver.reference' : 'subscription.cart.startOver.attempt'),
      confirmText: this.i18n.t('subscription.cart.startOver.confirm'),
      cancelText: this.i18n.t('subscription.cart.startOver.keep'),
      icon: 'rotate-ccw',
      confirmTestId: 'cart-start-over-confirm',
    });
    if (!ok) return;
    await this.billing.run('reset', async () => {
      try {
        const r = await this.billing.resetOrder(order.ref);
        if (r.order.state === 'paid') {
          await this.go(resumeTarget(r.order));
          return;
        }
        if (r.order.paymentInProgress) {
          this.toast.info(this.i18n.t('subscription.cart.startOver.pending'));
          return;
        }
        await this.go(checkoutTarget(r.order.ref));
      } catch (e) {
        this.failed(e);
      }
    });
  }

  private go(t: CartTarget): Promise<boolean> {
    return this.router.navigate(t.commands, { queryParams: t.queryParams });
  }

  /** «الدفع الآن» on the open invoice: a fresh pay link, then the pay page. */
  async pay(inv: SaasInvoiceDto): Promise<void> {
    if (this.leaving()) return;
    await this.billing.run('pay', async () => {
      try {
        const r = await this.billing.pay(inv.ref);
        this.goToPay(r.payUrl);
      } catch (e) {
        this.failed(e);
      }
    });
  }

  /** «تحديث حالة الدفع»: a pull now; a payment that landed meanwhile completes as on the return page. */
  async refresh(inv: SaasInvoiceDto): Promise<void> {
    await this.billing.run('refresh', async () => {
      try {
        const r = await this.billing.refresh(inv.ref);
        if (r.invoice.state === 'paid') await this.paid(r);
        else {
          this.subscription.set(r.subscription);
          this.toast.info(this.i18n.t(r.invoice.pendingReference ? 'subscription.reference.stillPending' : 'subscription.invoice.notYet'));
        }
      } catch (e) {
        this.failed(e);
      }
    });
  }

  /**
   * «إلغاء الرقم المرجعي والدفع بالبطاقة»: asks first (a reference already paid at a Fawry outlet must not be
   * cancelled), cancels it (cancel_pending_reference), then opens the pay page for the card.
   */
  async cancelReference(inv: SaasInvoiceDto): Promise<void> {
    if (this.leaving()) return;
    const ok = await this.confirm.ask({
      title: this.i18n.t('subscription.reference.confirmTitle'),
      message: this.i18n.t('subscription.reference.confirmMessage'),
      confirmText: this.i18n.t('subscription.reference.confirmOk'), icon: 'ticket-x',
    });
    if (!ok) return;
    await this.billing.run('cancelReference', async () => {
      let after: SaasInvoiceDto;
      try {
        after = (await this.billing.cancelReference(inv.ref)).invoice;
      } catch (e) {
        this.failed(e);
        return;
      }
      if (after.state !== 'open' || after.pendingReference) {
        this.toast.info(this.i18n.t('subscription.reference.cancelPending'));
        return;
      }
      this.toast.success(this.i18n.t('subscription.reference.cancelled'));
      try {
        this.goToPay((await this.billing.pay(after.ref)).payUrl);
      } catch (e) {
        // the reference is gone; «الدفع الآن» is there to try again
        this.failed(e);
      }
    });
  }

  /** «إلغاء الاشتراك» at the period end (B3): the reason is optional feedback. */
  async cancelSubscription(periodEnd: string | null): Promise<void> {
    const res = await this.dialogs.open<{ reason: string | null }, CancelSubscriptionData>(CancelSubscriptionDialog, {
      label: this.i18n.t('subscription.cancel.title'), size: 's', data: { periodEnd }, destroyRef: this.destroyRef,
    });
    if (!res) return;
    await this.billing.run('cancel', async () => {
      try {
        this.subscription.set(await this.billing.cancel({ cancel: true, reason: res.reason }));
        this.toast.success(this.i18n.t('subscription.cancel.done'));
        void this.billing.reload();
      } catch (e) {
        this.failed(e);
      }
    });
  }

  /** «الإبقاء على الاشتراك»: withdraws the cancellation (the renewal is issued again by the lifecycle). */
  async keep(): Promise<void> {
    await this.billing.run('keep', async () => {
      try {
        this.subscription.set(await this.billing.cancel({ cancel: false }));
        this.toast.success(this.i18n.t('subscription.cancel.kept'));
        void this.billing.reload();
      } catch (e) {
        this.failed(e);
      }
    });
  }

  /**
   * A confirmed payment (the return page or «تحديث حالة الدفع»): the banner and the page follow the answer at once,
   * the boot is read again (the access may widen: read_only → full, billing_only → full) and, when the payment lifted
   * the lock, the app leaves the paywall for the home page.
   */
  async paid(r: SaasInvoiceRefreshResponse): Promise<void> {
    this.subscription.set(r.subscription);
    this.paidNow.set(r.invoice);
    void this.billing.reload();
    if ((await this.settle(r.subscription)) !== 'stay') return;
    // the return URL's ?inv= is done with (a reload would only say «paid» again)
    void this.router.navigate([], { queryParams: { inv: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  /**
   * After any confirmed payment (an invoice's return page, a cart order's result page): the boot is read again (the
   * access may widen: read_only → full, billing_only → full) and, when the payment lifted the lock, the app leaves the
   * paywall for the home page. `sub` = the subscription as the API answered after the payment (null: unknown).
   * Answers `left` (the paywall was left), `stuck` (still billing_only: «الدخول إلى المركز») or `stay` (no paywall).
   */
  async settle(sub: CenterSubscriptionView | null): Promise<'left' | 'stuck' | 'stay'> {
    const wasPaywall = this.ctx.access() === 'billing_only';
    const { SubscriptionAccess } = await import('../../core/api/subscription-access');
    const access = this.injector.get(SubscriptionAccess);
    await access.reloadBoot();
    // the boot may have been read a moment before the lifecycle widened the access: ask again a couple of times
    for (const wait of [1_000, 2_500]) {
      if (this.ctx.access() !== 'billing_only' || sub?.access === 'billing_only') break;
      await sleep(wait);
      await this.ctx.load().catch(() => undefined);
    }
    if (!wasPaywall) return 'stay';
    if (this.ctx.access() !== 'billing_only') {
      this.toast.success(this.i18n.t('subscription.confirm.reopened'));
      await this.router.navigateByUrl('/', { replaceUrl: true });
      return 'left';
    }
    this.stuckOnPaywall.set(true);
    return 'stuck';
  }

  /** The paywall fallback: a full load of the app at its root. */
  enterCenter(): void {
    this.doc.location.assign(this.base === '/' ? '/' : `${this.base.replace(/\/+$/, '')}/`);
  }

  /** The pay page, as a top-level navigation of this tab. */
  private goToPay(url: string): void {
    if (!isPayUrl(url)) {
      this.toast.error({ message: this.i18n.t('subscription.errors.billing_unavailable') });
      return;
    }
    this.leaving.set(true);
    // a navigation that never happens (blocked, cancelled) must not leave the page frozen
    this.leavingTimer = setTimeout(() => this.stopLeaving(), 20_000);
    this.doc.location.assign(url);
  }

  /** A refusal → the page's words (or the API's message); a stale page reloads its data. */
  failed(e: unknown): void {
    const t = billingErrorText(e);
    if (t) this.toast.error({ message: this.i18n.t(t.key) });
    else this.toast.error(e, 'subscription.errors.generic');
    if (t?.reload) {
      void this.billing.reload();
      void this.subscription.reload();
    }
  }

  private detailsFailed(e: unknown, form: BillingDetailsForm): void {
    const body = (e as { error?: Partial<ApiError> & { issues?: { path: string }[] } } | null)?.error;
    if (body?.code === 'validation' && Array.isArray(body.issues)) form.markServerErrors(body.issues.map((i) => i.path));
    this.failed(e);
  }
}
