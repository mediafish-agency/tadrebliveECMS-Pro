/**
 * Fixtures of the inventory specs («الكتب والمذكرات», docs/INVENTORY.md) against the domain test DB
 * (ECMS_DOMAIN_TEST_DB, billing-fixes/world.ts): items through the engine (the inv-item hooks), stock through goods
 * receipts, a checkout with its key, the ledger checks (Σ moves = on hand; the money ledger of world.ts).
 */
import { expect } from 'vitest';
import { sql } from 'drizzle-orm';
import { SEEDED_ROLES, type CheckoutLine, type CheckoutRequest } from '@ecms/shared';
import { tdb, type AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { enrollStudents } from '../../src/modules/groups/enrollment.js';
import { registerDomainHooks } from '../../src/modules/groups/domain-hooks.js';
import { EngineService } from '../../src/registry/engine.service.js';
import { registerFreeLinkGuards, registerInventoryHooks } from '../../src/inventory/items.hooks.js';
import { checkout } from '../../src/inventory/sales.js';
import { ledgerCheck } from '../../src/inventory/stock.js';
import { receiveGoods } from '../../src/inventory/stock-ops.js';
import { one, rows } from '../../src/modules/billing/sql.js';
import { withTenant } from '../helpers/tenant-ctx.js';
import { actor, db, dbUp, inTenant, inTx } from '../domain/billing-fixes/world.js';

export { actor, db, dbUp, inTenant, inTx };
export const engine = new EngineService();

export function registerHooks(): void {
  if (!dbUp) return;
  registerDomainHooks();
  registerInventoryHooks();
  // what InventoryModule does at application bootstrap
  registerFreeLinkGuards();
}

const run = `${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
let seq = 0;
export const tag = (): string => `${run}${++seq}`;
let keys = 0;
export const newKey = (): string => `inv-test-${run}-${++keys}`;

/** A user of a seeded role (+ extra permissions). */
export function roleUser(role: string, id: number, extra: string[] = [], roles: string[] = [role]): AuthUser {
  const perms = SEEDED_ROLES.find((r) => r.key === role)!.permissions;
  return { id, name: role, kind: 'tenant', isOwner: false, roles, perms: new Set([...perms, ...extra]), teacherId: null, tokenVersion: 0 };
}

export interface ItemSpec {
  nameAr?: string;
  price?: number;
  barcode?: string | null;
  freeForEnrolled?: boolean;
  groupId?: number | null;
  subjectId?: number | null;
  gradeId?: number | null;
  reorderLevel?: number;
  allowNegative?: boolean;
}

/** An item through the engine (code, barcode and stock row from the hooks). */
export async function makeItem(spec: ItemSpec = {}): Promise<{ id: number; code: string; barcode: string; nameAr: string }> {
  const nameAr = spec.nameAr ?? `مذكرة ${tag()}`;
  const r = await withTenant(db, () => engine.create('inv-item', {
    nameAr, kind: 'handout', price: spec.price ?? 50, barcode: spec.barcode ?? null, freeForEnrolled: spec.freeForEnrolled ?? false,
    groupId: spec.groupId ?? null, subjectId: spec.subjectId ?? null, gradeId: spec.gradeId ?? null, reorderLevel: spec.reorderLevel ?? 0,
    allowNegative: spec.allowNegative ?? false,
  }));
  return { id: r.id, code: r['code'] as string, barcode: r['barcode'] as string, nameAr };
}

/** Receive `qty` units at `unitCost` (a goods receipt). */
export const receive = (itemId: number, qty: number, unitCost: number | null = 10) =>
  inTx((tx) => receiveGoods(tx, { lines: [{ itemId, qty, unitCost }] }, actor));

export const line = (itemId: number, qty = 1, free = false): CheckoutLine => ({ itemId, qty, free });

/** A checkout as the owner (or `user`'s rights: collect only when it may). */
export function sell(req: CheckoutRequest, key = newKey(), rights = { collect: true }) {
  return inTx((tx) => checkout(tx, req, key, actor, rights));
}

export async function enroll(groupId: number, studentId: number): Promise<void> {
  const r = await inTx((tx) => enrollStudents(tx, groupId, { studentIds: [studentId] }, 1));
  expect(r.enrolled).toEqual([studentId]);
}

/** on hand, reserved and available of an item at the default location. */
export async function stockOf(itemId: number): Promise<{ onHand: number; reserved: number; available: number; avgCost: number }> {
  const r = await inTenant(() => one<{ onHand: number; reserved: number; avgCost: number }>(tdb(), sql`
    select on_hand as "onHand", reserved, avg_cost::float8 as "avgCost" from inv_stock where item_id = ${itemId}`));
  return { onHand: r?.onHand ?? 0, reserved: r?.reserved ?? 0, available: (r?.onHand ?? 0) - (r?.reserved ?? 0), avgCost: r?.avgCost ?? 0 };
}

/** The stock ledger invariant of these items: on hand = Σ moves. */
export async function expectStockBalanced(itemIds: readonly number[]): Promise<void> {
  const r = await inTenant(() => ledgerCheck(tdb(), itemIds));
  expect(r.filter((x) => x.onHand !== x.moves)).toEqual([]);
}

/** A rejected call's status, API code and details. */
export async function failure(p: Promise<unknown>): Promise<{ status?: number; code?: string; details?: Record<string, unknown> }> {
  try {
    await p;
  } catch (e) {
    const ex = e as { getStatus?: () => number; getResponse?: () => { code?: string; details?: Record<string, unknown> } };
    if (!ex.getStatus) throw e;
    const body = ex.getResponse?.();
    return { status: ex.getStatus(), code: body?.code, details: body?.details };
  }
  throw new Error('expected a failure');
}

/** The installments of an order's lines with their allocations (payment id → amount). */
export function bookCharges(orderId: number) {
  return inTenant(() => rows<{ lineId: number; installmentId: number; amount: number; paidAmount: number; state: string; note: string; payments: Record<string, number> | null }>(tdb(), sql`
    select l.id as "lineId", i.id as "installmentId", i.amount::float8 as amount, i.paid_amount::float8 as "paidAmount", i.state, i.note,
      (select jsonb_object_agg(pa.payment_id::text, pa.amount::float8) from payment_allocations pa where pa.installment_id = i.id) as payments
    from inv_order_lines l join installments i on i.id = l.installment_id where l.order_id = ${orderId} order by l.id`));
}
