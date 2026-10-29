/**
 * The document around a center page (S2): `<head>` (SEO, the theme's `:root` rule, the one font preload, center.css
 * and the deferred site.js, JSON-LD as a data block), the skip link, the header (the center's logo and name, the menu
 * — a `<details>` below the desktop width —, the header CTA, «دخول المركز» → /admin/login, «بوابة أولياء الأمور» →
 * /portal/login while the portal is open and the center shows it (Phase 4), the language switch when English is on), `<main id="main">`, the footer (contact, links, social, © line, «Powered by tadreb.live» with UTM
 * tags when on) and the JSON data blocks site.js reads. No inline script, no third-party request: the theme is CSS
 * custom properties, the favicon the logo (or a drawn monogram), the analytics relay off (collect: false) on center
 * hosts; only the sampled, cookie-less Core Web Vitals beacon runs.
 */
import { API, PORTAL_PATHS, POWERED_BY_TEXT, RUM_SAMPLE_RATE, SITE_CONFIG_SCRIPT_ID, poweredByHref, type Lang, type SiteClientConfig, type SitePageType } from '@ecms/shared';
import { mediaSrc } from '../../context.js';
import { attrs, html, join, trusted, type SafeHtml } from '../../html.js';
import { icon, spriteFor } from '../../icons.js';
import { jsonLdScript, scriptJson } from '../../jsonld.js';
import { num, numText } from '../../num.js';
import { linkRel } from '../../url.js';
import type { SiteAssetUrls } from '../../types.js';
import { themeColor } from '../../themes/center.js';
import { CT, ct } from './i18n.js';
import { contactList, waHref } from './conversion.js';
import { footerNav, headerNav, type NavItem } from './routes.js';
import { centerHeadSeo, type CenterHeadSeo } from './seo.js';
import type { CenterCtx } from './types.js';
import { button, centerHref, centerLangPath, initials, lt } from './ui.js';

export interface CenterDocumentInput {
  ctx: CenterCtx;
  seo: CenterHeadSeo;
  main: SafeHtml;
  pageType: SitePageType;
  assets?: SiteAssetUrls;
  /** the font files to preload per language (else `assets.fonts[lang]`) */
  fontPreloads?: Partial<Record<Lang, readonly string[]>>;
  /** the other language's path of this page (the switch is hidden when the page is not offered there) */
  otherLangPath: string | null;
  jsonLd?: Record<string, unknown>[];
  /** the 503 page: the logo and name only, no menu and no links */
  minimal?: boolean;
}

/* ------------------------------------------------------------------ header */

function isCurrent(ctx: CenterCtx, href: string): boolean {
  if (href.includes('#')) return false;
  const p = href.split('?')[0] || '/';
  return p === ctx.path || (p !== '/' && p !== '/en' && ctx.path.startsWith(`${p}/`));
}

function navLinks(ctx: CenterCtx, items: readonly NavItem[]): SafeHtml[] {
  return items.flatMap((it) => {
    const href = centerHref(ctx, it.href);
    if (!href) return [];
    const { rel, target } = linkRel(href);
    return [html`<a${attrs({ href, rel, target, 'aria-current': isCurrent(ctx, href) ? 'page' : null })}>${numText(it.label)}</a>`];
  });
}

function langSwitch(ctx: CenterCtx, other: string | null, cls: string | null): SafeHtml {
  if (!other) return html``;
  const to: Lang = ctx.lang === 'ar' ? 'en' : 'ar';
  return html`<a${attrs({ class: cls, href: other, lang: to, hreflang: to, dir: to === 'ar' ? 'rtl' : 'ltr' })}>${CT.langName[to]}</a>`;
}

/** The center's logo (an uploaded file; SEO-B: its 128 / 256 px icons when stored, never the full upload for 40 px) or a monogram, and its name. */
function brand(ctx: CenterCtx): SafeHtml {
  const icons = ctx.m.logoIcons;
  const logo = icons
    ? html`<img class="brand-logo" src="${mediaSrc(ctx, icons['128'])}" srcset="${`${mediaSrc(ctx, icons['128'])} 128w, ${mediaSrc(ctx, icons['256'])} 256w`}" sizes="40px" alt="" width="40" height="40" decoding="async">`
    : ctx.m.logoUrl
    ? html`<img class="brand-logo" src="${mediaSrc(ctx, ctx.m.logoUrl)}" alt="" width="40" height="40" decoding="async">`
    // the monogram is drawn (center.css `content: attr(data-mono)`), never a text node: the link's visible text stays
    // the name its aria-label starts with (WCAG 2.5.3 label in name — axe label-content-name-mismatch)
    : html`<span class="brand-mono" aria-hidden="true" data-mono="${initials(ctx.name)}"></span>`;
  return html`<a class="brand" href="${centerLangPath('/', ctx.lang)}" aria-label="${ct('homeOf', ctx.lang, { name: ctx.name })}">${logo}<span class="brand-name">${numText(ctx.name)}</span></a>`;
}

const STAFF_LOGIN = '/admin/login';
/** Phase 4: the portal's sign-in page (PORTAL_PATHS.login; a full page load into the SPA on the same host) */
const PORTAL_LOGIN = PORTAL_PATHS.login;

function header(ctx: CenterCtx, other: string | null, minimal: boolean): SafeHtml {
  const { lang } = ctx;
  if (minimal) return html`<header class="site-header"><div class="wrap">${brand(ctx)}</div></header>`;
  const items = navLinks(ctx, headerNav(ctx.m, lang));
  const cta = ctx.m.settings.header.cta;
  const staff = ctx.m.settings.header.staffLogin;
  // «بوابة أولياء الأمور» (Phase 4): only while the snapshot says the portal is open AND the center shows the link —
  // otherwise not one byte of the header changes
  const portal = ctx.m.portalOpen && ctx.m.settings.header.portalLogin === true;
  const ctaBtn = (cls: 's' | '') => button(ctx, cta, 'primary', cls);
  const staffLink = (cls: string | null) => (staff ? html`<a${attrs({ class: cls, href: STAFF_LOGIN, rel: 'nofollow' })}>${icon('circle-user')}<span>${CT.staffLogin[lang]}</span></a>` : '');
  const portalLink = (cls: string | null) => (portal ? html`<a${attrs({ class: cls, href: PORTAL_LOGIN, rel: 'nofollow', 'data-portal-login': true })}>${icon('smartphone')}<span>${CT.portalLogin[lang]}</span></a>` : '');
  const menu = items.length || staff || other || portal
    ? html`<details class="menu" data-menu><summary aria-label="${CT.menu[lang]}">${icon('menu')}</summary><nav class="menu-panel" aria-label="${CT.mainNav[lang]}">${items}${langSwitch(ctx, other, null)}${portalLink('menu-staff')}${staffLink('menu-staff')}${ctaBtn('')}</nav></details>`
    : '';
  const actions = html`<div class="header-actions">${langSwitch(ctx, other, 'btn btn-quiet btn-s lang-switch')}${portalLink('btn btn-quiet btn-s staff-link')}${staffLink('btn btn-quiet btn-s staff-link')}${ctaBtn('s')}${menu}</div>`;
  return html`<header class="site-header"><div class="wrap">${brand(ctx)}${items.length ? html`<nav class="main-nav" aria-label="${CT.mainNav[lang]}">${items}</nav>` : ''}${actions}</div></header>`;
}

/* ------------------------------------------------------------------ footer */

const CAIRO_YEAR = new Intl.DateTimeFormat('en', { timeZone: 'Africa/Cairo', year: 'numeric' });
const SOCIAL_LABELS: Readonly<Record<string, string>> = { facebook: 'Facebook', instagram: 'Instagram', youtube: 'YouTube', tiktok: 'TikTok', x: 'X' };

function footer(ctx: CenterCtx, other: string | null, now: Date, minimal: boolean): SafeHtml {
  const { lang, m } = ctx;
  const year = CAIRO_YEAR.format(now);
  const powered = m.settings.poweredBy
    ? html`<a class="powered" href="${poweredByHref(m.slug, ctx.platformOrigin)}" rel="noopener" lang="en" dir="ltr">${trusted('<svg class="powered-mark" viewBox="-18 -24 559 559" aria-hidden="true" focusable="false"><polygon points="78,4 445,212 445,298 78,507 78,418 352,253 78,89" fill="#DC0022"/></svg>')}<span>${POWERED_BY_TEXT}</span></a>`
    : '';
  const copyright = html`<span class="copyright">© ${num(year)} ${numText(ctx.name)}. ${CT.rights[lang]}</span>`;
  if (minimal) return html`<footer class="site-footer"><div class="wrap"><div class="footer-bottom">${copyright}${powered}</div></div></footer>`;
  const text = lt(ctx, m.settings.footer.text);
  const social = Object.entries(m.settings.social).filter(([, u]) => !!u).map(([k, u]) => html`<li><a class="social-link" href="${u!}" rel="noopener" target="_blank" lang="en" dir="ltr">${SOCIAL_LABELS[k] ?? k}</a></li>`);
  const pages = footerNav(m, lang).map((it) => ({ label: it.label, href: centerHref(ctx, it.href) }));
  const links = [...pages, ...m.settings.footer.links.map((l) => ({ label: lt(ctx, l.label), href: centerHref(ctx, l.href) }))]
    .filter((x): x is { label: string; href: string } => !!x.label && !!x.href);
  const contact = contactList(ctx, { hours: true });
  const wa = waHref(m.settings.contact.whatsapp);
  const langLink = other ? html`<a${attrs({ class: 'lang', href: other, lang: lang === 'ar' ? 'en' : 'ar', hreflang: lang === 'ar' ? 'en' : 'ar', dir: lang === 'ar' ? 'ltr' : 'rtl' })}>${icon('languages')}${CT.langName[lang === 'ar' ? 'en' : 'ar']}</a>` : '';
  const staff = m.settings.header.staffLogin ? html`<a class="lang" href="${STAFF_LOGIN}" rel="nofollow">${CT.staffLogin[lang]}</a>` : '';
  return html`<footer class="site-footer"><div class="wrap"><div class="footer-grid"><div class="footer-about">${brand(ctx)}${text ? html`<p>${numText(text)}</p>` : ''}${
    social.length ? html`<ul class="social" role="list" aria-label="${CT.social[lang]}">${social}</ul>` : ''}</div>${
    links.length ? html`<nav class="footer-links" aria-labelledby="f-links"><h2 id="f-links">${CT.footerNav[lang]}</h2><ul role="list">${links.map((l) => html`<li><a href="${l.href}">${numText(l.label)}</a></li>`)}</ul></nav>` : ''}${
    contact.html || wa ? html`<div class="footer-contact"><h2>${CT.contactUs[lang]}</h2>${contact}${wa ? html`<p><a class="link" href="${wa}" rel="noopener" target="_blank">${icon('message-circle')}<span>${CT.whatsappShort[lang]}</span></a></p>` : ''}</div>` : ''}</div><div class="footer-bottom">${
    copyright}<span class="footer-end">${langLink}${staff}${powered}</span></div></div></footer>`;
}

/* ------------------------------------------------------------------ the document */

/** The texts site.js shows on a center page (the inquiry form, the lightbox, the map). */
export function centerClientTexts(lang: Lang): Record<string, string> {
  const keys = ['eRequired', 'eName', 'ePhone', 'eConsent', 'eRate', 'eNetwork', 'eServer', 'eInvalid', 'fSending', 'close', 'next', 'prev'] as const;
  return Object.fromEntries(keys.map((k) => [k, CT[k][lang]]));
}

/** The endpoints site.js calls on a center page (`#ecms-site-api`): the platform's keys plus the inquiry intake. */
export const CENTER_CLIENT_API = {
  leads: API.publicSite.leads, collect: API.publicSite.collect, rum: API.publicSite.rum, formToken: API.publicSite.formToken, inquiries: API.publicSite.inquiries,
} as const;

/**
 * The favicon: SEO-B — the logo's PNG icons with their sizes (128 / 256) and the apple-touch-icon (180, opaque) when
 * stored; else the center's logo as uploaded; else its monogram drawn in the theme's primary colour (a data: SVG, CSP
 * img-src).
 */
function favicon(ctx: CenterCtx): SafeHtml {
  const icons = ctx.m.logoIcons;
  if (icons) {
    return html`<link rel="icon" type="image/png" sizes="128x128" href="${mediaSrc(ctx, icons['128'])}"><link rel="icon" type="image/png" sizes="256x256" href="${
      mediaSrc(ctx, icons['256'])}"><link rel="apple-touch-icon" sizes="180x180" href="${mediaSrc(ctx, icons['180'])}">`;
  }
  if (ctx.m.logoUrl) return html`<link rel="icon" href="${mediaSrc(ctx, ctx.m.logoUrl)}">`;
  const t = ctx.m.theme.tokens;
  const letter = initials(ctx.name).slice(0, 2);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="${t.primary}"/><text x="32" y="43" font-size="30" font-family="system-ui,sans-serif" font-weight="700" text-anchor="middle" fill="${t.onPrimary}">${letter.replace(/[<>&"']/g, '')}</text></svg>`;
  return html`<link rel="icon" href="${`data:image/svg+xml,${encodeURIComponent(svg)}`}">`;
}

/**
 * SEO-B: the media CDN's connection opened early (its origin only; nothing while the files are same-origin). The seam
 * SEO-A's shared helper replaces at integration (the platform's layout uses the same rule).
 */
export function mediaPreconnect(mediaBase: string | null): SafeHtml {
  if (!mediaBase) return html``;
  let origin: string;
  try {
    origin = new URL(mediaBase).origin;
  } catch {
    return html``;
  }
  return /^https?:\/\//.test(origin) ? html`<link rel="preconnect" href="${origin}"><link rel="dns-prefetch" href="${origin}">` : html``;
}

/** SEO-B: the page's LCP image preloaded with its srcset (the browser picks the same candidate as the `<img>`). */
function lcpPreload(ctx: CenterCtx): SafeHtml {
  const l = ctx.lcp;
  return l ? html`<link rel="preload" as="image" href="${l.src}" imagesrcset="${l.srcset}" imagesizes="${l.sizes}" fetchpriority="high">` : html``;
}

export function renderCenterDocument(d: CenterDocumentInput, now: Date = new Date()): string {
  const { ctx } = d;
  const { lang, m } = ctx;
  const minimal = !!d.minimal;
  const config: SiteClientConfig = {
    v: 1, lang, hostKind: 'center', pageType: d.pageType, consent: { version: 1 },
    // no analytics on center hosts (docs/SAAS-DESIGN.md §1.6): only the cookie-less, sampled Core Web Vitals beacon
    collect: false, rumSample: ctx.preview || minimal ? 0 : RUM_SAMPLE_RATE,
    ...(ctx.preview ? { preview: true as const } : {}),
  };
  const sent = ctx.query['sent'] === '1' && !ctx.forms
    ? html`<div class="sent-notice" role="status"><div class="wrap">${icon('circle-check')}<span>${CT.sentNotice[lang]}</span></div></div>` : '';
  const body = join([header(ctx, d.otherLangPath, minimal), sent, html`<main id="main">${d.main}</main>`, footer(ctx, d.otherLangPath, now, minimal)]);
  const sprite = spriteFor(body.html);
  const assets = d.assets ?? { css: '/center.css', js: '/site.js' };
  const fonts = d.fontPreloads?.[lang] ?? (assets.fonts?.[lang] ? [assets.fonts[lang]!] : []);
  const themeAttrs = m.theme.attrs;
  const head = html`<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">${mediaPreconnect(ctx.mediaBase)}${
    centerHeadSeo(ctx, d.seo)}<meta name="theme-color" content="${themeColor(m.theme.tokens)}">${favicon(ctx)}${
    fonts.map((f) => html`<link rel="preload" href="${f}" as="font" type="font/woff2" crossorigin>`)}${lcpPreload(ctx)}<link rel="stylesheet" href="${assets.css}"><style>${trusted(m.theme.css)}</style><script src="${assets.js}" defer></script>${
    jsonLdScript([...(d.jsonLd ?? []), ...ctx.jsonLd])}`;
  const data = trusted(`<script type="application/json" id="${SITE_CONFIG_SCRIPT_ID}">${scriptJson(config)}</script><script type="application/json" id="ecms-site-texts">${
    scriptJson(centerClientTexts(lang))}</script><script type="application/json" id="ecms-site-api">${scriptJson(CENTER_CLIENT_API)}</script>`);
  const htmlAttrs = attrs({ lang, dir: lang === 'ar' ? 'rtl' : 'ltr', ...themeAttrs });
  return `<!doctype html>\n<html${htmlAttrs.html}><head>${head.html}</head><body>${sprite.html}<a class="skip-link" href="#main">${CT.skip[lang]}</a>${body.html}${data.html}</body></html>`;
}
