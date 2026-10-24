/**
 * Phase 10 review 2 (security P3): every answer of the center's subscription routes is no-store — the cart's orders and
 * saved cards, and since Phase 10 the mid-period change and its quote, the renewal choice, the owner's view and billing
 * (pci.ts cartNoStore, registered for every request by app-setup.ts). Unit level: the path rules and the middleware.
 */
import { describe, expect, it } from 'vitest';
import type { NextFunction, Request, Response } from 'express';
import { API } from '@ecms/shared';
import { CART_PATH_RE, SUBSCRIPTION_PATH_RE, cartNoStore } from '../../../src/commerce/billing/orders/pci.js';

/** The headers cartNoStore set on a request to `url` (and whether it passed it on). */
function headersFor(url: string): { set: Record<string, string>; next: boolean } {
  const set: Record<string, string> = {};
  let next = false;
  const res = { set: (h: Record<string, string>) => Object.assign(set, h) } as unknown as Response;
  cartNoStore({ originalUrl: url, url } as Request, res, (() => (next = true)) as NextFunction);
  return { set, next };
}

describe('no-store on every /api/subscription* answer (review 2, P3)', () => {
  it('the cart rule takes the change and its quote', () => {
    for (const p of ['/api/subscription/orders/abc', '/api/subscription/saved-cards/7', '/api/subscription/change', '/api/subscription/change/quote', '/API/Subscription/Change']) {
      expect(CART_PATH_RE.test(p), p).toBe(true);
    }
  });

  it('every subscription route of the owner gets Cache-Control: no-store and Pragma: no-cache (errors included: set before the route runs)', () => {
    const paths = [
      API.saas.subscription, API.saas.subscriptionBilling.view, API.saas.subscriptionBilling.renewal, API.saas.subscriptionBilling.cancel,
      API.saas.subscriptionOrders.changeQuote, API.saas.subscriptionOrders.change, API.saas.subscriptionOrders.create, `${API.saas.subscription}?x=1`,
      '/api//subscription/billing',
    ];
    for (const p of paths) {
      expect(SUBSCRIPTION_PATH_RE.test(p.replace(/\/{2,}/g, '/').split('?')[0]!), p).toBe(true);
      const r = headersFor(p);
      expect(r.next).toBe(true);
      expect(r.set, p).toEqual({ 'cache-control': 'no-store', pragma: 'no-cache' });
    }
  });

  it('other routes are left alone', () => {
    for (const p of ['/api/subscriptions', '/api/platform/subscriptions/4', '/api/public/saas-plans', '/api/boot']) {
      expect(headersFor(p).set, p).toEqual({});
    }
  });
});
