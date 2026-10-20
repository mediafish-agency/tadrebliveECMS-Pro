/**
 * The keys of the order calls (docs/ODOO-ECMS-API.md §22.2; @ecms/shared saasBillingOpKey(), which carries the
 * environment):
 *
 *   create_order    <order ref>   1                   (a re-offer is a new order, never a new key)
 *   cancel_order    <order ref>   1
 *   reset_payment   <order ref>   the n-th reset of the order
 *   init_payment    <order ref>   the attempt number (billing_orders.attempt_no) — never an op: sent synchronously
 *   pull_order      <order ref>   a fresh counter (a read: no key is sent; pending pulls coalesce)
 *   delete_saved_card <tenantId>  the token id      — never an op
 */
import { randomBytes } from 'node:crypto';
import { saasBillingOpKey, type OdooEnvironment } from '@ecms/shared';

export const createOrderOpKey = (env: OdooEnvironment, ref: string): string => saasBillingOpKey(env, 'create_order', ref, 1);
export const cancelOrderOpKey = (env: OdooEnvironment, ref: string): string => saasBillingOpKey(env, 'cancel_order', ref, 1);
export const resetPaymentOpKey = (env: OdooEnvironment, ref: string, n: number): string => saasBillingOpKey(env, 'reset_payment', ref, n);
export const initPaymentKey = (env: OdooEnvironment, ref: string, n: number): string => saasBillingOpKey(env, 'init_payment', ref, n);
export const deleteSavedCardKey = (env: OdooEnvironment, tenantId: number, tokenId: number): string => saasBillingOpKey(env, 'delete_saved_card', tenantId, tokenId);

/** A pull's key: never sent to Odoo, only unique (a timestamp and random hex). */
export const pullOrderOpKey = (env: OdooEnvironment, ref: string): string =>
  saasBillingOpKey(env, 'pull_order', ref, `${Date.now().toString(36)}${randomBytes(4).toString('hex')}`);
