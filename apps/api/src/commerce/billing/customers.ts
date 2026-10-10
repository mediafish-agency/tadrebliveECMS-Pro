/**
 * «بيانات الفاتورة» — `billing_customers`, one row per (center, Odoo environment): what the center's invoices are made
 * out to, sent to Odoo by `upsert_customer` (docs/ODOO-ECMS-API.md §10.2). The partner key is
 * `ecms:<ECMS_INSTANCE_ID>:<env>:<tenantId>` (saasEcmsRef; globally unique in Odoo, so each environment has its own
 * partner). `sync_hash` = the hash of exactly what upsert_customer sends: a change is a new op key (the first 12 hex),
 * the same data the same key (Odoo replays). Optional fields that are null are SENT as null and leave Odoo's value
 * unchanged (§10.2: ECMS cannot clear a field through this call).
 * After an ODOO_ENV switch the new environment has no row yet: the issuer copies the other environment's details
 * (never blocks a renewal), or starts from the center's names and the owner's phone.
 */
import { normalizeEgMobile, saasEcmsRef, type OdooEnvironment, type SaasBillingDetails, type SaasBillingDetailsRequest } from '@ecms/shared';
import { and, eq, ne, sql } from 'drizzle-orm';
import { env } from '../../config/env.js';
import { saasBillingCustomers, saasBillingOps, tenants } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { customerOpKey, customerSyncHash, type CustomerWire } from './keys.js';
import { ensureOp, requeueOp } from './ops.js';

export type CustomerRow = typeof saasBillingCustomers.$inferSelect;

/** The details after validation (the controller's zod schema): phone in E.164, empties as null. */
export type CustomerInput = Omit<SaasBillingDetailsRequest, 'phone'> & { phoneE164: string };

/** `ecms:<instance>:<env>:<tenantId>`; throws without ECMS_INSTANCE_ID (env.ts requires it with ODOO_API_URL). */
export function ecmsRefOf(environment: OdooEnvironment, tenantId: number): string {
  const instance = env().ECMS_INSTANCE_ID;
  if (!instance) throw new Error('ECMS_INSTANCE_ID is not set');
  return saasEcmsRef(instance, environment, tenantId);
}

/** What upsert_customer sends for a row (its data without the key). */
export function customerWire(c: Pick<CustomerRow, 'ecmsRef' | 'legalName' | 'legalNameEn' | 'phoneE164' | 'email' | 'taxId' | 'nationalId' | 'address' | 'lang'>): CustomerWire {
  const addr = c.address && (c.address.governorate || c.address.city || c.address.street)
    ? { governorate: c.address.governorate ?? null, city: c.address.city ?? null, street: c.address.street ?? null }
    : null;
  return {
    ecms_ref: c.ecmsRef, name: c.legalName.slice(0, 128), name_en: c.legalNameEn?.slice(0, 128) || null, phone_e164: c.phoneE164,
    email: c.email || null, vat: c.taxId || null, national_id: c.nationalId || null, address: addr, lang: c.lang === 'en' ? 'en' : 'ar',
  };
}

/** The row of a center in an environment. */
export async function customerOf(conn: PlatformConn, tenantId: number, environment: OdooEnvironment): Promise<CustomerRow | null> {
  const [row] = await conn.select().from(saasBillingCustomers)
    .where(and(eq(saasBillingCustomers.tenantId, tenantId), eq(saasBillingCustomers.environment, environment))).limit(1);
  return row ?? null;
}

/** The DTO of the center page (the current environment's row). */
export function detailsDto(c: CustomerRow): SaasBillingDetails {
  return {
    legalName: c.legalName, legalNameEn: c.legalNameEn ?? null, phone: c.phoneE164, email: c.email ?? null, taxId: c.taxId ?? null, nationalId: c.nationalId ?? null,
    address: c.address ?? null, lang: c.lang, syncedAt: c.syncedAt?.toISOString() ?? null, syncFailed: !!c.syncError,
  };
}

/**
 * Write the row (insert or update) and queue its upsert_customer when the data changed — or when the op of the same
 * data ended failed / dead (it runs again under its key). Returns the row.
 */
export async function saveCustomer(tx: PlatformConn, tenantId: number, environment: OdooEnvironment, i: CustomerInput, actor: string): Promise<CustomerRow> {
  const ecmsRef = ecmsRefOf(environment, tenantId);
  const values = {
    legalName: i.legalName, legalNameEn: i.legalNameEn ?? null, phoneE164: i.phoneE164, email: i.email ?? null, taxId: i.taxId ?? null,
    nationalId: i.nationalId ?? null, address: i.address ?? null, lang: i.lang,
  };
  const syncHash = customerSyncHash(customerWire({ ecmsRef, ...values }));
  const [row] = await tx.insert(saasBillingCustomers).values({ tenantId, environment, ecmsRef, ...values, syncHash, updatedBy: actor })
    .onConflictDoUpdate({
      target: [saasBillingCustomers.tenantId, saasBillingCustomers.environment],
      set: {
        ...values, syncHash, updatedBy: actor, updatedAt: new Date(),
        // a new hash is not synced yet; the same data keeps its sync state
        syncedAt: sql`case when ${saasBillingCustomers.syncHash} = ${syncHash} then ${saasBillingCustomers.syncedAt} else null end`,
        syncError: sql`case when ${saasBillingCustomers.syncHash} = ${syncHash} then ${saasBillingCustomers.syncError} else null end`,
      },
    }).returning();
  await queueCustomerSync(tx, row!);
  return row!;
}

/** Make sure an upsert_customer of the row's current data exists (a failed / dead one runs again). */
export async function queueCustomerSync(tx: PlatformConn, c: CustomerRow): Promise<void> {
  if (!c.syncHash) return;
  const key = customerOpKey(c.environment, c.tenantId, c.syncHash);
  const wire = customerWire(c);
  const { row, created } = await ensureOp(tx, {
    kind: 'upsert_customer', environment: c.environment, subjectRef: String(c.tenantId), opKey: key, tenantId: c.tenantId,
    params: { idempotency_key: key, ...wire },
  });
  if (!created && (row.state === 'failed' || row.state === 'dead')) {
    // the data again from THIS row (same hash = the same data under the same key): a finished op's params are scrubbed
    // after 30 days (billing-retention.ts, R1-F8)
    await tx.update(saasBillingOps).set({ params: { idempotency_key: key, ...wire } }).where(eq(saasBillingOps.id, row.id));
    await requeueOp(tx, row.id);
    await tx.update(saasBillingCustomers).set({ syncError: null }).where(and(eq(saasBillingCustomers.tenantId, c.tenantId), eq(saasBillingCustomers.environment, c.environment)));
  } else if (!created && row.state === 'done' && !c.syncedAt) {
    // this data was synced once, then other data was (A → B → A): Odoo holds B now and A's key would only be replayed —
    // a recovery op under `<key>r<n>` sends A again (the worker's done handler reads the key's hash without the suffix)
    const open = await tx.execute(sql`select 1 from billing_ops where op_key like ${`${key}r%`} and state in ('pending', 'in_flight', 'in_doubt') limit 1`);
    if (open.rows.length) return;
    const n = await tx.execute(sql`select count(*)::int as n from billing_ops where op_key like ${`${key}r%`}`);
    const recovery = `${key}r${Number((n.rows[0] as { n: number }).n) + 1}`;
    if (recovery.length > 128) return;
    await ensureOp(tx, {
      kind: 'upsert_customer', environment: c.environment, subjectRef: String(c.tenantId), opKey: recovery, tenantId: c.tenantId,
      params: { idempotency_key: recovery, ...wire },
    });
  }
}

/**
 * The customer an invoice of `environment` needs: this environment's row; else a copy of the other environment's
 * details under this environment's key (after an ODOO_ENV switch); else the center's names and the owner's phone.
 * Its upsert_customer is queued when not synced. null = nothing usable (no details and no valid owner phone).
 */
export async function customerForIssue(tx: PlatformConn, tenantId: number, environment: OdooEnvironment): Promise<CustomerRow | null> {
  const own = await customerOf(tx, tenantId, environment);
  if (own) {
    if (!own.syncedAt) await queueCustomerSync(tx, own);
    return own;
  }
  const [other] = await tx.select().from(saasBillingCustomers)
    .where(and(eq(saasBillingCustomers.tenantId, tenantId), ne(saasBillingCustomers.environment, environment))).limit(1);
  if (other) {
    return saveCustomer(tx, tenantId, environment, {
      legalName: other.legalName, legalNameEn: other.legalNameEn, phoneE164: other.phoneE164, email: other.email, taxId: other.taxId,
      nationalId: other.nationalId, address: other.address, lang: other.lang,
    }, 'system');
  }
  const [t] = await tx.select({ nameAr: tenants.nameAr, nameEn: tenants.nameEn, ownerPhone: tenants.ownerPhone }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const phone = t?.ownerPhone ? normalizeEgMobile(t.ownerPhone) : null;
  if (!t || !phone) return null;
  return saveCustomer(tx, tenantId, environment, {
    legalName: t.nameAr.slice(0, 128), legalNameEn: t.nameEn?.slice(0, 128) ?? null, phoneE164: phone, email: null, taxId: null, nationalId: null,
    address: null, lang: 'ar',
  }, 'system');
}
