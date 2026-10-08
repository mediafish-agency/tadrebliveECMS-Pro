/** Printing the cards page: the global @page rule of its layout (one <style> in <head>, kept in sync, removed on leave). */
import { cardsPageCss, type CardsLayout } from './card-layout';

const PAGE_STYLE_ID = 'ecms-cards-page';

export function syncCardsPageStyle(doc: Document, layout: CardsLayout): void {
  let el = doc.getElementById(PAGE_STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = doc.createElement('style');
    el.id = PAGE_STYLE_ID;
    doc.head.appendChild(el);
  }
  el.textContent = cardsPageCss(layout);
}

export function removeCardsPageStyle(doc: Document): void {
  doc.getElementById(PAGE_STYLE_ID)?.remove();
}
