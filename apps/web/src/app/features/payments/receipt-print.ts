/** Printing a receipt: the global @page rule of its paper, and print() once everything on it can be drawn. */
import { DOCUMENT, type Injector, afterNextRender } from '@angular/core';
import type { ReceiptPaper } from '@ecms/shared';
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
 * After the next render: the fonts, then every <img> under `root` decoded (the logo, the QR, the tadreb.live mark;
 * failures ignored), then one frame for layout, then the print dialog.
 */
export async function printWhenReady(injector: Injector, root: () => ParentNode | null | undefined): Promise<void> {
  const doc = injector.get(DOCUMENT);
  await new Promise<void>((resolve) => afterNextRender({ read: () => resolve() }, { injector }));
  await settle(doc.fonts?.ready);
  const imgs = Array.from(root()?.querySelectorAll('img') ?? []);
  await Promise.all(imgs.map((img) => settle(img.decode())));
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  doc.defaultView?.print();
}
