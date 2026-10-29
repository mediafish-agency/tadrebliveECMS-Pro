/**
 * «الكتب والمذكرات» (API.inventory.*, inventory.ts; docs/INVENTORY.md). Never for a teacher-limited user, whatever the
 * roles grant (each check goes through canSellBooks / canReturnBooks / canManageStock / canSeeInventory):
 *   GET  pos/catalog, pos/students/:id      book:sell
 *   POST checkout                            book:sell (+ payment:collect when a line is paid or the buyer is a walk-in)
 *   POST orders, orders/:id/deliver|cancel   book:sell (deliver: + payment:collect when paid)
 *   POST orders/:id/return                   book:return (a walk-in's cash back: + payment:refund)
 *   GET  orders/:id, orders/:id/slip         inv-order:read or book:sell
 *   GET  students/:id/books                  student:read + (book:sell or inv-order:read)
 *   POST receipts, adjustments, counts…      stock:manage
 *   GET  items/:id/card, labels, reports/:k  inv-item:read (or book:sell / stock:manage); cost columns with report:finance
 *                                            (canSeeCosts); reports/sales (revenue) with canSeeBookSales
 * The money writes need an Idempotency-Key header (400 inv_idempotency_key_required).
 */
import { Body, Controller, ForbiddenException, Get, Headers, HttpCode, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import type { z } from 'zod';
import {
  INV_ERRORS, canManageStock, canTransferCash, canRefund, canReturnBooks, canSeeBookSales, canSeeCosts, canSeeInventory, canSellBooks, canSellPaidBooks, isTeacherLimited,
  type BookSlipData, type CheckoutResponse, type GoodsReceiptResponse, type InvCountDto, type InvOrderDto, type InvReport, type ItemStockCard,
  type LabelItem, type PosBookItem, type PosBooksCard, type ReturnResponse, type StudentBooks,
} from '@ecms/shared';
import { Can } from '../auth/decorators.js';
import { tableError } from '../core/http/errors.js';
import { ZodPipe } from '../core/http/zod.pipe.js';
import { can, ctx, currentUser, runInTx, tdb } from '../core/tenancy/tenant-context.js';
import { actor } from '../modules/billing/access.js';
import {
  AdjustSchema, CancelOrderSchema, CatalogQuerySchema, CheckoutSchema, CountCreateSchema, CountLinesSchema, DeliverSchema, GoodsReceiptSchema, KeySchema,
  LabelsQuerySchema, PreOrderSchema, ReportKindSchema, ReportQuerySchema, ReturnSchema, SlipQuerySchema,
} from './inventory.schemas.js';
import { bookSlip, orderDto, posBooksCard, posCatalog, studentBooks } from './reads.js';
import { inventoryReport } from './reports.js';
import { cancelOrder, checkout, createPreOrder, deliverOrder, returnOrder } from './sales.js';
import { adjust, cancelCount, countDto, createCount, itemCard, labelItems, postCount, receiveGoods, saveCountLines } from './stock-ops.js';

const forbidden = (permission: string) => new ForbiddenException({ code: 'forbidden', details: { permission } });

function assertSell(): void {
  if (!canSellBooks(currentUser())) throw forbidden('book:sell');
}
function assertStock(): void {
  if (!canManageStock(currentUser())) throw forbidden('stock:manage');
}
/** inv-order:read or book:sell; never a teacher-limited user (an order is money). */
function assertOrderRead(): void {
  const u = currentUser();
  if (isTeacherLimited(u) || !(can('inv-order:read') || canSellBooks(u))) throw forbidden('inv-order:read|book:sell');
}
/** The inventory's lists, the item card, labels, reports: inv-item:read or an inventory permission; never teacher-limited. */
function assertInventoryRead(): void {
  const u = currentUser();
  if (!canSeeInventory(u) || !(can('inv-item:read') || canSellBooks(u) || canManageStock(u))) throw forbidden('inv-item:read');
}

function key(raw: string | undefined): string {
  const parsed = KeySchema.safeParse(raw);
  if (!parsed.success) throw tableError(INV_ERRORS, 'inv_idempotency_key_required');
  return parsed.data;
}

@Controller('api/inventory')
export class InventoryController {
  /* ------------------------------------------------------------------ the reception */

  /** GET /api/inventory/pos/catalog?q=&barcode= — the catalog search, or the item of a scanned barcode. */
  @Get('pos/catalog')
  catalog(@Query(new ZodPipe(CatalogQuerySchema)) q: z.infer<typeof CatalogQuerySchema>): Promise<PosBookItem[]> {
    assertSell();
    return posCatalog(tdb(), q, ctx().lang);
  }

  /** GET /api/inventory/pos/students/:id — the student's «الكتب» card. */
  @Get('pos/students/:studentId')
  posStudent(@Param('studentId', ParseIntPipe) studentId: number): Promise<PosBooksCard> {
    assertSell();
    return posBooksCard(tdb(), studentId, ctx().lang);
  }

  /** POST /api/inventory/checkout — a sale / hand-over at the reception, or a walk-in sale «بيع سريع». */
  @Post('checkout')
  @Can('book:sell')
  checkout(@Body(new ZodPipe(CheckoutSchema)) body: z.infer<typeof CheckoutSchema>, @Headers('idempotency-key') rawKey?: string): Promise<CheckoutResponse> {
    assertSell();
    const k = key(rawKey);
    const who = actor();
    const collect = canSellPaidBooks(currentUser());
    return runInTx((tx) => checkout(tx, body, k, who, { collect }));
  }

  /* ------------------------------------------------------------------ orders */

  /** POST /api/inventory/orders — a pre-order (reserved now, or waiting for stock). */
  @Post('orders')
  @Can('book:sell')
  async preOrder(@Body(new ZodPipe(PreOrderSchema)) body: z.infer<typeof PreOrderSchema>): Promise<InvOrderDto> {
    assertSell();
    const who = actor();
    const id = await runInTx((tx) => createPreOrder(tx, body, who));
    return orderDto(tdb(), id, ctx().lang);
  }

  @Get('orders/:id')
  order(@Param('id', ParseIntPipe) id: number): Promise<InvOrderDto> {
    assertOrderRead();
    return orderDto(tdb(), id, ctx().lang);
  }

  /** POST /api/inventory/orders/:id/deliver — «تسليم» a ready pre-order (the money is taken now). */
  @Post('orders/:id/deliver')
  @HttpCode(200)
  @Can('book:sell')
  deliver(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(DeliverSchema)) body: z.infer<typeof DeliverSchema>, @Headers('idempotency-key') rawKey?: string): Promise<CheckoutResponse> {
    assertSell();
    const k = key(rawKey);
    const who = actor();
    const collect = canSellPaidBooks(currentUser());
    return runInTx((tx) => deliverOrder(tx, id, body, k, who, { collect }));
  }

  /** POST /api/inventory/orders/:id/cancel — «إلغاء الطلب» (not delivered yet). */
  @Post('orders/:id/cancel')
  @HttpCode(200)
  @Can('book:sell')
  async cancel(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(CancelOrderSchema)) body: z.infer<typeof CancelOrderSchema>): Promise<InvOrderDto> {
    assertSell();
    const who = actor();
    await runInTx((tx) => cancelOrder(tx, id, body.reason, who));
    return orderDto(tdb(), id, ctx().lang);
  }

  /** POST /api/inventory/orders/:id/return — «إرجاع» delivered lines (restock or write off; the money becomes credit). */
  @Post('orders/:id/return')
  @HttpCode(200)
  @Can('book:return')
  returnLines(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(ReturnSchema)) body: z.infer<typeof ReturnSchema>, @Headers('idempotency-key') rawKey?: string): Promise<ReturnResponse> {
    if (!canReturnBooks(currentUser())) throw forbidden('book:return');
    const k = key(rawKey);
    const who = actor();
    const refund = canRefund(currentUser());
    return runInTx((tx) => returnOrder(tx, id, body, k, who, { collect: false, refund }));
  }

  /** GET /api/inventory/orders/:id/slip?cashSaleId= — the hand-over slip or the walk-in sale / return to print. */
  @Get('orders/:id/slip')
  slip(@Param('id', ParseIntPipe) id: number, @Query(new ZodPipe(SlipQuerySchema)) q: z.infer<typeof SlipQuerySchema>): Promise<BookSlipData> {
    assertOrderRead();
    return bookSlip(tdb(), id, q.cashSaleId ?? null, ctx().lang);
  }

  /** GET /api/inventory/students/:id/books — the student page's «الكتب». */
  @Get('students/:studentId/books')
  studentBooks(@Param('studentId', ParseIntPipe) studentId: number): Promise<StudentBooks> {
    assertOrderRead();
    if (!can('student:read')) throw forbidden('student:read');
    return studentBooks(tdb(), studentId, ctx().lang);
  }

  /* ------------------------------------------------------------------ stock */

  /** POST /api/inventory/receipts — «استلام بضاعة». */
  @Post('receipts')
  @Can('stock:manage')
  receive(@Body(new ZodPipe(GoodsReceiptSchema)) body: z.infer<typeof GoodsReceiptSchema>): Promise<GoodsReceiptResponse> {
    assertStock();
    const who = actor();
    // «الحسابات»: paying a receipt from a treasury is a cash movement — any treasury with cash:transfer, else the main one only
    const anyTreasury = canTransferCash(currentUser());
    return runInTx((tx) => receiveGoods(tx, body, who, { anyTreasury }));
  }

  /** POST /api/inventory/adjustments — «تسوية» / «إعدام تالف»; answers the item's new card. */
  @Post('adjustments')
  @HttpCode(200)
  @Can('stock:manage')
  async adjust(@Body(new ZodPipe(AdjustSchema)) body: z.infer<typeof AdjustSchema>): Promise<ItemStockCard> {
    assertStock();
    const who = actor();
    await runInTx((tx) => adjust(tx, body, who));
    return itemCard(tdb(), body.itemId, { lang: ctx().lang, costs: canSeeCosts(currentUser()) });
  }

  /** POST /api/inventory/counts — «جرد جديد». */
  @Post('counts')
  @Can('stock:manage')
  async createCount(@Body(new ZodPipe(CountCreateSchema)) body: z.infer<typeof CountCreateSchema>): Promise<InvCountDto> {
    assertStock();
    const who = actor();
    const id = await runInTx((tx) => createCount(tx, body, who));
    return countDto(tdb(), id, ctx().lang);
  }

  @Get('counts/:id')
  count(@Param('id', ParseIntPipe) id: number): Promise<InvCountDto> {
    const u = currentUser();
    if (!canManageStock(u) && !(can('inv-count:read') && !isTeacherLimited(u))) throw forbidden('stock:manage|inv-count:read');
    return countDto(tdb(), id, ctx().lang);
  }

  @Put('counts/:id')
  @Can('stock:manage')
  async saveCount(@Param('id', ParseIntPipe) id: number, @Body(new ZodPipe(CountLinesSchema)) body: z.infer<typeof CountLinesSchema>): Promise<InvCountDto> {
    assertStock();
    const who = actor();
    await runInTx((tx) => saveCountLines(tx, id, body, who));
    return countDto(tdb(), id, ctx().lang);
  }

  /** POST /api/inventory/counts/:id/post — «ترحيل الجرد». */
  @Post('counts/:id/post')
  @HttpCode(200)
  @Can('stock:manage')
  async postCount(@Param('id', ParseIntPipe) id: number): Promise<InvCountDto> {
    assertStock();
    const who = actor();
    const posted = await runInTx((tx) => postCount(tx, id, who));
    return { ...(await countDto(tdb(), id, ctx().lang)), requeuedOrders: posted.requeuedOrders };
  }

  @Post('counts/:id/cancel')
  @HttpCode(200)
  @Can('stock:manage')
  async cancelCount(@Param('id', ParseIntPipe) id: number): Promise<InvCountDto> {
    assertStock();
    const who = actor();
    await runInTx((tx) => cancelCount(tx, id, who));
    return countDto(tdb(), id, ctx().lang);
  }

  /* ------------------------------------------------------------------ the item, labels, reports */

  /** GET /api/inventory/items/:id/card — the item form's «المخزون» panel. */
  @Get('items/:itemId/card')
  card(@Param('itemId', ParseIntPipe) itemId: number): Promise<ItemStockCard> {
    assertInventoryRead();
    return itemCard(tdb(), itemId, { lang: ctx().lang, costs: canSeeCosts(currentUser()) });
  }

  /** GET /api/inventory/labels?ids=1,2 — what /print/labels prints. */
  @Get('labels')
  labels(@Query(new ZodPipe(LabelsQuerySchema)) q: z.infer<typeof LabelsQuerySchema>): Promise<LabelItem[]> {
    assertInventoryRead();
    return labelItems(tdb(), q.ids, ctx().lang);
  }

  /** GET /api/inventory/reports/:kind?from=&to= — stock | sales | free | low | moves. */
  @Get('reports/:kind')
  report(@Param('kind', new ZodPipe(ReportKindSchema)) kind: z.infer<typeof ReportKindSchema>, @Query(new ZodPipe(ReportQuerySchema)) q: z.infer<typeof ReportQuerySchema>): Promise<InvReport> {
    assertInventoryRead();
    // the sales report is revenue: money rights (report:finance, or inv-order:read with the balances)
    if (kind === 'sales' && !canSeeBookSales(currentUser())) throw forbidden('report:finance');
    return inventoryReport(tdb(), kind, { from: q.from ?? null, to: q.to ?? null, lang: ctx().lang, costs: canSeeCosts(currentUser()) });
  }
}
