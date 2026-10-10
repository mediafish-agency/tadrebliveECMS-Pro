/**
 * The op keys of billing_ops (= Odoo's `idempotency_key` for the writes; docs/ODOO-ECMS-API.md v1.1 §15, built with
 * @ecms/shared saasBillingOpKey(), which carries the environment, D5) and the hashes they derive from:
 *
 *   upsert_customer           <tenantId>              first 12 hex of the customer's sync hash (same data → same key → replay)
 *   upsert_product            <product code>          first 12 hex of a hash of {name, period}
 *   create_invoice            <invoice ref>           1 (a re-issue is a new invoice, never a new key)
 *   cancel_pending_reference  <invoice ref>           the n-th cancellation of that invoice
 *   cancel_invoice            <invoice ref>           1
 *   credit_invoice            <invoice ref>           the n-th credit of that invoice
 *   send_notification         <tenantId>.<kind>.<Cairo date>  1
 *   pull_invoice              <invoice ref>           a fresh counter (a read: no key is sent; pending pulls coalesce)
 */
import { createHash, randomBytes } from 'node:crypto';
import { saasBillingOpKey, type L, type OdooAddress, type OdooEnvironment, type SaasPeriod } from '@ecms/shared';

/** A stable JSON (keys sorted at every level) for hashing. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v ?? null);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
}

const sha256 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

/** The fields upsert_customer sends (its data without the key). */
export interface CustomerWire {
  ecms_ref: string;
  name: string;
  name_en: string | null;
  phone_e164: string;
  email: string | null;
  vat: string | null;
  national_id: string | null;
  address: OdooAddress | null;
  lang: 'ar' | 'en';
}

/** billing_customers.sync_hash: the hash of exactly what upsert_customer sends. */
export const customerSyncHash = (w: CustomerWire): string => sha256(canonicalJson(w));

export const customerOpKey = (env: OdooEnvironment, tenantId: number, syncHash: string): string =>
  saasBillingOpKey(env, 'upsert_customer', tenantId, syncHash.slice(0, 12));

/** The hash part of a product's key: its texts and period. */
export const productHash = (name: L, period: SaasPeriod): string => sha256(canonicalJson({ name, period }));

export const productOpKey = (env: OdooEnvironment, code: string, name: L, period: SaasPeriod): string =>
  saasBillingOpKey(env, 'upsert_product', code, productHash(name, period).slice(0, 12));

export const createInvoiceOpKey = (env: OdooEnvironment, ref: string): string => saasBillingOpKey(env, 'create_invoice', ref, 1);
export const cancelInvoiceOpKey = (env: OdooEnvironment, ref: string): string => saasBillingOpKey(env, 'cancel_invoice', ref, 1);
export const creditInvoiceOpKey = (env: OdooEnvironment, ref: string, n: number): string => saasBillingOpKey(env, 'credit_invoice', ref, n);
export const cancelReferenceOpKey = (env: OdooEnvironment, ref: string, n: number): string => saasBillingOpKey(env, 'cancel_pending_reference', ref, n);
export const notificationOpKey = (env: OdooEnvironment, dedupeKey: string): string => saasBillingOpKey(env, 'send_notification', dedupeKey, 1);

/** A pull's key: never sent to Odoo, only unique (a timestamp and random hex). */
export const pullOpKey = (env: OdooEnvironment, ref: string): string =>
  saasBillingOpKey(env, 'pull_invoice', ref, `${Date.now().toString(36)}${randomBytes(4).toString('hex')}`);
