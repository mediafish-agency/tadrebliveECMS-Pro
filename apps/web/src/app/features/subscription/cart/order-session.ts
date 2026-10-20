import { DOCUMENT, DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import type { HttpErrorResponse } from '@angular/common/http';
import type { SaasOrderView } from '@ecms/shared';
import { ConfirmService } from '../../../core/feedback/confirm.dialog';
import { Toast } from '../../../core/feedback/toast.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { CartApi } from './cart.api';
import {
  cartErrorText, checkoutTarget, orderOutcome, resultTarget, subscriptionTarget,
  type CartErrorText, type CartTarget, type OrderOutcome,
} from './cart.view';
import { OrderPoller, type PollSchedule, type PollerState } from './order-poller';

export type OrderLoad = 'loading' | 'ready' | 'missing' | 'failed';
/** One order action at a time on a page (a second press while one runs is ignored: no double payment). */
export type OrderAction = 'create' | 'pay' | 'reset' | 'refresh' | 'cards';

/**
 * One order on one payment page (provided by each cart page): its view (GET / poll / reset answers — never card data),
 * the poller, «البدء من جديد» with its confirm, and the refusals in the page's words. Card values never come here:
 * the card page keeps them in its own signals and hands the request straight to CartApi.payCard.
 */
@Injectable()
export class OrderSession {
  private api = inject(CartApi);
  private router = inject(Router);
  private toast = inject(Toast);
  private i18n = inject(I18nService);
  private confirm = inject(ConfirmService);
  private doc = inject(DOCUMENT);

  /** the order ref of the route (`:ref`) */
  readonly ref: string = inject(ActivatedRoute).snapshot.paramMap.get('ref') ?? '';
  readonly view = signal<SaasOrderView | null>(null);
  readonly load = signal<OrderLoad>('loading');
  readonly busy = signal<OrderAction | null>(null);
  readonly pollState = signal<PollerState>('idle');
  readonly order = computed(() => this.view()?.order ?? null);
  readonly outcome = computed<OrderOutcome | null>(() => {
    const o = this.order();
    return o ? orderOutcome(o) : null;
  });
  readonly testEnvironment = computed(() => this.view()?.environment === 'test');
  private poller: OrderPoller | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.stopPolling());
  }

  /** GET the order (the page's first load and «إعادة المحاولة»). */
  async open(): Promise<SaasOrderView | null> {
    if (!this.view()) this.load.set('loading');
    try {
      const v = await this.api.order(this.ref);
      this.view.set(v);
      this.load.set('ready');
      return v;
    } catch (e) {
      const status = (e as HttpErrorResponse | null)?.status;
      if (!this.view()) this.load.set(status === 404 || status === 400 ? 'missing' : 'failed');
      return null;
    }
  }

  /** POST poll (+ apply): the order as Odoo has it now; null when the poll failed (the shown view stays). */
  async refresh(display = false): Promise<SaasOrderView | null> {
    try {
      const v = await this.api.poll(this.ref, display);
      this.view.set(v);
      this.load.set('ready');
      return v;
    } catch {
      return null;
    }
  }

  /** A view another answer brought (a pay step's order, a reset). */
  setView(v: SaasOrderView): void {
    this.view.set(v);
    this.load.set('ready');
  }

  /**
   * Polls until `settled(view)` (then `onSettled`), on the payment schedule (or the page's), paused while the tab is
   * hidden. A new call replaces the running poller.
   */
  startPolling(o: { settled: (v: SaasOrderView) => boolean; onSettled?: (v: SaasOrderView) => void; schedule?: PollSchedule; immediate?: boolean }): void {
    this.stopPolling();
    const doc = this.doc;
    this.poller = new OrderPoller({
      poll: async () => {
        const v = await this.refresh();
        if (!v || !o.settled(v)) return false;
        o.onSettled?.(v);
        return true;
      },
      schedule: o.schedule,
      isHidden: () => doc.visibilityState === 'hidden',
      onVisibility: (cb) => {
        doc.addEventListener('visibilitychange', cb);
        return () => doc.removeEventListener('visibilitychange', cb);
      },
      onState: (s) => this.pollState.set(s),
    });
    this.poller.start({ immediate: o.immediate });
  }

  stopPolling(): void {
    this.poller?.stop();
    this.poller = null;
  }

  /** «تحديث الحالة»: poll now (and start the schedule again when it was over). */
  async pollNow(): Promise<void> {
    if (this.poller) {
      await this.run('refresh', () => this.poller!.pollNow());
      return;
    }
    await this.run('refresh', () => this.refresh());
  }

  /** Runs one action unless another runs (then resolves undefined without calling it). */
  async run<T>(action: OrderAction, fn: () => Promise<T>): Promise<T | undefined> {
    if (this.busy()) return undefined;
    this.busy.set(action);
    try {
      return await fn();
    } finally {
      this.busy.set(null);
    }
  }

  go(target: CartTarget, replaceUrl = false): Promise<boolean> {
    return this.router.navigate(target.commands, { queryParams: target.queryParams, replaceUrl });
  }

  /** The order is paid or closed: the result page says so (a payment page has nothing to do). */
  leaveIfSettled(v: SaasOrderView | null = this.view()): boolean {
    if (!v) return false;
    const out = orderOutcome(v.order);
    if (out === 'paid' || out === 'closed') {
      void this.go(resultTarget(this.ref), true);
      return true;
    }
    return false;
  }

  /**
   * «البدء من جديد» / «إلغاء المحاولة والبدء من جديد» / «تغيير طريقة الدفع»: asks first (a reference already paid at an
   * outlet, or a payment approved a moment ago, must not be thrown away), resets the attempt (Fawry cancels it first),
   * then the method list. Found paid meanwhile → the result page.
   */
  async startOver(kind: 'reference' | 'attempt'): Promise<void> {
    if (this.busy()) return;
    const ok = await this.confirm.ask({
      title: this.i18n.t('subscription.cart.startOver.title'),
      message: this.i18n.t(`subscription.cart.startOver.${kind}`),
      confirmText: this.i18n.t('subscription.cart.startOver.confirm'),
      cancelText: this.i18n.t('subscription.cart.startOver.keep'),
      icon: 'rotate-ccw',
      confirmTestId: 'cart-start-over-confirm',
    });
    if (!ok) return;
    await this.run('reset', async () => {
      try {
        const v = await this.api.reset(this.ref);
        this.stopPolling();
        this.setView(v);
        if (orderOutcome(v.order) === 'paid' || orderOutcome(v.order) === 'closed') {
          await this.go(resultTarget(this.ref), true);
          return;
        }
        if (v.order.paymentInProgress) {
          this.toast.info(this.i18n.t('subscription.cart.startOver.pending'));
          return;
        }
        this.toast.success(this.i18n.t('subscription.cart.startOver.done'));
        await this.go(checkoutTarget(this.ref), true);
      } catch (e) {
        await this.failed(e);
      }
    });
  }

  /**
   * A refusal → the page's words (toast, unless the page shows it `inline`), then what the refusal calls for (reload
   * the order, the result page, the method list, «اشتراك المركز»). Answers the text so a page can show a field's
   * message under the field.
   */
  async failed(e: unknown, opts: { inline?: boolean } = {}): Promise<CartErrorText> {
    const t = cartErrorText(e);
    // a page that shows the message itself (a field's error, a decline above the form) needs no toast for it
    if (!opts.inline || (t.action !== 'none' && !t.field)) this.toast.error({ message: this.i18n.t(t.key) });
    switch (t.action) {
      case 'reload': await this.open(); break;
      case 'result': await this.go(resultTarget(this.ref), true); break;
      case 'checkout': await this.go(checkoutTarget(this.ref), true); break;
      case 'subscription': await this.go(subscriptionTarget(), true); break;
    }
    return t;
  }
}
