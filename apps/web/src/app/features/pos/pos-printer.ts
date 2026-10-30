import { DOCUMENT, Injectable, Injector, inject, signal } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import type { BookSlipData, CashDocKind, CashVoucherData, CashierSummary, ReceiptData, ReceiptPaper, ShiftReport } from '@ecms/shared';
import { BillingApi } from '../payments/billing-api';
import { InventoryApi } from '../inventory/inventory-api';
import { CashApi } from './cash-api';
import { printWhenReady, removePageStyle, syncPageStyle } from '../payments/receipt-print';

/** What the page's print-only slot holds while one job prints. */
export type PosPrintJob =
  | { kind: 'receipt'; paper: ReceiptPaper; data: ReceiptData }
  | { kind: 'slip'; paper: ReceiptPaper; data: CashierSummary; centerName: string }
  /** «الكتب والمذكرات»: the hand-over slip, the walk-in sale or its return (BookSlipDocument) */
  | { kind: 'book-slip'; paper: ReceiptPaper; data: BookSlipData }
  /** «الحسابات»: a cash document's voucher «إذن صرف / قبض / إيداع / سحب» (CashVoucherDocument) */
  | { kind: 'voucher'; paper: ReceiptPaper; data: CashVoucherData }
  /** «وردية الصندوق»: the shift report (ShiftSlip) */
  | { kind: 'shift'; paper: ReceiptPaper; data: ShiftReport; centerName: string };

/** One print's wait for `afterprint`: `arm()` once print() returned, `cancel()` stops listening. */
interface PrintWait {
  done: Promise<void>;
  arm: () => void;
  cancel: () => void;
}

/** After print() returns, `afterprint` normally fires at once; a stubbed or odd print() gets this long. */
export const AFTERPRINT_FALLBACK_MS = 10_000;

/**
 * The reception screen's printer: ONE job at a time, in order (two quick payments never mix their receipts). Each job
 * fetches what it prints, renders it in the page's print-only slot — a direct child of the page, never inside a Taiga
 * dialog (the print styles hide `tui-popups`) — sets the paper's @page rule, prints once the fonts and images are
 * ready, and cleans up on `afterprint`. Never `window.open`: under Chrome's --kiosk a new window cannot be closed.
 * Under --kiosk-printing the print goes straight to the default printer (docs/POS-SETUP.md); in the desktop app with silent
 * printing on, to this PC's chosen printer (receipt-print.ts printPage).
 * Provided by the page (PosPage), which renders `job()` and says where the slot is (`attach`).
 */
@Injectable()
export class PosPrinter {
  private readonly doc = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly billing = inject(BillingApi);
  private readonly inventory = inject(InventoryApi);
  private readonly cash = inject(CashApi);
  private readonly transloco = inject(TranslocoService);

  /** the job on paper now (the slot renders it), null between jobs */
  readonly job = signal<PosPrintJob | null>(null);
  /** jobs waiting or printing */
  readonly busy = signal(0);

  private queue: (() => Promise<PosPrintJob | null>)[] = [];
  private running = false;
  private slot: () => ParentNode | null = () => null;
  private paperOverride: () => ReceiptPaper | null = () => null;
  private onError: (e: unknown) => void = () => undefined;
  private fullscreen: { suspend(): Promise<void>; resume(): void } | null = null;
  private lastPaper: ReceiptPaper | null = null;
  private destroyed = false;

  /**
   * The page: where its print slot is, this desk's paper (null = the center's), and how to report a job that failed
   * (the receipt could not be fetched…).
   */
  attach(opts: {
    slot: () => ParentNode | null;
    paper: () => ReceiptPaper | null;
    onError: (e: unknown) => void;
    /** the page's full screen (AutoFullscreen): left while printing, else a long print keeps one screen's height */
    fullscreen?: { suspend(): Promise<void>; resume(): void };
  }): void {
    this.slot = opts.slot;
    this.paperOverride = opts.paper;
    this.onError = opts.onError;
    this.fullscreen = opts.fullscreen ?? null;
  }

  /** A payment's receipt (GET /api/payments/:id/receipt), on this desk's paper or the center's. */
  receipt(paymentId: number): void {
    this.enqueue(async () => {
      // the receipt's own texts (payments scope) must be there before a silent print
      await this.ensureScope('payments');
      const data = await firstValueFrom(this.billing.receipt(paymentId));
      const paper = this.paperOverride() ?? data.center.receiptPaper ?? 'a5';
      this.lastPaper = paper;
      return { kind: 'receipt', paper, data };
    });
  }

  /**
   * A book order's paper without a student receipt (GET API.inventory.slip): the hand-over slip of free copies, the walk-in
   * sale «إيصال بيع» or — with `cashSaleId` — its return, on this desk's paper or the center's.
   */
  bookSlip(orderId: number, cashSaleId?: number | null): void {
    this.enqueue(async () => {
      // the slip's own texts (inventory scope) must be there before a silent print
      await this.ensureScope('inventory');
      const data = await firstValueFrom(this.inventory.slip(orderId, cashSaleId));
      const paper = this.paperOverride() ?? data.center.paper ?? '80mm';
      this.lastPaper = paper;
      return { kind: 'book-slip', paper, data };
    });
  }

  /** The «ملخص اليوم» closing slip, on this desk's paper (else the last receipt's, else the center's, else 80 mm). */
  slip(data: CashierSummary, centerName: string, centerPaper: ReceiptPaper | null): void {
    this.enqueue(async () => {
      await this.ensureScope('pos');
      return { kind: 'slip', paper: this.paperOverride() ?? this.lastPaper ?? centerPaper ?? '80mm', data, centerName };
    });
  }

  /** A cash document's voucher (GET API.acc.voucher), on this desk's paper or the center's. */
  voucher(kind: CashDocKind, id: number): void {
    this.enqueue(async () => {
      await this.ensureScope('pos');
      const data = await firstValueFrom(this.cash.voucher(kind, id));
      const paper = this.paperOverride() ?? (data.center.receiptPaper as ReceiptPaper | null) ?? '80mm';
      this.lastPaper = paper;
      return { kind: 'voucher', paper, data };
    });
  }

  /** The shift report «تقرير وردية الصندوق», on this desk's paper (else the last receipt's, else the center's, else 80 mm). */
  shift(data: ShiftReport, centerName: string, centerPaper: ReceiptPaper | null): void {
    this.enqueue(async () => {
      await this.ensureScope('pos');
      return { kind: 'shift', paper: this.paperOverride() ?? this.lastPaper ?? centerPaper ?? '80mm', data, centerName };
    });
  }

  /** The page is going away: drop what is waiting; the job on paper finishes. */
  destroy(): void {
    this.destroyed = true;
    this.queue = [];
    removePageStyle(this.doc);
  }

  private enqueue(make: () => Promise<PosPrintJob | null>): void {
    if (this.destroyed) return;
    this.queue.push(make);
    this.busy.update((n) => n + 1);
    void this.run();
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    // full screen is left once for the whole queue and comes back when it is empty (no flicker between receipts)
    let suspended = false;
    try {
      while (this.queue.length && !this.destroyed) {
        const make = this.queue.shift()!;
        let printed: PrintWait | null = null;
        try {
          const job = await make();
          if (!job || this.destroyed) continue;
          this.job.set(job);
          if (!suspended && this.fullscreen) {
            suspended = true;
            await this.fullscreen.suspend();
          }
          syncPageStyle(this.doc, job.paper);
          // listen before print(): Chrome fires afterprint before print() returns
          printed = this.afterPrint();
          await printWhenReady(this.injector, () => this.slot(), { document: true });
          printed.arm();
          await printed.done;
        } catch (e) {
          this.onError(e);
        } finally {
          printed?.cancel();
          removePageStyle(this.doc);
          this.job.set(null);
          this.busy.update((n) => Math.max(0, n - 1));
        }
      }
    } finally {
      this.running = false;
      if (suspended) this.fullscreen?.resume();
      // dropped jobs (destroy) no longer count
      if (!this.queue.length) this.busy.set(0);
    }
  }

  /** `done` resolves on the window's `afterprint`, or AFTERPRINT_FALLBACK_MS after `arm()` (print() returned). */
  private afterPrint(): PrintWait {
    const win = this.doc.defaultView;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let finished = false;
    let resolve!: () => void;
    const done = new Promise<void>((r) => (resolve = r));
    const finish = () => {
      finished = true;
      win?.removeEventListener('afterprint', finish);
      if (timer) clearTimeout(timer);
      timer = null;
      resolve();
    };
    win?.addEventListener('afterprint', finish);
    // Chrome fires afterprint before print() returns: then there is nothing left to wait for
    const arm = () => {
      if (!finished) timer ??= setTimeout(finish, AFTERPRINT_FALLBACK_MS);
    };
    return { done, arm, cancel: finish };
  }

  private async ensureScope(scope: string): Promise<void> {
    try {
      await firstValueFrom(this.transloco.load(`${scope}/${this.transloco.getActiveLang()}`));
    } catch {
      /* printed with the fallback texts */
    }
  }
}
