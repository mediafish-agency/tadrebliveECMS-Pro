/** Printing a receipt: the global @page rule of its paper, and print() once everything on it can be drawn. */
import { DOCUMENT, type Injector, afterNextRender } from '@angular/core';
import type { ReceiptPaper } from '@ecms/shared';
import { DESKTOP_PRINT_PATH, desktopPrintsNatively } from '../../core/context/desktop-shell';
import { pageCss } from './receipt-format';

const PAGE_STYLE_ID = 'ecms-receipt-page';
/** Fonts and each image get this long; the print goes on without what is still missing. */
const WAIT_MS = 3000;

/** @page must be global CSS: one <style> in <head>, kept in sync with the paper. */
export function syncPageStyle(doc: Document, paper: ReceiptPaper): void {
  let el = doc.getElementById(PAGE_STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = doc.createElement('style');
    el.id = PAGE_STYLE_ID;
    doc.head.appendChild(el);
  }
  el.textContent = pageCss(paper);
}

export function removePageStyle(doc: Document): void {
  doc.getElementById(PAGE_STYLE_ID)?.remove();
}

const settle = (p: Promise<unknown> | undefined, ms = WAIT_MS): Promise<void> =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    void (p ?? Promise.resolve()).catch(() => undefined).finally(() => {
      clearTimeout(timer);
      resolve();
    });
  });

/**
 * Print the page once. Exactly one of two paths, never both, so a job makes one paper: the desktop app with silent printing on
 * prints it on this PC's receipt printer when asked through `window.open` (it cancels the window; docs in
 * apps/desktop/src-tauri/src/print.rs); everything else is `window.print()`.
 */
export function printPage(win: (Window & typeof globalThis) | null | undefined, opts: { document?: boolean } = {}): void {
  if (opts.document && desktopPrintsNatively(win)) win?.open(DESKTOP_PRINT_PATH, '_blank', 'noopener');
  else win?.print();
}

/**
 * After the next render: the fonts, then every <img> under `root` decoded (the logo, the QR, the tadreb.live mark;
 * failures ignored), then one frame for layout, then the print dialog. `document`: a receipt-printer document (a receipt, a
 * voucher, a slip, a shift report), which the desktop app may print silently; cards and labels never pass it, so they
 * can never land on the receipt roll.
 */
export async function printWhenReady(injector: Injector, root: () => ParentNode | null | undefined, opts: { document?: boolean } = {}): Promise<void> {
  const doc = injector.get(DOCUMENT);
  await new Promise<void>((resolve) => afterNextRender({ read: () => resolve() }, { injector }));
  await settle(doc.fonts?.ready);
  const imgs = Array.from(root()?.querySelectorAll('img') ?? []);
  await Promise.all(imgs.map((img) => settle(img.decode())));
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  printPage(doc.defaultView, opts);
}
