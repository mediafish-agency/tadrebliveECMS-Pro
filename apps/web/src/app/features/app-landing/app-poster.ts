/**
 * OWNER: P8-W (Phase 8). Printing the center's «ECMS Pro» poster (Settings → «تطبيق المحمول»): one A4 page — the center's
 * name (and logo), the app's name and pitch, a large QR to `https://<primary host>/app`, three steps and the center's
 * address to type — appended to <body> for the print only (everything else is hidden from the printer meanwhile) and
 * taken away after the print dialog. DOM calls only (texts through textContent, images as <img>), one global <style>
 * while printing (print rules must be global), no popup, no route — the portal login card's approach (portal-print.ts).
 */
const POSTER_CLASS = 'ecms-app-poster';
const STYLE_ID = 'ecms-app-poster-style';
/** the images get this long to decode before the print goes on */
const WAIT_MS = 2000;

export interface AppPoster {
  dir: 'rtl' | 'ltr';
  lang: string;
  center: string;
  logoSrc: string | null;
  headline: string;
  lead: string;
  qrSrc: string;
  qrAlt: string;
  steps: string[];
  addressLabel: string;
  /** the center's primary host (LTR) */
  address: string;
}

const CSS = `
@media screen { .${POSTER_CLASS} { display: none !important; } }
@media print {
  @page { size: A4 portrait; margin: 12mm; }
  body > *:not(.${POSTER_CLASS}) { display: none !important; }
  .${POSTER_CLASS} { display: flex !important; flex-direction: column; align-items: center; gap: 6mm; padding: 6mm 4mm; color: #000; background: #fff;
    text-align: center; font-family: 'Rubik Variable', 'Rubik', system-ui, sans-serif; }
  .${POSTER_CLASS} .logo { max-block-size: 22mm; max-inline-size: 60mm; object-fit: contain; }
  .${POSTER_CLASS} .center { margin: 0; font-size: 20pt; font-weight: 600; }
  .${POSTER_CLASS} h1 { margin: 2mm 0 0; font-size: 34pt; font-weight: 700; color: #dc0022; }
  .${POSTER_CLASS} .lead { margin: 0; font-size: 16pt; max-inline-size: 150mm; line-height: 1.5; }
  .${POSTER_CLASS} .qr { inline-size: 110mm; block-size: 110mm; image-rendering: pixelated; }
  .${POSTER_CLASS} ol { margin: 0; padding-inline-start: 8mm; text-align: start; font-size: 14pt; line-height: 1.7; max-inline-size: 150mm; }
  .${POSTER_CLASS} .address-label { margin: 2mm 0 0; font-size: 12pt; }
  .${POSTER_CLASS} .address { margin: 0; font-size: 16pt; font-weight: 600; direction: ltr; unicode-bidi: isolate; }
}`;

/** Remove the poster and its style (after the print; also safe to call when nothing is there). */
export function removeAppPoster(doc: Document): void {
  doc.getElementById(STYLE_ID)?.remove();
  doc.querySelectorAll(`.${POSTER_CLASS}`).forEach((el) => el.remove());
}

/** Build the poster into `doc` (not printed yet); returns its root. */
export function buildAppPoster(doc: Document, p: AppPoster): HTMLElement {
  removeAppPoster(doc);
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  doc.head.appendChild(style);
  const root = doc.createElement('section');
  root.className = POSTER_CLASS;
  root.setAttribute('dir', p.dir);
  root.setAttribute('lang', p.lang);
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  if (p.logoSrc) {
    const logo = el('img', 'logo');
    logo.src = p.logoSrc;
    logo.alt = '';
    root.append(logo);
  }
  root.append(el('p', 'center', p.center), el('h1', '', p.headline), el('p', 'lead', p.lead));
  const qr = el('img', 'qr');
  qr.src = p.qrSrc;
  qr.alt = p.qrAlt;
  root.append(qr);
  const ol = el('ol', '');
  for (const s of p.steps) ol.append(el('li', '', s));
  root.append(ol, el('p', 'address-label', p.addressLabel), el('p', 'address', p.address));
  doc.body.appendChild(root);
  return root;
}

/** Print the poster: built, its images decoded (or WAIT_MS), the print dialog; cleaned up on `afterprint`. */
export async function printAppPoster(doc: Document, p: AppPoster): Promise<void> {
  const root = buildAppPoster(doc, p);
  const images = [...root.querySelectorAll('img')].map((img) => img.decode?.().catch(() => undefined) ?? Promise.resolve());
  await Promise.race([Promise.all(images), new Promise((r) => setTimeout(r, WAIT_MS))]);
  const win = doc.defaultView;
  win?.addEventListener('afterprint', () => removeAppPoster(doc), { once: true });
  win?.print();
}
