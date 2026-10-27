/**
 * The `inv-item` engine hooks (registered by InventoryModule; the engine and import call them inside the write):
 * - beforeCreate: the code from the `inv_item` sequence (IT00001); the barcode checked and normalized (normalizeBarcode:
 *   a wrong EAN / ISBN check digit is 422 inv_barcode_invalid, an ISBN-10 becomes its ISBN-13, UPC-A gets its 0) — or,
 *   left empty, an internal EAN-13 `29…` from the `inv_barcode` counter; its type; a free item needs a link (422
 *   inv_free_needs_link); a barcode another item has is 409 inv_barcode_taken (an import row matches by barcode first).
 * - afterCreate: its stock row at the default location (on hand 0).
 * - beforeUpdate: the same barcode / link rules on the merged record (an emptied barcode gets an internal one).
 * - beforeDelete: an item with moves, orders or grants is never deleted (409: archive it instead).
 */
import { sql } from 'drizzle-orm';
import { INV_ERRORS, internalEan, normalizeBarcode } from '@ecms/shared';
import { tableError } from '../core/http/errors.js';
import { nextSequence } from '../db/sequences.js';
import type { TenantConn } from '../db/types.js';
import { registerHooks, type Values } from '../registry/hooks.js';
import { one, pgArray, rows } from '../modules/billing/sql.js';
import { defaultLocation } from './stock.js';

const empty = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

/** The next internal EAN-13 (29 + ten digits + the check digit), skipping a code some item already printed. */
export async function nextInternalBarcode(tx: TenantConn): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const [body] = await nextSequence(tx, 'inv_barcode');
    const code = internalEan(Number(body!.slice(2)));
    if (!(await one(tx, sql`select 1 from inv_items where barcode = ${code}`))) return code;
  }
  throw new Error('inventory: five internal barcodes in a row are taken');
}

/** Normalize `values.barcode` (or create an internal one when it is empty) and set `barcodeType`. */
async function withBarcode(values: Values, tx: TenantConn, selfId: number | null): Promise<Values> {
  const v = { ...values };
  if (empty(v['barcode'])) {
    v['barcode'] = await nextInternalBarcode(tx);
    v['barcodeType'] = 'internal';
  } else {
    const n = normalizeBarcode(String(v['barcode']));
    if (!n.ok) throw tableError(INV_ERRORS, 'inv_barcode_invalid');
    v['barcode'] = n.code;
    v['barcodeType'] = n.type;
  }
  const taken = await one<{ id: number }>(tx, sql`select id from inv_items where barcode = ${v['barcode'] as string} and id is distinct from ${selfId}::int`);
  if (taken) throw tableError(INV_ERRORS, 'inv_barcode_taken', { itemId: taken.id });
  return v;
}

const LINKS = ['groupId', 'subjectId', 'gradeId', 'teacherId'] as const;

function checkFreeLink(merged: Values): void {
  if (merged['freeForEnrolled'] === true && LINKS.every((k) => empty(merged[k]))) throw tableError(INV_ERRORS, 'inv_free_needs_link');
}

export async function itemBeforeCreate(values: Values, tx: TenantConn): Promise<Values> {
  const v = await withBarcode(values, tx, null);
  if (empty(v['code'])) [v['code']] = await nextSequence(tx, 'inv_item');
  checkFreeLink(v);
  return v;
}

export async function itemAfterCreate(row: Values & { id: number }, tx: TenantConn): Promise<void> {
  const location = await defaultLocation(tx);
  await tx.execute(sql`insert into inv_stock (item_id, location_id) values (${row.id}, ${location}) on conflict do nothing`);
}

export async function itemBeforeUpdate(id: number, values: Values, tx: TenantConn): Promise<Values> {
  let v = { ...values };
  // the code and the barcode's type are the system's
  delete v['code'];
  delete v['barcodeType'];
  if ('barcode' in v) v = await withBarcode(v, tx, id);
  if ('freeForEnrolled' in v || LINKS.some((k) => k in v)) {
    const cur = await one<Values>(tx, sql`
      select free_for_enrolled as "freeForEnrolled", group_id as "groupId", subject_id as "subjectId", grade_id as "gradeId", teacher_id as "teacherId"
      from inv_items where id = ${id}`);
    checkFreeLink({ ...(cur ?? {}), ...v });
  }
  return v;
}

export async function itemBeforeDelete(ids: number[], tx: TenantConn): Promise<void> {
  if (!ids.length) return;
  const used = await rows<{ id: number }>(tx, sql`
    select i.id from inv_items i where i.id = any(${pgArray(ids)}::int[]) and (
      exists (select 1 from inv_moves m where m.item_id = i.id) or exists (select 1 from inv_order_lines l where l.item_id = i.id)
      or exists (select 1 from inv_free_grants g where g.item_id = i.id))
    order by i.id`);
  if (used.length) {
    throw tableError(INV_ERRORS, 'inv_item_in_use', { itemIds: used.map((u) => u.id) });
  }
  await tx.execute(sql`delete from inv_stock where item_id = any(${pgArray(ids)}::int[]) and on_hand = 0 and reserved = 0`);
}

let registered = false;

/** Register the inv-item hooks (idempotent). */
export function registerInventoryHooks(): void {
  if (registered) return;
  registered = true;
  registerHooks('inv-item', { beforeCreate: itemBeforeCreate, afterCreate: itemAfterCreate, beforeUpdate: itemBeforeUpdate, beforeDelete: itemBeforeDelete });
}
