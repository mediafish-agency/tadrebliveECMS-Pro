/**
 * «الكتب والمذكرات» (docs/INVENTORY.md): the center's books and handouts — items with barcodes, paid or free, received into
 * one stock location, sold or handed to students at the reception (POS) and sold to walk-in buyers («بيع سريع»). Phase 1
 * has no carrier: shipping (channel `shipping`, pay mode `cod`, the shipping statuses) is reserved in the data and refused
 * by the API until phase 2. Shared contracts only: the API is apps/api/src/inventory, the web features/inventory and the
 * POS «الكتب» tab.
 *
 * Money (D1–D9 of the plan; docs/INVENTORY.md):
 *  - a paid line is an `extra` charge «اسم الصنف × n», paid in the same transaction by a normal receipt whose allocations
 *    are exactly those charges (old dues are never paid with book money, book charges never with credit);
 *  - a free copy is an `inv_free_grants` row: one given copy per (item, student), no money;
 *  - a walk-in sale is an `inv_cash_sales` row (WS-YYYY-NNNNNN), outside every student balance;
 *  - a return restocks (or writes off), cancels the charges (their money becomes the student's credit, paid out by the
 *    usual «استرداد») and voids the grant; a walk-in return pays the cash back as a negative WS row.
 */
import type { L } from './i18n.js';
import type { StudentBalance } from './api.js';
import type { ReceiptPaper } from './receipt.js';
import { isTeacherLimited, userCan, type PermUser } from './perms.js';
import { canSeeBalances } from './reminders.js';

/* ------------------------------------------------------------------ kinds and states */

export const INV_ITEM_KINDS = ['book', 'handout', 'other'] as const;
export type InvItemKind = (typeof INV_ITEM_KINDS)[number];

/**
 * How the barcode was obtained (the label prints EAN-13 / EAN-8 bars, `other` a Code128): the publisher's ISBN (978 / 979)
 * or EAN, an internal EAN-13 in the GS1 in-store range `29` (internalEan), or any other printed code.
 */
export const INV_BARCODE_TYPES = ['isbn', 'ean13', 'ean8', 'internal', 'other'] as const;
export type InvBarcodeType = (typeof INV_BARCODE_TYPES)[number];

/** `inv_moves.kind`: signed quantities; on_hand of an item = Σ its moves (append-only). */
export const INV_MOVE_KINDS = ['receive', 'sale', 'handover', 'ship', 'return', 'ship_return', 'adjust', 'count', 'write_off'] as const;
export type InvMoveKind = (typeof INV_MOVE_KINDS)[number];

/** `inv_orders.channel`: `shipping` is phase 2 (the API refuses it until then). */
export const INV_ORDER_CHANNELS = ['pickup', 'shipping'] as const;
export type InvOrderChannel = (typeof INV_ORDER_CHANNELS)[number];

/** `inv_orders.pay_mode`: `prepaid` = paid at the center (a receipt or a walk-in sale); `cod` is phase 2; `free` = free copies only. */
export const INV_PAY_MODES = ['prepaid', 'cod', 'free'] as const;
export type InvPayMode = (typeof INV_PAY_MODES)[number];

/**
 * `inv_orders.status`. Phase 1 uses awaiting_stock → ready → delivered, cancelled and returned; `shipping` and
 * `return_pending` are phase 2's (allowed by the table's check from day one).
 */
export const INV_ORDER_STATUSES = ['awaiting_stock', 'ready', 'delivered', 'shipping', 'return_pending', 'returned', 'cancelled'] as const;
export type InvOrderStatus = (typeof INV_ORDER_STATUSES)[number];

export const INV_GRANT_STATES = ['given', 'void'] as const;
export type InvGrantState = (typeof INV_GRANT_STATES)[number];

export const INV_COUNT_STATES = ['draft', 'posted', 'cancelled'] as const;
export type InvCountState = (typeof INV_COUNT_STATES)[number];

/** `inv_cash_sales.kind`: a walk-in sale (amount > 0) or the cash paid back on its return (amount < 0). */
export const INV_CASH_SALE_KINDS = ['sale', 'return'] as const;
export type InvCashSaleKind = (typeof INV_CASH_SALE_KINDS)[number];

/** The `extra` charge's note of a paid book line: «اسم الصنف × 2» (printed as the receipt line). */
export const bookChargeNote = (itemName: string, qty: number): string => `${itemName} × ${qty}`;

/* ------------------------------------------------------------------ limits */

export const INV_LIMITS = {
  /** lines of one checkout, pre-order or return */
  linesMax: 30,
  /** one line's quantity */
  qtyMax: 500,
  /** an item's price (EGP) */
  priceMax: 100_000,
  /** a received unit cost (EGP) */
  costMax: 100_000,
  nameMax: 200,
  /** a printed code («other» barcodes; EAN / ISBN are 8 or 13 digits) */
  barcodeMax: 32,
  /** items a POS catalog search returns */
  catalogMax: 40,
  /** lines of one goods receipt «استلام بضاعة» */
  receiptLinesMax: 200,
  /** lines of one stock count «جرد» */
  countLinesMax: 3000,
  /** rows of one report */
  reportRowsMax: 5000,
  /** labels of one /print/labels sheet, and copies of one item */
  labelsMax: 1000,
  copiesMax: 200,
  /** moves shown on an item's stock card */
  cardMoves: 50,
  walkInNameMax: 120,
  reasonMin: 3,
  reasonMax: 300,
  noteMax: 500,
} as const;

/* ------------------------------------------------------------------ permissions (perms.ts SPECIAL_PERMS) */

/**
 * `book:sell` — sell and hand over at the reception (the POS «الكتب» tab, «بيع سريع», pre-orders, «تسليم»). A paid line
 * also needs payment:collect (canCollectAtPos): a user with book:sell alone hands over free copies only.
 * `book:return` — returns (restock or write off; the money becomes the student's credit, a walk-in's cash back also
 * needs payment:refund). `stock:manage` — receiving, adjustments, counts. Never a teacher-limited user.
 */
export const INV_PERMS = { sell: 'book:sell', return: 'book:return', stock: 'stock:manage' } as const;

export function canSellBooks(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && userCan(u, INV_PERMS.sell);
}
export function canReturnBooks(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && userCan(u, INV_PERMS.return);
}
export function canManageStock(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && userCan(u, INV_PERMS.stock);
}
/** Paid lines and walk-in sales take money: book:sell and payment:collect. */
export function canSellPaidBooks(u: PermUser | null | undefined): boolean {
  return canSellBooks(u) && userCan(u, 'payment:collect');
}
/**
 * Costs (the moving average, a goods receipt's total cost, the stock value): report:finance, never a teacher-limited
 * user. The registry side is FieldDef.finance (registry/query/field-access.ts).
 */
export function canSeeCosts(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && userCan(u, 'report:finance');
}
/** The «المبيعات» report (revenue per item): report:finance, or inv-order:read with the right to see balances. */
export function canSeeBookSales(u: PermUser | null | undefined): boolean {
  return canSeeCosts(u) || (!!u && userCan(u, 'inv-order:read') && canSeeBalances(u));
}
/**
 * A walk-in buyer's phone as the order page and lists show it (`01012345678` → `010****5678`); whole only on the slip
 * printed for that buyer.
 */
export function maskBuyerPhone(phone: string | null): string | null {
  if (!phone) return null;
  const p = phone.replace(/\s+/g, '');
  return p.length >= 8 ? `${p.slice(0, 3)}****${p.slice(-4)}` : '****';
}

/** The «الكتب والمذكرات» screens and reports: any inventory permission or a read of its records. Never a teacher-limited user. */
export function canSeeInventory(u: PermUser | null | undefined): boolean {
  return !!u && !isTeacherLimited(u) && (['book:sell', 'book:return', 'stock:manage', 'inv-item:read', 'inv-order:read'].some((p) => userCan(u, p)));
}

/* ------------------------------------------------------------------ barcodes (D8) */

const DIGITS = /^\d+$/;

/** The GS1 mod-10 check digit of the digits before it (EAN-8, UPC-A, EAN-13, ISBN-13). */
export function eanCheckDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const d = body.charCodeAt(body.length - 1 - i) - 48;
    sum += i % 2 === 0 ? d * 3 : d;
  }
  return (10 - (sum % 10)) % 10;
}

/** An EAN-8 or EAN-13 (ISBN-13 included) whose check digit is right. */
export function eanValid(code: string): boolean {
  if ((code.length !== 8 && code.length !== 13) || !DIGITS.test(code)) return false;
  return eanCheckDigit(code.slice(0, -1)) === code.charCodeAt(code.length - 1) - 48;
}

/** An ISBN-10 (hyphens and spaces allowed, `X` = 10) whose mod-11 check is right. */
export function isbn10Valid(raw: string): boolean {
  const s = raw.replace(/[\s-]/g, '').toUpperCase();
  if (!/^\d{9}[\dX]$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (s[i] === 'X' ? 10 : s.charCodeAt(i) - 48) * (10 - i);
  return sum % 11 === 0;
}

/** ISBN-10 → ISBN-13 (978 + the first nine digits + the EAN check digit); null when it is not a valid ISBN-10. */
export function isbn10to13(raw: string): string | null {
  if (!isbn10Valid(raw)) return null;
  const body = `978${raw.replace(/[\s-]/g, '').slice(0, 9)}`;
  return `${body}${eanCheckDigit(body)}`;
}

/** The GS1 in-store prefix of the internal codes: never an ISBN (978 / 979), an Egyptian EAN (622), a student code or a phone. */
export const INTERNAL_EAN_PREFIX = '29';

/** The internal EAN-13 of counter `n` (1 … 10¹⁰ − 1): `29` + ten digits + the check digit. */
export function internalEan(n: number): string {
  if (!Number.isSafeInteger(n) || n < 1 || n > 9_999_999_999) throw new RangeError(`internal barcode counter out of range: ${n}`);
  const body = `${INTERNAL_EAN_PREFIX}${String(n).padStart(10, '0')}`;
  return `${body}${eanCheckDigit(body)}`;
}

/** The type of a stored barcode (the label's symbology). */
export function barcodeTypeOf(code: string): InvBarcodeType {
  if (eanValid(code)) {
    if (code.length === 8) return 'ean8';
    if (code.startsWith('978') || code.startsWith('979')) return 'isbn';
    if (code.startsWith(INTERNAL_EAN_PREFIX)) return 'internal';
    return 'ean13';
  }
  return 'other';
}

/**
 * A barcode as typed or imported → the stored form: digits of an EAN (hyphens / spaces dropped; a valid UPC-A gets its
 * leading 0; a valid ISBN-10 becomes its ISBN-13), any other code trimmed. `{ok: false}` for a digits-only code of EAN
 * length with a wrong check digit (a typo), an empty or too long code, or characters outside printable ASCII.
 */
export function normalizeBarcode(raw: string): { ok: true; code: string; type: InvBarcodeType } | { ok: false } {
  const s = String(raw ?? '').trim();
  if (!s || s.length > INV_LIMITS.barcodeMax + 8) return { ok: false };
  const compact = s.replace(/[\s-]/g, '');
  if (/^\d{9}[\dXx]$/.test(compact)) {
    const isbn = isbn10to13(compact);
    return isbn ? { ok: true, code: isbn, type: 'isbn' } : { ok: false };
  }
  if (DIGITS.test(compact) && [8, 12, 13].includes(compact.length)) {
    const code = compact.length === 12 ? `0${compact}` : compact;
    return eanValid(code) ? { ok: true, code, type: barcodeTypeOf(code) } : { ok: false };
  }
  if (s.length > INV_LIMITS.barcodeMax || !/^[\x21-\x7e]+$/.test(s)) return { ok: false };
  return { ok: true, code: s, type: 'other' };
}

/**
 * What a POS scan is: an item barcode (a checksum-valid EAN-8 / EAN-13, a 12-digit UPC-A, an ISBN-10 → its ISBN-13) or
 * anything else (a student code, a phone, a national ID — the student lookup). An item code that matches no item falls
 * back to the student lookup (a center whose student codes happen to look like an EAN).
 */
export function classifyScan(raw: string): { kind: 'item'; code: string } | { kind: 'other' } {
  const s = String(raw ?? '').trim();
  const compact = s.replace(/[\s-]/g, '');
  if (/^\d{9}[\dXx]$/.test(compact) && isbn10Valid(compact)) return { kind: 'item', code: isbn10to13(compact)! };
  if (DIGITS.test(compact)) {
    if (eanValid(compact)) return { kind: 'item', code: compact };
    if (compact.length === 12 && eanValid(`0${compact}`)) return { kind: 'item', code: `0${compact}` };
  }
  return { kind: 'other' };
}

/* ------------------------------------------------------------------ the POS «الكتب» tab */

/** An item as the POS and the order forms show it (GET API.inventory.posCatalog). */
export interface PosBookItem {
  id: number;
  code: string;
  /** in the UI language */
  name: string;
  nameAr: string;
  kind: InvItemKind;
  barcode: string;
  barcodeType: InvBarcodeType;
  price: number;
  /** on hand − reserved (may be ≤ 0) */
  available: number;
  allowNegative: boolean;
  freeForEnrolled: boolean;
  /** what the item is linked to, as one display text («رياضيات — الثالث الثانوي»), null when none */
  link: string | null;
}

/** A free copy the student may take now (eligible through an active enrollment, none given yet). */
export interface PosFreeCopy {
  itemId: number;
  name: string;
  /** the active group that makes the student eligible */
  groupName: string | null;
  available: number;
}

/** A free copy already handed to the student (a `given` grant). */
export interface InvGrantRow {
  id: number;
  itemId: number;
  name: string;
  groupName: string | null;
  orderNo: string | null;
  /** ISO */
  givenAt: string;
  givenBy: string | null;
}

/** GET API.inventory.posStudent(id) (book:sell): the student's side of the «الكتب» tab. */
export interface PosBooksCard {
  studentId: number;
  /** free copies to hand over now */
  free: PosFreeCopy[];
  /** free copies already handed over */
  given: InvGrantRow[];
  /** active items linked to the student's active groups (paid or free), by name */
  items: PosBookItem[];
  /** pre-orders waiting for the student: ready («تسليم») and awaiting stock */
  orders: InvOrderSummary[];
}

/* ------------------------------------------------------------------ checkout, pre-orders, delivery */

export interface CheckoutLine {
  itemId: number;
  /** 1 … INV_LIMITS.qtyMax; a free line is exactly 1 */
  qty: number;
  /** a free copy (the student must be eligible and have none given) */
  free: boolean;
}

/**
 * POST API.inventory.checkout (Idempotency-Key header required; book:sell, and payment:collect when a line is paid or the
 * buyer is a walk-in): a student's sale and hand-over at the reception, or a walk-in sale («بيع سريع»). Exactly one of
 * `studentId` / `walkIn`. Paid lines become `extra` charges paid at once by one receipt (`method`); free lines grants.
 * `expectedTotal` is what the screen showed: another total (a price changed since) → 409 inv_price_changed with the
 * current prices.
 */
export interface CheckoutRequest {
  studentId?: number | null;
  walkIn?: { name?: string | null; phone?: string | null } | null;
  lines: CheckoutLine[];
  /** a staff payment method (STAFF_PAYMENT_METHODS); required when something is paid */
  method?: string | null;
  reference?: string | null;
  expectedTotal: number;
}

export interface CheckoutResponse {
  orderId: number;
  orderNo: string;
  total: number;
  /** the student's receipt RC-… (null: free copies only, or a walk-in) */
  paymentId: number | null;
  receiptNo: string | null;
  /** the walk-in sale WS-… (null for a student) */
  cashSaleId: number | null;
  saleNo: string | null;
  /** the student's balance after it (null for a walk-in) */
  balance: StudentBalance | null;
  /** free copies handed over in it */
  handedOver: number;
}

/**
 * POST API.inventory.orders (book:sell): a pre-order «طلب» for a student. Its stock is reserved at once when there is
 * enough (status `ready`), else it waits as `awaiting_stock` and a goods receipt fills it (oldest first; the portal push
 * `book.ready`). No money until «تسليم». Phase 1: channel `pickup` only (shipping → 422 inv_shipping_unavailable).
 */
export interface PreOrderRequest {
  studentId: number;
  lines: CheckoutLine[];
  channel?: InvOrderChannel;
  note?: string | null;
}

/** POST API.inventory.deliver(id) (Idempotency-Key header; book:sell, + payment:collect when paid): «تسليم» a ready order. */
export interface DeliverRequest {
  method?: string | null;
  reference?: string | null;
  expectedTotal: number;
}

/** POST API.inventory.cancel(id) (book:sell): an order not delivered yet; its reservation is released. */
export interface CancelOrderRequest {
  reason: string;
}

/**
 * POST API.inventory.returnOrder(id) (Idempotency-Key header; book:return, a walk-in's cash back also payment:refund):
 * «إرجاع» delivered lines. Restocked (`restock`) or written off (damaged: the copy is recorded back and written off).
 * A student's paid lines: the charges are reduced / cancelled — their money becomes the student's credit (which pays
 * their open dues first, as everywhere), paid out with «استرداد»; a free copy's grant is voided. A walk-in: the cash
 * goes back at once (a negative WS row).
 */
export interface ReturnRequest {
  lines: { lineId: number; qty: number }[];
  restock: boolean;
  reason: string;
  /** walk-in cash back: default the sale's method */
  method?: string | null;
}

export interface ReturnResponse {
  orderId: number;
  status: InvOrderStatus;
  /** money of the returned paid lines given back to the student as credit (0 for free copies and walk-ins) */
  released: number;
  /** the student's credit now (what «استرداد» can pay out); null for a walk-in */
  balance: StudentBalance | null;
  /** walk-in: the cash paid back and its WS row */
  refunded: number;
  cashSaleId: number | null;
  saleNo: string | null;
}

/* ------------------------------------------------------------------ orders */

export interface InvOrderLineDto {
  id: number;
  itemId: number;
  /** in the UI language */
  name: string;
  barcode: string;
  qty: number;
  unitPrice: number;
  free: boolean;
  /** qty × unitPrice (0 for a free copy) */
  amount: number;
  returnedQty: number;
}

/** One order in a list (the POS card, the student's «الكتب»). */
export interface InvOrderSummary {
  id: number;
  orderNo: string;
  status: InvOrderStatus;
  channel: InvOrderChannel;
  payMode: InvPayMode;
  total: number;
  /** ISO */
  createdAt: string;
  lines: InvOrderLineDto[];
}

/** GET API.inventory.order(id) (inv-order:read or book:sell; never a teacher-limited user): the order page. */
export interface InvOrderDto extends InvOrderSummary {
  student: { id: number; code: string; name: string } | null;
  /** a walk-in buyer's optional name and phone */
  walkIn: { name: string | null; phone: string | null } | null;
  /** the student's receipt (RC-…) */
  paymentId: number | null;
  receiptNo: string | null;
  paymentState: 'posted' | 'void' | null;
  /** walk-in: the sale (WS-…) and its returns */
  cashSales: { id: number; saleNo: string; kind: InvCashSaleKind; amount: number; method: string; createdAt: string }[];
  note: string | null;
  createdBy: string | null;
  /** ISO */
  readyAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  returns: { id: number; restock: boolean; reason: string; released: number; createdAt: string; by: string | null; lines: { lineId: number; qty: number }[] }[];
}

/** GET API.inventory.studentBooks(id) (student:read + book:sell | inv-order:read): the student page's «الكتب» panel. */
export interface StudentBooks {
  orders: InvOrderSummary[];
  given: InvGrantRow[];
  free: PosFreeCopy[];
}

/* ------------------------------------------------------------------ stock */

/** POST API.inventory.receipts (stock:manage): «استلام بضاعة» — optional supplier and unit cost per line. */
export interface GoodsReceiptRequest {
  supplierId?: number | null;
  /** the supplier's invoice number */
  reference?: string | null;
  /** today or earlier (default today) */
  receiptDate?: string;
  note?: string | null;
  lines: { itemId: number; qty: number; unitCost?: number | null }[];
  /**
   * «الحسابات» (docs/ACCOUNTING.md §7): paid at once from this treasury (an account with a treasury kind; null = on
   * account: «حساب وسيط استلام بضاعة» until the vendor's bill)
   */
  paidFromId?: number | null;
}
export interface GoodsReceiptResponse {
  receiptId: number;
  receiptNo: string;
  /** pre-orders the new stock made ready (oldest first) */
  readyOrders: string[];
}

/** POST API.inventory.adjust (stock:manage): a correction (`adjust`, signed) or a damaged / lost copy (`write_off`, negative). */
export interface StockAdjustRequest {
  itemId: number;
  /** signed, ≠ 0; a write-off is negative */
  qty: number;
  kind: 'adjust' | 'write_off';
  reason: string;
}

/** A stock count «جرد» (POST API.inventory.counts creates it with the expected quantities; lines are filled, then posted). */
export interface InvCountDto {
  id: number;
  state: InvCountState;
  note: string | null;
  /** ISO */
  createdAt: string;
  createdBy: string | null;
  postedAt: string | null;
  lines: InvCountLineDto[];
  /**
   * Only in the answer of «ترحيل الجرد»: the ready orders (order numbers) a count below their reservations sent back to
   * «في انتظار المخزون», newest first (they are filled again by the next receipt).
   */
  requeuedOrders?: string[];
}
export interface InvCountLineDto {
  id: number;
  itemId: number;
  name: string;
  barcode: string;
  /** on hand when the count was opened */
  expected: number;
  /** null = not counted yet (left as it is when posted) */
  counted: number | null;
  /** posted: counted − on hand at posting (the `count` move) */
  delta: number | null;
}
export interface CountCreateRequest {
  note?: string | null;
  /** default: every active item */
  itemIds?: number[];
}
export interface CountLinesRequest {
  lines: { lineId: number; counted: number | null }[];
}

/** A stock move as an item's card and the moves report show it. */
export interface InvMoveRow {
  id: number;
  /** ISO */
  at: string;
  itemId: number;
  itemName: string;
  kind: InvMoveKind;
  qty: number;
  /** only with report:finance */
  unitCost: number | null;
  /** the order (BO-…), goods receipt (GR-…) or count («جرد #n») it belongs to */
  ref: string | null;
  orderId: number | null;
  by: string | null;
  note: string | null;
}

/** GET API.inventory.itemCard(id) (inv-item:read): the item form's «المخزون» panel. */
export interface ItemStockCard {
  itemId: number;
  onHand: number;
  reserved: number;
  available: number;
  reorderLevel: number;
  low: boolean;
  /** the moving-average unit cost and the stock's value: only with report:finance */
  avgCost: number | null;
  value: number | null;
  /** the last INV_LIMITS.cardMoves moves, newest first */
  moves: InvMoveRow[];
  /** Σ moves = on hand (the invariant; false = the ledger needs a look) */
  balanced: boolean;
}

/** GET API.inventory.labels?ids=1,2&copies=n (inv-item:read): what /print/labels prints. */
export interface LabelItem {
  id: number;
  name: string;
  price: number;
  barcode: string;
  barcodeType: InvBarcodeType;
}
export const LABEL_LAYOUTS = ['a4', 'thermal50x25', 'thermal40x30'] as const;
export type LabelLayout = (typeof LABEL_LAYOUTS)[number];

/* ------------------------------------------------------------------ reports (GET API.inventory.report(kind)) */

export const INV_REPORTS = ['stock', 'sales', 'free', 'low', 'moves'] as const;
export type InvReportKind = (typeof INV_REPORTS)[number];

/** The cost columns (`avgCost`, `value`, `cost`, `margin`) are null without report:finance. */
export interface InvStockRow {
  itemId: number;
  code: string;
  name: string;
  kind: InvItemKind;
  barcode: string;
  onHand: number;
  reserved: number;
  available: number;
  reorderLevel: number;
  price: number;
  avgCost: number | null;
  value: number | null;
}
/** Sales in the period (student sales and walk-ins, less returns): quantities, revenue and, with report:finance, cost. */
export interface InvSalesRow {
  itemId: number;
  code: string;
  name: string;
  soldQty: number;
  freeQty: number;
  returnedQty: number;
  revenue: number;
  walkInRevenue: number;
  cost: number | null;
  margin: number | null;
}
/** Free copies handed over in the period, per group and item. */
export interface InvFreeRow {
  groupId: number | null;
  groupName: string | null;
  itemId: number;
  name: string;
  given: number;
  /** active members of the group now (0 without a group) */
  members: number;
}
export interface InvReport {
  kind: InvReportKind;
  from: string | null;
  to: string | null;
  /** the user may see cost columns (report:finance) */
  costs: boolean;
  rows: InvStockRow[] | InvSalesRow[] | InvFreeRow[] | InvMoveRow[];
  /** more rows than INV_LIMITS.reportRowsMax matched */
  truncated: boolean;
}

/* ------------------------------------------------------------------ the printed slip (GET API.inventory.slip(id)) */

/**
 * The paper the reception prints for an order without a student receipt: the hand-over slip «إيصال تسليم» (free copies;
 * a paid sale prints the normal receipt) or the walk-in sale «إيصال بيع» WS-… and its return.
 */
export interface BookSlipData {
  kind: 'handover' | 'walk_in' | 'walk_in_return';
  center: { nameAr: string; nameEn: string | null; logoUrl: string | null; phone: string | null; address: string | null; footer: string | null; paper: ReceiptPaper };
  /** BO-… (hand-over) or WS-… (walk-in) */
  no: string;
  orderNo: string;
  /** ISO */
  at: string;
  student: { code: string; name: string } | null;
  buyer: { name: string | null; phone: string | null } | null;
  lines: { name: string; qty: number; free: boolean; unitPrice: number; amount: number }[];
  total: number;
  method: string | null;
  by: string | null;
}

/* ------------------------------------------------------------------ portal «كتبي» (GET API.portal.student(id).books) */

/**
 * The guardian's / student's «كتبي»: names, quantities, free or not, the status — prices (`price`, `amount`) only while
 * the center shows money (`showMoney`); never an address, a phone or a staff name.
 */
export interface PortalBooksResponse {
  orders: PortalBookOrder[];
  /** free copies handed over */
  given: { name: string; date: string }[];
}
export interface PortalBookOrder {
  orderNo: string;
  date: string;
  status: InvOrderStatus;
  lines: { name: string; qty: number; free: boolean; price?: number }[];
  amount?: number;
}

/* ------------------------------------------------------------------ notifications */

/** `stock.low` (staff; stock:manage): an item's available stock fell to its reorder level. Params: itemId, itemName, available, reorderLevel. */
export interface StockLowParams {
  itemId: number;
  itemName: string;
  available: number;
  reorderLevel: number;
}

/* ------------------------------------------------------------------ errors */

/** Error codes of API.inventory (ApiError.code), thrown with tableError(INV_ERRORS, code). */
export const INV_ERRORS = {
  inv_item_not_found: { status: 404, message: { ar: 'هذا الصنف غير موجود.', en: 'Item not found.' } },
  /** details {itemId} */
  inv_item_inactive: { status: 409, message: { ar: 'هذا الصنف مؤرشف ولا يمكن بيعه.', en: 'This item is archived and cannot be sold.' } },
  /** details {itemId, available} */
  inv_insufficient_stock: { status: 409, message: { ar: 'الكمية المتاحة في المخزن لا تكفي.', en: 'Not enough stock.' } },
  /** details {total, prices: [{itemId, price}]} — the screen showed another total */
  inv_price_changed: { status: 409, message: { ar: 'تغيّر سعر بعض الأصناف. راجع الإجمالي الجديد ثم أكّد مرة أخرى.', en: 'Some prices changed. Check the new total and confirm again.' } },
  /** details {itemId} */
  inv_free_not_eligible: { status: 422, message: { ar: 'الطالب غير مستحق لنسخة مجانية من هذا الصنف.', en: 'The student is not eligible for a free copy of this item.' } },
  /** details {itemId} */
  inv_free_given: { status: 409, message: { ar: 'تم تسليم النسخة المجانية من هذا الصنف للطالب من قبل.', en: 'The free copy of this item was already handed to the student.' } },
  inv_free_qty: { status: 422, message: { ar: 'النسخة المجانية واحدة فقط لكل طالب.', en: 'A free copy is one copy per student.' } },
  inv_walk_in_free: { status: 422, message: { ar: 'لا توجد نسخ مجانية في البيع السريع.', en: 'There are no free copies in a quick sale.' } },
  inv_buyer_invalid: { status: 422, message: { ar: 'اختر الطالب أو البيع السريع.', en: 'Choose the student or a quick sale.' } },
  /** a paid line or a walk-in sale without payment:collect */
  inv_paid_needs_collect: { status: 403, message: { ar: 'لا تملك صلاحية تحصيل المدفوعات: يمكنك تسليم النسخ المجانية فقط.', en: 'You cannot collect payments: you can only hand over free copies.' } },
  inv_method_required: { status: 422, message: { ar: 'اختر طريقة الدفع.', en: 'Choose the payment method.' } },
  inv_shipping_unavailable: { status: 422, message: { ar: 'الشحن غير متاح بعد.', en: 'Shipping is not available yet.' } },
  inv_lines_empty: { status: 422, message: { ar: 'أضف صنفًا واحدًا على الأقل.', en: 'Add at least one item.' } },
  /** details {itemId} */
  inv_line_duplicate: { status: 422, message: { ar: 'الصنف مكرر في الطلب.', en: 'The item is listed twice.' } },
  inv_order_not_found: { status: 404, message: { ar: 'هذا الطلب غير موجود.', en: 'Order not found.' } },
  /** details {status} */
  inv_order_state: { status: 409, message: { ar: 'لا يمكن تنفيذ هذا الإجراء على الطلب في حالته الحالية.', en: 'This cannot be done to the order in its current status.' } },
  /** details {lineId} */
  inv_return_qty: { status: 422, message: { ar: 'الكمية المرتجعة أكبر من الكمية المسلّمة.', en: 'The returned quantity is more than what was delivered.' } },
  /** a walk-in return without payment:refund */
  inv_return_needs_refund: { status: 403, message: { ar: 'رد المبلغ نقدًا يحتاج صلاحية استرداد المبالغ.', en: 'Paying the money back needs the refund permission.' } },
  inv_barcode_invalid: { status: 422, message: { ar: 'الرمز الشريطي غير صحيح. راجع الأرقام أو اتركه فارغًا لإنشاء رمز شريطي داخلي.', en: 'The barcode is not valid. Check the digits or leave it empty for an internal barcode.' } },
  inv_barcode_taken: { status: 409, message: { ar: 'هذا الرمز الشريطي مستخدم لصنف آخر.', en: 'This barcode belongs to another item.' } },
  /** an engine delete of an item that has moves, orders or grants; details {itemIds} */
  inv_item_in_use: { status: 409, message: { ar: 'لا يمكن حذف صنف له حركات مخزون أو طلبات. يمكنك أرشفته بدلًا من حذفه.', en: 'An item with stock moves or orders cannot be deleted. Archive it instead.' } },
  inv_free_needs_link: { status: 422, message: { ar: 'الصنف المجاني يجب أن يرتبط بمجموعة أو مادة أو صف دراسي.', en: 'A free item must be linked to a group, a subject or a grade.' } },
  inv_free_item_link: {
    status: 409,
    message: {
      ar: 'لا يمكن الحذف: يوجد صنف مجاني مرتبط بهذا السجل وحده. اربط الصنف بسجل آخر أو ألغِ اختيار «نسخة مجانية للمشتركين» ثم احذف.',
      en: 'Cannot delete: a free item is linked to this record only. Link the item to another record or clear “Free copy for enrolled students”, then delete.',
    },
  },
  /** an adjustment or a count that would leave less than zero (the item does not allow negative stock); details {itemId, onHand} */
  inv_negative_stock: { status: 409, message: { ar: 'لا يمكن أن يصبح الرصيد أقل من صفر لهذا الصنف.', en: 'The stock of this item cannot go below zero.' } },
  inv_stock_reserved: {
    status: 409,
    message: {
      ar: 'لا يمكن أن يقل الرصيد عن الكمية المحجوزة لطلبات جاهزة للاستلام. ألغِ الطلب أو سلّمه أولًا، أو سجّل جردًا.',
      en: 'The stock cannot go below what ready orders hold. Cancel or deliver the order first, or post a stock count.',
    },
  },
  inv_count_not_found: { status: 404, message: { ar: 'هذا الجرد غير موجود.', en: 'Stock count not found.' } },
  inv_count_closed: { status: 409, message: { ar: 'تم ترحيل هذا الجرد أو إلغاؤه من قبل.', en: 'This stock count was already posted or cancelled.' } },
  inv_supplier_not_found: { status: 404, message: { ar: 'هذا المورد غير موجود.', en: 'Supplier not found.' } },
  inv_date_future: { status: 422, message: { ar: 'لا يمكن أن يكون التاريخ بعد اليوم.', en: 'The date cannot be in the future.' } },
  inv_idempotency_key_required: { status: 400, message: { ar: 'حدث خطأ في الطلب. أعد تحميل الصفحة وحاول مرة أخرى.', en: 'The Idempotency-Key header is required.' } },
  /** details {fields, orderNo} */
  inv_idempotency_mismatch: {
    status: 409,
    message: {
      ar: 'تم تسجيل هذه العملية من قبل ببيانات مختلفة. افتح الطلب وتأكد منه قبل تسجيله مرة أخرى.',
      en: 'This operation was already recorded with different details; check the order before recording it again.',
    },
  },
} as const satisfies Record<string, { status: number; message: L }>;
export type InvErrorCode = keyof typeof INV_ERRORS;

/** The message of 409 inv_free_item_link naming the free items that would be left without a link. */
export function freeItemLinkMessage(names: readonly string[]): L {
  const ar = names.map((n) => `«${n}»`).join('، ');
  const en = names.map((n) => `“${n}”`).join(', ');
  return names.length === 1
    ? {
      ar: `لا يمكن الحذف: الصنف المجاني ${ar} مرتبط بهذا السجل وحده. اربطه بسجل آخر أو ألغِ اختيار «نسخة مجانية للمشتركين» فيه ثم احذف.`,
      en: `Cannot delete: the free item ${en} is linked to this record only. Link it to another record or clear “Free copy for enrolled students” on it, then delete.`,
    }
    : {
      ar: `لا يمكن الحذف: الأصناف المجانية ${ar} مرتبطة بهذا السجل وحده. اربطها بسجل آخر أو ألغِ اختيار «نسخة مجانية للمشتركين» فيها ثم احذف.`,
      en: `Cannot delete: the free items ${en} are linked to this record only. Link them to another record or clear “Free copy for enrolled students” on them, then delete.`,
    };
}
