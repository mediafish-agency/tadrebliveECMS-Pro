/**
 * OWNER: W7 (Phase 4). Printing a login link's QR card: one card (the center's name, the QR, how to use it, its expiry)
 * appended to <body> for the print only — everything else on the page is hidden from the printer meanwhile — and taken
 * away after the print dialog. Built with DOM calls only (text through textContent, the QR an <img> of its data: URL),
 * one global <style> while printing (the receipts' approach: print rules must be global), no popup, no route.
 */
const CARD_CLASS = 'ecms-portal-print';
const STYLE_ID = 'ecms-portal-print-style';
/** the QR image gets this long to decode before the print goes on */
const WAIT_MS = 2000;

export interface PrintCard {
  dir: 'rtl' | 'ltr';
  lang: string;
  title: string;
  /** under the title: whose link it is (a masked number) */
  subtitle: string;
  qrSrc: string;
  qrAlt: string;
  /** how to use it / its expiry / the warning */
  lines: string[];
}

const CSS = `
@media screen { .${CARD_CLASS} { display: none !important; } }
@media print {
  body > *:not(.${CARD_CLASS}) { display: none !important; }
  .${CARD_CLASS} { display: flex !important; flex-direction: column; align-items: center; gap: 4mm; padding: 12mm 8mm; color: #000; background: #fff; text-align: center; }
  .${CARD_CLASS} h1 { margin: 0; font-size: 18pt; }
  .${CARD_CLASS} .sub { margin: 0; font-size: 12pt; direction: ltr; unicode-bidi: isolate; }
  .${CARD_CLASS} img { inline-size: 60mm; block-size: 60mm; image-rendering: pixelated; }
  .${CARD_CLASS} p { margin: 0; font-size: 11pt; max-inline-size: 120mm; line-height: 1.6; }
}`;

/** Remove the card and its style (after the print; also safe to call when nothing is there). */
export function removePrintCard(doc: Document): void {
  doc.getElementById(STYLE_ID)?.remove();
  doc.querySelectorAll(`.${CARD_CLASS}`).forEach((el) => el.remove());
}

/** Build the card into `doc` (not printed yet); returns its root. */
export function buildPrintCard(doc: Document, card: PrintCard): HTMLElement {
  removePrintCard(doc);
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  doc.head.appendChild(style);
  const root = doc.createElement('section');
  root.className = CARD_CLASS;
  root.setAttribute('dir', card.dir);
  root.setAttribute('lang', card.lang);
  const h1 = doc.createElement('h1');
  h1.textContent = card.title;
  const sub = doc.createElement('p');
  sub.className = 'sub';
  sub.textContent = card.subtitle;
  const img = doc.createElement('img');
  img.src = card.qrSrc;
  img.alt = card.qrAlt;
  root.append(h1, sub, img);
  for (const line of card.lines) {
    const p = doc.createElement('p');
    p.textContent = line;
    root.append(p);
  }
  doc.body.appendChild(root);
  return root;
}

/**
 * Print the card: built, its QR decoded (or WAIT_MS), the print dialog; cleaned up on `afterprint` (the caller also
 * calls removePrintCard when its dialog closes, so a later print — a receipt — never meets the card's rules).
 */
export async function printCard(doc: Document, card: PrintCard): Promise<void> {
  const root = buildPrintCard(doc, card);
  const img = root.querySelector('img');
  await Promise.race([img?.decode?.().catch(() => undefined) ?? Promise.resolve(), new Promise((r) => setTimeout(r, WAIT_MS))]);
  const win = doc.defaultView;
  win?.addEventListener('afterprint', () => removePrintCard(doc), { once: true });
  win?.print();
}
