/**
 * The lines of «استلام بضاعة» (pure, no Angular; unit-tested in receive-lines.spec.ts): a scanned or picked item is added
 * once (scanning it again adds one copy), the quantity and the unit cost are typed text (Arabic-Indic digits too) and
 * become the request's numbers only when valid.
 */
import { INV_LIMITS, parseMoney, toLatinDigits, type GoodsReceiptRequest, type PosBookItem } from '@ecms/shared';

export interface ReceiveLine {
  item: Pick<PosBookItem, 'id' | 'name' | 'barcode' | 'code' | 'available'>;
  /** as typed */
  qty: string;
  /** as typed; empty = no cost (the average stays) */
  cost: string;
}

/** Add an item, or one more copy of a line that has it (the scanner: one scan, one copy). */
export function addItem(lines: readonly ReceiveLine[], item: ReceiveLine['item']): ReceiveLine[] {
  const i = lines.findIndex((l) => l.item.id === item.id);
  if (i < 0) return [...lines, { item, qty: '1', cost: '' }];
  const next = [...lines];
  const q = parseQty(next[i]!.qty);
  next[i] = { ...next[i]!, qty: String((q ?? 0) + 1) };
  return next;
}

/** A whole number 1 … 100 000, else null. */
export function parseQty(raw: string): number | null {
  const s = toLatinDigits(raw.trim());
  if (!/^\d{1,6}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= 100_000 ? n : null;
}

/** Empty → null (no cost); a money amount 0 … INV_LIMITS.costMax; anything else → undefined (invalid). */
export function parseCost(raw: string): number | null | undefined {
  if (!raw.trim()) return null;
  const n = parseMoney(raw);
  return n !== null && n >= 0 && n <= INV_LIMITS.costMax ? n : undefined;
}

export const lineValid = (l: ReceiveLine): boolean => parseQty(l.qty) !== null && parseCost(l.cost) !== undefined;

/** The request's lines; null while a line is invalid or there is none. */
export function receiptLines(lines: readonly ReceiveLine[]): GoodsReceiptRequest['lines'] | null {
  if (!lines.length || lines.length > INV_LIMITS.receiptLinesMax || !lines.every(lineValid)) return null;
  return lines.map((l) => ({ itemId: l.item.id, qty: parseQty(l.qty)!, unitCost: parseCost(l.cost) ?? null }));
}

/** Copies and the total cost (lines with a cost), for the summary under the table. */
export function receiveTotals(lines: readonly ReceiveLine[]): { qty: number; cost: number } {
  let qty = 0;
  let cost = 0;
  for (const l of lines) {
    const q = parseQty(l.qty) ?? 0;
    qty += q;
    const c = parseCost(l.cost);
    if (typeof c === 'number') cost += q * c;
  }
  return { qty, cost: Math.round(cost * 100) / 100 };
}
