/**
 * The mock screens and small visuals (docs/DESIGN.md §9.6, §9.7): HTML/CSS reconstructions of the live app, framed in
 * CSS devices (browser, phone, the thermal paper, the printed card). Every drawing is decorative (`aria-hidden`) inside
 * a `<figure>` that names what it shows; nothing inside is focusable. Static markup from screens.ts / bento.ts / steps.ts,
 * compacted once per language.
 */
import type { BentoVisual, L, Lang, MockScreen, SignupMode, StepVisual } from '@ecms/shared';
import { attrs, html, trusted, type SafeHtml } from '../html.js';
import { t } from '../i18n.js';
import { BARCODE, QR, icon } from '../icons.js';
import { ACC_LABELS, ACC_PANELS } from './accounting.js';
import { BENTO_DRAWINGS } from './bento.js';
import {
  ACCOUNT_UI, ATTENDANCE_UI, CARD_UI, DASHBOARD_UI, KIOSK_UI, POS_UI, RECEIPT_UI, RESULTS_UI, SCREEN_LABELS, STAGE_TOAST, WHATSAPP_UI,
} from './screens.js';
import { CENTER_SITE_UI, CHAT_UI, P6_LABELS, PORTAL_CODE_UI, PORTAL_UI, STAGE_INBOX, SUBSCRIPTION_UI, WA_STATUS_UI, WA_TICKS_UI } from './screens-p6.js';
import { OTP_DRAWING, SLUG_DRAWING } from './steps.js';

/** The tadreb.live wordmark (CSS background `/brand/tadreb-live.png`). */
export const TADREB_LOGO = trusted('<span class="tl-logo" role="img" aria-label="tadreb.live"></span>');

/** The example center's address in every browser bar («مركز النور التعليمي», reserved slug `alnour`). */
const EXAMPLE_HOST = 'alnour.ecms.tadreb.live';

const cache = new Map<string, SafeHtml>();

/** A drawing as markup: markers filled, the source's line breaks between tags dropped (text keeps its own). */
function drawing(src: string, key: string): SafeHtml {
  let out = cache.get(key);
  if (!out) {
    out = trusted(src
      .replaceAll('<!--QR-->', QR.html).replaceAll('<!--BARCODE-->', BARCODE.html).replaceAll('<!--TADREB-->', TADREB_LOGO.html)
      .replace(/>\s*\n\s*</g, '><').trim());
    cache.set(key, out);
  }
  return out;
}

const pick = <T extends { ar: string; en: string }>(v: T, lang: Lang, key: string): SafeHtml => drawing(v[lang], `${key}:${lang}`);

/* ------------------------------------------------------------------ frames */

const browser = (path: string, ui: SafeHtml): SafeHtml => html`<div class="device-browser">${browserInner(path, ui)}</div>`;

const phone = (ui: SafeHtml): SafeHtml => html`<div class="device-phone"><span class="notch"></span><div class="screen">${ui}</div></div>`;
const paper = (ui: SafeHtml): SafeHtml => html`<div class="paper-receipt">${ui}</div>`;
const bare = (ui: SafeHtml): SafeHtml => html`<div class="screen screen-bare">${ui}</div>`;
const card = (lang: Lang): SafeHtml => html`<div class="card-print tour-card">${pick(CARD_UI, lang, 'card')}</div>`;

type Frame = 'browser' | 'phone' | 'paper';

/**
 * Each screen: its frame, the browser bar's path, the drawing, what it shows and (Phase 6) an `aside`: a small card drawn
 * beside a phone (the message's statuses, the portal's sign-in code), overlapping it on the start side.
 */
const SCREENS: Record<MockScreen, { frame: Frame; path: string; ui: L; label: L; aside?: L }> = {
  attendance: { frame: 'browser', path: '/attendance/2418', ui: ATTENDANCE_UI, label: SCREEN_LABELS.attendance },
  pos: { frame: 'browser', path: '/pos', ui: POS_UI, label: { ar: 'شاشة الاستقبال في ECMS Pro بعد مسح بطاقة طالب', en: 'The ECMS Pro reception screen after a card scan' } },
  receipt: { frame: 'paper', path: '', ui: RECEIPT_UI, label: { ar: 'إيصال حراري مطبوع من شاشة الاستقبال', en: 'A thermal receipt printed at the reception screen' } },
  results: { frame: 'phone', path: '', ui: RESULTS_UI, label: SCREEN_LABELS.results },
  whatsapp: { frame: 'phone', path: '', ui: WHATSAPP_UI, label: { ar: 'رسالة الدرجات كما تصل إلى ولي الأمر عبر واتساب', en: 'The marks message as the parent gets it on WhatsApp' } },
  kpis: { frame: 'browser', path: '', ui: DASHBOARD_UI, label: SCREEN_LABELS.kpis },
  kiosk: { frame: 'browser', path: '/kiosk', ui: KIOSK_UI, label: SCREEN_LABELS.kiosk },
  'student-account': { frame: 'browser', path: '/m/student/142', ui: ACCOUNT_UI, label: SCREEN_LABELS.studentAccount },
  chat: { frame: 'browser', path: '/chat', ui: CHAT_UI, label: P6_LABELS.chat },
  'wa-status': { frame: 'phone', path: '', ui: WA_STATUS_UI, label: P6_LABELS.waStatus, aside: WA_TICKS_UI },
  'center-site': { frame: 'browser', path: '', ui: CENTER_SITE_UI, label: P6_LABELS.centerSite },
  portal: { frame: 'phone', path: '', ui: PORTAL_UI, label: P6_LABELS.portal, aside: PORTAL_CODE_UI },
  subscription: { frame: 'browser', path: '/subscription', ui: SUBSCRIPTION_UI, label: P6_LABELS.subscription },
  // 2026-10-29: «الحسابات» — interactive in a figure (accountingFigure); its first screen where a picture must stay still
  accounting: { frame: 'browser', path: ACC_PANELS[0]!.path, ui: ACC_PANELS[0]!.ui, label: ACC_LABELS.still },
};

/** What a mock screen shows, for its figure's accessible name. */
export const screenLabel = (screen: MockScreen, lang: Lang): string => SCREENS[screen].label[lang];

export interface ScreenOpts {
  /** `none` = the screen without a device; otherwise the screen's own device (a browser, a phone or the paper) */
  device?: 'phone' | 'laptop' | 'none';
  /** the accessible name (defaults to what the screen shows) */
  label?: string;
  /** a visible caption under the drawing */
  caption?: SafeHtml | null;
  reveal?: boolean;
  /** the caller's stable id (its section's, and the item's index): the interactive screen's radio group name and ids */
  uid?: string;
}

/** A mock screen in its device, without the figure (a bento tile's picture, inside the hero stage). */
export function screenArt(screen: MockScreen, lang: Lang, device: ScreenOpts['device'] = 'laptop'): SafeHtml {
  const s = SCREENS[screen];
  const ui = pick(s.ui, lang, screen);
  if (device === 'none') return bare(ui);
  if (s.frame === 'phone' && s.aside) {
    return html`<div class="phone-set">${phone(ui)}<div class="p6-aside">${pick(s.aside, lang, `${screen}.aside`)}</div></div>`;
  }
  const framed = s.frame === 'browser' ? browser(s.path, ui) : s.frame === 'phone' ? phone(ui) : paper(ui);
  return screen === 'kiosk' ? html`${framed}${card(lang)}` : framed;
}

/** One mock screen in its frame, as a `<figure>` (the drawing `aria-hidden`, the figure named). */
export function screenFigure(screen: MockScreen, lang: Lang, o: ScreenOpts = {}): SafeHtml {
  if (screen === 'accounting') return accountingFigure(lang, o);
  const frame = o.device === 'none' ? 'bare' : SCREENS[screen].frame;
  const cls = ['mock-fig', `is-${frame}`, o.device !== 'none' && SCREENS[screen].aside ? 'has-aside' : null, `m-${screen}`, o.reveal === false ? null : 'reveal']
    .filter(Boolean).join(' ');
  const caption = o.caption ? html`<figcaption class="mock-caption">${o.caption}</figcaption>` : '';
  const label = o.caption ? null : (o.label || SCREENS[screen].label[lang]);
  return html`<figure${attrs({ class: cls, 'aria-label': label })}><div class="mock-art" aria-hidden="true">${screenArt(screen, lang, o.device)}</div>${caption}</figure>`;
}

/**
 * «الحسابات» (2026-10-29): the INTERACTIVE mock screen — four screens of the app (mocks/accounting.ts) behind four tabs:
 * a native radio group in a fieldset (its legend names it; arrow keys move between the tabs, no script; CSP-clean), each
 * radio described by its screen's text summary (the drawings stay `aria-hidden`, as every mock's), the panels in one grid
 * cell (_mock-acc.scss): the page never moves. The radios' name and ids come from the caller's `uid` (its section id), so
 * two on one page never share a group and every render of a page is the same bytes.
 */
export function accountingFigure(lang: Lang, o: ScreenOpts = {}): SafeHtml {
  const uid = `acc-${(o.uid ?? 'demo').replace(/[^a-zA-Z0-9-]/g, '')}`;
  const bareFrame = o.device === 'none';
  const inputs = ACC_PANELS.map((_, i) =>
    html`<input class="acc-radio" type="radio" name="${uid}" id="${uid}-${i + 1}" aria-describedby="${uid}-d${i + 1}"${i === 0 ? html` checked` : ''}>`);
  const tabs = ACC_PANELS.map((p, i) => html`<label for="${uid}-${i + 1}">${icon(p.icon)}<span>${p.label[lang]}</span></label>`);
  const panels = ACC_PANELS.map((p, i) => {
    const ui = drawing(p.ui[lang], `accounting.${p.key}:${lang}`);
    return html`<div class="acc-panel"><div class="mock-art" aria-hidden="true">${bareFrame ? bare(ui) : browser(p.path, ui)}</div><p class="sr-only" id="${uid}-d${i + 1}">${p.summary[lang]}</p></div>`;
  });
  const cls = ['mock-fig', 'acc-demo', bareFrame ? 'is-bare' : 'is-browser', 'm-accounting', o.reveal === false ? null : 'reveal'].filter(Boolean).join(' ');
  const caption = o.caption ? html`<figcaption class="mock-caption">${o.caption}</figcaption>` : '';
  const label = o.caption ? null : (o.label || ACC_LABELS.figure[lang]);
  return html`<figure${attrs({ class: cls, 'aria-label': label })}><fieldset class="acc-set"><legend>${ACC_LABELS.figure[lang]}</legend><span class="acc-hint" aria-hidden="true">${ACC_LABELS.hint[lang]}</span>${inputs}<div class="acc-tabs">${tabs}</div><div class="acc-panels">${panels}</div></fieldset>${caption}</figure>`;
}

/**
 * The hero's composed stage (`hero` split + `mock: 'pos'`, §9.6): the reception screen in a browser, the printed receipt
 * and the guardian's phone (the marks message from the center's own number) overlapping it, the check-in toast above,
 * and (Phase 6) the guardian's reply arriving in «محادثات واتساب» under the phone, the marks message read (✓✓). Phones
 * keep one simplified screen and the inbox card (CSS).
 */
export function heroStage(lang: Lang): SafeHtml {
  const toast = html`<div class="toast" aria-hidden="true">${pick(STAGE_TOAST, lang, 'toast')}</div>`;
  const pos = html`<div class="device-browser" aria-hidden="true">${browserInner('/pos', pick(POS_UI, lang, 'pos'))}</div>`;
  const receipt = html`<div class="paper-receipt" aria-hidden="true">${pick(RECEIPT_UI, lang, 'receipt')}</div>`;
  const wa = html`<div class="device-phone" aria-hidden="true"><span class="notch"></span><div class="screen">${pick(WHATSAPP_UI, lang, 'whatsapp')}</div></div>`;
  const inbox = html`<div class="stage-inbox" aria-hidden="true">${pick(STAGE_INBOX, lang, 'inbox')}</div>`;
  return html`<figure class="stage"><figcaption class="sr-only">${SCREEN_LABELS.stage[lang]}</figcaption>${toast}${pos}${receipt}${wa}${inbox}</figure>`;
}

function browserInner(path: string, ui: SafeHtml): SafeHtml {
  return html`<div class="browser-bar"><span class="dots"><i></i><i></i><i></i></span><span class="url"><svg class="i"><use href="#i-lock"/></svg>${EXAMPLE_HOST}${path}</span><span class="spacer"></span></div><div class="screen">${ui}</div>`;
}

/**
 * Phase 7 (docs/PHASE7-PLAN.md §C.3): a REAL screenshot or clip (`inner`: an `<img>` / the loop's video) in the mock
 * screens' own device — the browser with the example center's address and `path` in its bar, or the phone — marked
 * `is-shot` (CSS: the picture fills the screen at its own aspect, no em-scaled drawing). The bar is drawn text
 * (`aria-hidden`): the picture inside carries the alt text.
 */
export function deviceFrame(kind: 'browser' | 'phone', inner: SafeHtml, path: string | null = ''): SafeHtml {
  if (kind === 'phone') return html`<div class="device-phone is-shot"><span class="notch" aria-hidden="true"></span><div class="screen">${inner}</div></div>`;
  return html`<div class="device-browser is-shot"><div class="browser-bar" aria-hidden="true"><span class="dots"><i></i><i></i><i></i></span><span class="url"><svg class="i"><use href="#i-lock"/></svg>${EXAMPLE_HOST}${path ?? ''}</span><span class="spacer"></span></div><div class="screen">${inner}</div></div>`;
}

/** The accessible name of the hero's flow line («من مسح البطاقة إلى رسالة ولي الأمر»). */
export const flowLabel = (lang: Lang): string => SCREEN_LABELS.flow[lang];

/** A bento tile's small picture (the inside of `.tile-visual`). */
export const bentoVisual = (visual: BentoVisual, lang: Lang): SafeHtml => pick(BENTO_DRAWINGS[visual], lang, `bento.${visual}`);

/**
 * A step's small picture. `otp` follows the signup mode: the code boxes in instant mode, the «تم استلام طلبك» card
 * otherwise (assisted signup has no code, docs/design/copy/home.md).
 */
export function stepVisual(visual: StepVisual, lang: Lang, mode: SignupMode): SafeHtml {
  if (visual === 'otp') {
    if (mode === 'instant') return html`<div class="otp visual" aria-hidden="true">${pick(OTP_DRAWING, lang, 'otp')}</div>`;
    return html`<div class="otp visual received" aria-hidden="true"><span class="ok"><svg class="i"><use href="#i-circle-check"/></svg>${t('assistedTitle', lang)}</span><span class="sent">${t('assistedText', lang)}</span></div>`;
  }
  if (visual === 'slug') return html`<div class="slug visual" aria-hidden="true">${pick(SLUG_DRAWING, lang, 'slug')}</div>`;
  return html`<div class="card-print visual" aria-hidden="true">${pick(CARD_UI, lang, 'card')}</div>`;
}
