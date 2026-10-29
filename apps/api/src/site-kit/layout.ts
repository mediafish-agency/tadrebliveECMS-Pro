/**
 * The document around a page (docs/DESIGN.md §9.3–9.5, §9.11): `<head>` (SEO, the one font preload, the hashed CSS and
 * the deferred site.js), the skip link, the announcement bar (home page only), the sticky header with its `<details>`
 * menu, `<main id="main">`, the footer, the consent banner and dialog (shown by site.js) and the two JSON data blocks
 * site.js reads (no inline script anywhere). Phase 7 (P7-C, docs/PHASE7-PLAN.md §C.3): an ad landing page (`landing`)
 * gets a bare header (the brand, the trial CTA, the language) and a minimal footer (the legal links, the cookie
 * settings, the copyright): nothing leads the visitor away from its offer.
 */
import {
  API, DEFAULT_CONSENT_TEXTS_VERSION, RUM_SAMPLE_RATE, SITE_CONFIG_SCRIPT_ID, TAGS_MIN_CONSENT_VERSION, isTagPageType, type CmsNavLink, type L, type Lang,
  type SiteClientConfig, type SiteTagsConfig,
} from '@ecms/shared';
import { attrs, html, join, trusted, type SafeHtml } from './html.js';
import { CHROME, COUNTED, t, tl, type ChromeKey } from './i18n.js';
import { icon, spriteFor } from './icons.js';
import { jsonLdScript, scriptJson } from './jsonld.js';
import { TADREB_LOGO } from './mocks/index.js';
import { num, numText } from './num.js';
import type { SitePageType } from './page-types.js';
import { imagePreload, mediaPreconnect, usesMockScreens } from './head.js';
import { headSeo, type HeadSeo } from './seo.js';
import { dirOf, hrefOf, type RenderCtx } from './context.js';
import type { SiteAssetUrls } from './types.js';
import { langPath, linkRel, phoneDigits, phoneDisplay, whatsAppUrl } from './url.js';

/** The app mark (brand/mark.svg's polygon): a logo, it never mirrors. */
const MARK = trusted('<svg class="brand-mark" viewBox="-18 -24 559 559" aria-hidden="true" focusable="false"><polygon points="78,4 445,212 445,298 78,507 78,418 352,253 78,89" fill="#DC0022"/></svg>');

const l = (ar: string, en: string): L => ({ ar, en });

/** Nav when `cms_globals.nav` was never published. */
const DEFAULT_NAV: CmsNavLink[] = [
  { label: l('المزايا', 'Features'), href: '/features' },
  { label: l('الأسعار', 'Pricing'), href: '/pricing' },
  { label: l('المدونة', 'Blog'), href: '/blog' },
  { label: l('المساعدة', 'Help'), href: '/help' },
  { label: l('تواصل معنا', 'Contact us'), href: '/contact' },
];

/** Footer columns when `cms_globals.footer` was never published (the mock's). */
const DEFAULT_FOOTER: { title: L; links: CmsNavLink[] }[] = [
  { title: l('المنتج', 'Product'), links: [{ label: l('المزايا', 'Features'), href: '/features' }, { label: l('الأسعار', 'Pricing'), href: '/pricing' }] },
  {
    title: l('الشركة', 'Company'),
    links: [{ label: l('من نحن', 'About us'), href: '/about' }, { label: l('المدونة', 'Blog'), href: '/blog' }, { label: l('تواصل معنا', 'Contact us'), href: '/contact' }, { label: l('احجز عرضًا توضيحيًا', 'Book a demo'), href: '/demo' }],
  },
  {
    title: l('المساعدة', 'Help'),
    links: [{ label: l('مركز المساعدة', 'Help center'), href: '/help' }, { label: l('دخول', 'Sign in'), href: '/signin' }, { label: l('نسيت رابط مركزك؟', 'Forgot your center’s address?'), href: '/signin?find=1' }],
  },
  {
    title: l('القانونية', 'Legal'),
    links: [
      { label: l('الشروط والأحكام', 'Terms of service'), href: '/legal/terms' }, { label: l('سياسة الخصوصية', 'Privacy policy'), href: '/legal/privacy' },
      { label: l('سياسة الاسترداد', 'Refund policy'), href: '/legal/refund' }, { label: l('سياسة ملفات تعريف الارتباط', 'Cookie policy'), href: '/legal/cookies' },
    ],
  },
];

export interface DocumentInput {
  ctx: RenderCtx;
  seo: HeadSeo;
  main: SafeHtml;
  /** RUM grouping: one of the closed SITE_PAGE_TYPES (page-types.ts) */
  pageType: SitePageType;
  assets?: SiteAssetUrls;
  /** the other language's public path (the switch is hidden when the page is not offered in it) */
  otherLangPath: string | null;
  /** extra JSON-LD of the page (Organization, BlogPosting …); the blocks' own come from ctx.jsonLd */
  jsonLd?: Record<string, unknown>[];
}

/* ------------------------------------------------------------------ header */

function isCurrent(ctx: RenderCtx, href: string): boolean {
  // an anchor on a page («/#tour», «/#faq») is a place on that page, never the current page itself
  if (href.includes('#')) return false;
  const p = href.split('?')[0] || '/';
  return p === ctx.path || (p !== '/' && p !== '/en' && ctx.path.startsWith(`${p}/`));
}

function navLinks(ctx: RenderCtx, items: readonly CmsNavLink[]): SafeHtml[] {
  return items.flatMap((it) => {
    const label = tl(it.label, ctx.lang);
    const href = hrefOf(ctx, it.href);
    if (!label || !href) return [];
    const { rel, target } = linkRel(href);
    return [html`<a${attrs({ href, rel, target, 'aria-current': isCurrent(ctx, href) ? 'page' : null })}>${numText(label)}</a>`];
  });
}

function langSwitch(ctx: RenderCtx, other: string | null, cls: string): SafeHtml {
  if (!other) return html``;
  const to: Lang = ctx.lang === 'ar' ? 'en' : 'ar';
  return html`<a${attrs({ class: cls || null, href: other, lang: to, hreflang: to, dir: to === 'ar' ? 'rtl' : null })}>${CHROME.langName[to]}</a>`;
}

function brand(ctx: RenderCtx): SafeHtml {
  return html`<a class="brand" href="${langPath('/', ctx.lang)}" aria-label="${t('homeLabel', ctx.lang, { product: ctx.product, tagline: t('tagline', ctx.lang) })}">${MARK}<span class="brand-text"><span class="brand-name" dir="ltr">${ctx.product}</span> <span class="brand-tag">${t('tagline', ctx.lang)}</span></span></a>`;
}

/** Phase 7: the landing pages' bare header — the brand, the language switch and the trial CTA (no nav, no menu). */
function landingHeader(ctx: RenderCtx, other: string | null): SafeHtml {
  const cta = ctx.globals.nav?.cta ?? { label: CHROME.ctaTrial, href: '/signup' };
  const label = tl(cta.label, ctx.lang);
  const href = hrefOf(ctx, cta.href);
  const btn = label && href ? html`<a class="btn btn-primary btn-s" href="${href}"><span>${numText(label)}</span></a>` : '';
  return html`<header class="site-header is-bare"><div class="wrap">${brand(ctx)}<div class="header-actions">${langSwitch(ctx, other, 'btn btn-quiet btn-s lang-switch')}${btn}</div></div></header>`;
}

/** Phase 7: the landing pages' minimal footer — the legal links, the cookie settings and the copyright. */
function landingFooter(ctx: RenderCtx, now: Date): SafeHtml {
  const { lang } = ctx;
  const legal = (ctx.globals.footer?.columns?.length ? ctx.globals.footer.columns : DEFAULT_FOOTER)
    .flatMap((c) => c.links).filter((lk) => lk.href.startsWith('/legal/'));
  const links = (legal.length ? legal : DEFAULT_FOOTER[DEFAULT_FOOTER.length - 1]!.links).flatMap((lk) => {
    const label = tl(lk.label, lang);
    const href = hrefOf(ctx, lk.href);
    return label && href ? [html`<li><a href="${href}">${numText(label)}</a></li>`] : [];
  });
  const consentLabel = tl(ctx.globals.consentTexts?.settingsLink, lang) || t('cookieSettings', lang);
  const year = CAIRO_YEAR.format(now);
  const line = tl(ctx.globals.footer?.legalLine, lang);
  const copyright = line ? numText(line.replace('{{year}}', year)) : html`© ${num(year)} ${ctx.product}. ${lang === 'ar' ? 'جميع الحقوق محفوظة.' : 'All rights reserved.'}`;
  return html`<footer class="site-footer is-minimal"><div class="wrap"><nav aria-label="${t('footerNav', lang)}"><ul class="footer-legal" role="list">${links}<li><a href="${langPath('/legal/cookies', lang)}" data-consent-open>${consentLabel}</a></li></ul></nav><div class="footer-bottom"><span>${copyright}</span></div></div></footer>`;
}

function header(ctx: RenderCtx, other: string | null): SafeHtml {
  const { lang } = ctx;
  const nav = ctx.globals.nav;
  const items = navLinks(ctx, nav?.items?.length ? nav.items : DEFAULT_NAV);
  const children = nav?.items?.flatMap((it) => navLinks(ctx, it.children ?? [])) ?? [];
  const cta = nav?.cta ?? { label: CHROME.ctaTrial, href: '/signup' };
  const ctaLabel = tl(cta.label, lang);
  const ctaHref = hrefOf(ctx, cta.href);
  const signin = langPath('/signin', lang);
  const ctaBtn = (cls: string) => (ctaLabel && ctaHref ? html`<a class="${cls}" href="${ctaHref}"><span>${numText(ctaLabel)}</span></a>` : '');
  const signinLink = (cls: string | null) => html`<a${attrs({ class: cls, href: signin })}>${t('signin', lang)}</a>`;
  const menu = html`<details class="menu" data-menu><summary aria-label="${t('menu', lang)}">${icon('menu')}</summary><nav class="menu-panel" aria-label="${t('mainNav', lang)}">${items}${children}${signinLink(null)}${langSwitch(ctx, other, '')}${ctaBtn('btn btn-primary')}</nav></details>`;
  const actions = html`<div class="header-actions">${langSwitch(ctx, other, 'btn btn-quiet btn-s lang-switch')}${signinLink('btn btn-quiet btn-s')}${ctaBtn('btn btn-primary btn-s')}${menu}</div>`;
  return html`<header class="site-header"><div class="wrap">${brand(ctx)}<nav class="main-nav" aria-label="${t('mainNav', lang)}">${items}</nav>${actions}</div></header>`;
}

/* ------------------------------------------------------------------ announcement */

function announcement(ctx: RenderCtx, now: Date): SafeHtml {
  const a = ctx.globals.announcement;
  if (!a?.enabled || ctx.page?.kind !== 'home') return html``;
  if (a.startsAt && Date.parse(a.startsAt) > now.getTime()) return html``;
  if (a.endsAt && Date.parse(a.endsAt) <= now.getTime()) return html``;
  const text = tl(a.text, ctx.lang);
  if (!text) return html``;
  const tag = t('announcementTag', ctx.lang);
  const href = a.link ? hrefOf(ctx, a.link.href) : null;
  const label = a.link ? tl(a.link.label, ctx.lang) : '';
  return html`<div class="announce" role="region" aria-label="${t('announcement', ctx.lang)}"><div class="wrap"><span class="tag" aria-hidden="true">${tag}</span><span><span class="sr-only-desk">${tag}:</span> ${numText(text)}</span>${
    href && label ? html`<a class="link" href="${href}">${numText(label)}</a>` : ''}</div></div>`;
}

/* ------------------------------------------------------------------ the sales contact (Phase 6) */

/**
 * The page types that sell (Phase 6): they carry the floating «تواصل عبر واتساب» button and the phones' CTA bar. Never
 * the form pages (/demo, /contact, /signin), the help center, the legal texts or the error pages.
 */
const MARKETING_PAGES: ReadonlySet<SitePageType> = new Set<SitePageType>(['home', 'features', 'feature', 'pricing', 'about', 'landing', 'page', 'blog', 'blog-tag', 'blog-post']);

/** The sales WhatsApp of cms_globals.contact as a wa.me link with the prefilled greeting; null when it is not set. */
export function salesWhatsApp(ctx: RenderCtx): string | null {
  return whatsAppUrl(phoneDigits(ctx.globals.contact?.whatsapp), t('waFabText', ctx.lang));
}

/**
 * The floating WhatsApp button (wider screens) and the CTA bar (phones: the trial CTA + WhatsApp), in one landmark after
 * the footer. Marketing pages only, never on a page with a form, never in the editor's preview; a plain wa.me link (no
 * script, no tracking). CSS hides both while the cookie banner shows and when printing.
 */
function dock(ctx: RenderCtx, pageType: SitePageType): SafeHtml {
  if (ctx.preview || ctx.forms || !MARKETING_PAGES.has(pageType)) return html``;
  const { lang } = ctx;
  const wa = salesWhatsApp(ctx);
  const cta = ctx.globals.nav?.cta ?? { label: CHROME.ctaTrial, href: '/signup' };
  const label = tl(cta.label, lang);
  const href = hrefOf(ctx, cta.href);
  if (!wa && !(label && href)) return html``;
  const waLabel = t('waFab', lang);
  const fab = wa ? html`<a class="wa-fab" href="${wa}" rel="noopener" target="_blank">${icon('message-circle')}<span>${waLabel}</span></a>` : '';
  const bar = html`<div class="cta-bar">${label && href ? html`<a class="btn btn-primary" href="${href}"><span>${numText(label)}</span></a>` : ''}${
    wa ? html`<a class="btn btn-secondary cta-bar-wa" href="${wa}" rel="noopener" target="_blank" aria-label="${waLabel}">${icon('message-circle')}<span>${t('whatsappShort', lang)}</span></a>` : ''}</div>`;
  return html`<aside class="dock${wa ? '' : ' no-wa'}" aria-label="${t('dock', lang)}">${fab}${bar}</aside>`;
}

/** The footer's contact line (cms_globals.contact): the phone and the WhatsApp, when set. */
function footerContact(ctx: RenderCtx): SafeHtml {
  const phone = phoneDigits(ctx.globals.contact?.phones?.[0]);
  const wa = salesWhatsApp(ctx);
  if (!phone && !wa) return html``;
  const lines = [
    phone ? html`<li><a href="tel:+${phone}">${icon('phone')}<bdi dir="ltr">${phoneDisplay(phone)}</bdi></a></li>` : '',
    wa ? html`<li><a href="${wa}" rel="noopener" target="_blank">${icon('message-circle')}<span>${t('waFab', ctx.lang)}</span></a></li>` : '',
  ];
  return html`<ul class="footer-contact" role="list" aria-label="${t('contactWays', ctx.lang)}">${lines}</ul>`;
}

/* ------------------------------------------------------------------ footer */

/** Built once (native ICU memory per instance, freed only by a GC: see blocks/data.ts CAIRO_DAY). */
const CAIRO_YEAR = new Intl.DateTimeFormat('en', { timeZone: 'Africa/Cairo', year: 'numeric' });

function footer(ctx: RenderCtx, other: string | null, now: Date): SafeHtml {
  const { lang } = ctx;
  const f = ctx.globals.footer;
  const columns = f?.columns?.length ? f.columns : DEFAULT_FOOTER;
  const consentLabel = tl(ctx.globals.consentTexts?.settingsLink, lang) || t('cookieSettings', lang);
  const cols = columns.map((c, i) => {
    const id = `f-col-${i}`;
    const links = c.links.flatMap((lk) => {
      const label = tl(lk.label, lang);
      const href = hrefOf(ctx, lk.href);
      return label && href ? [html`<li><a href="${href}">${numText(label)}</a></li>`] : [];
    });
    const last = i === columns.length - 1;
    const consent = last ? html`<li><a href="${langPath('/legal/cookies', lang)}" data-consent-open>${consentLabel}</a></li>` : '';
    return html`<nav aria-labelledby="${id}"><h2 id="${id}">${tl(c.title, lang)}</h2><ul role="list">${links}${consent}</ul></nav>`;
  });
  const social = ctx.globals.social
    ? Object.entries(ctx.globals.social).filter(([, u]) => typeof u === 'string' && u.startsWith('https://')).map(([k, u]) => html`<li><a class="link" href="${u!}" rel="noopener" lang="en" dir="ltr">${k === 'x' ? 'X' : k[0]!.toUpperCase() + k.slice(1)}</a></li>`)
    : [];
  const year = CAIRO_YEAR.format(now);
  const legal = tl(f?.legalLine, lang);
  const copyright = legal ? numText(legal.replace('{{year}}', year)) : html`© ${num(year)} ${ctx.product}. ${lang === 'ar' ? 'جميع الحقوق محفوظة.' : 'All rights reserved.'}`;
  const powered = f?.poweredBy === false ? '' : html`<a class="powered" href="https://tadreb.live" lang="en" rel="noopener">Powered by ${TADREB_LOGO}</a>`;
  const langLink = other
    ? html`<a${attrs({ class: 'lang', href: other, lang: lang === 'ar' ? 'en' : 'ar', hreflang: lang === 'ar' ? 'en' : 'ar', dir: lang === 'ar' ? null : 'rtl' })}>${icon('languages')}${CHROME.langName[lang === 'ar' ? 'en' : 'ar']}</a>`
    : '';
  return html`<footer class="site-footer"><div class="wrap"><div class="footer-grid"><div class="footer-about">${brand(ctx)}<p>${t('footerAbout', lang)}</p>${footerContact(ctx)}${
    social.length ? html`<ul class="social" role="list" aria-label="${t('social', lang)}">${social}</ul>` : ''}</div>${cols}</div><div class="footer-bottom"><span>${copyright}</span>${langLink}${powered}</div></div></footer>`;
}

/* ------------------------------------------------------------------ consent */

function consent(ctx: RenderCtx): SafeHtml {
  const { lang } = ctx;
  const c = ctx.globals.consentTexts;
  const pick = (key: Exclude<keyof NonNullable<typeof c>, 'version'>, fallback: ChromeKey) => (c ? tl(c[key], lang) : '') || t(fallback, lang);
  const policy = langPath('/legal/cookies', lang);
  // the owner's decision (2026-10-25, §1.6): «قبول الكل» is the primary button, «رفض الكل» and «تخصيص» secondary — all
  // three the same size, always visible, one click each, none red (_pages.scss fills this primary with ink); nothing pre-ticked
  const btn = (action: string, label: string, kind: 'primary' | 'secondary' = 'secondary') => html`<button type="button" class="btn btn-${kind} btn-s" data-consent="${action}">${label}</button>`;
  const accept = btn('accept', pick('acceptAll', 'consentAccept'), 'primary');
  const reject = btn('reject', pick('rejectAll', 'consentReject'));
  // the asking line: shown by site.js while it holds a /signup link for the visitor's choice (a focusable region then)
  const ask = html`<p class="consent-ask" data-consent-ask hidden>${t('consentAsk', lang)}</p>`;
  const banner = html`<div class="consent" role="region" aria-label="${t('consentRegion', lang)}" tabindex="-1" data-consent-banner hidden><div class="consent-box">${ask}<p class="consent-title">${pick('title', 'consentTitle')}</p><p>${
    pick('body', 'consentBody')} <a class="link" href="${policy}">${t('consentPolicy', lang)}</a></p><div class="consent-actions">${accept}${reject}${btn('customize', pick('customize', 'consentCustomize'))}</div></div></div>`;
  const category = (name: string, title: string, text: string, locked: boolean) => html`<div class="consent-cat"><label class="check"><input${attrs({
    type: 'checkbox', name, value: '1', checked: locked, disabled: locked,
  })}><span><b>${title}</b>${locked ? html` <span class="tag tag-ok">${t('consentAlwaysOn', lang)}</span>` : ''}</span></label><p>${text}</p></div>`;
  const dialog = html`<dialog class="consent-dialog" aria-labelledby="consent-dialog-title" data-consent-dialog><form method="dialog"><h2 id="consent-dialog-title">${t('cookieSettings', lang)}</h2><p>${t('consentIntro', lang)}</p>${
    category('necessary', pick('necessary', 'consentNecessary'), t('consentNecessaryText', lang), true)}${category('analytics', pick('analytics', 'consentAnalytics'), t('consentAnalyticsText', lang), false)}${
    category('marketing', pick('marketing', 'consentMarketing'), t('consentMarketingText', lang), false)}<div class="consent-actions">${btn('save', pick('save', 'consentSave'))}${accept}${reject}</div><button type="button" class="dialog-close" data-consent="close" aria-label="${t('consentClose', lang)}">${icon('x')}</button></form></dialog>`;
  return html`${banner}${dialog}`;
}

/* ------------------------------------------------------------------ the browser tags (Phase 7, P7-B) */

/**
 * The browser tags of this page (SiteClientConfig.tags), or null: only a live page (never the preview) of a
 * TAG_PAGE_TYPES type, while the settings carry tag ids (browserTags on, an enabled vendor, A.1's invariant — store.ts)
 * and the consent texts name the vendors (TAGS_MIN_CONSENT_VERSION). Records the vendors in `ctx.needs.tags`, so the
 * page's CSP allows exactly their origins (csp.ts TAG_ORIGINS) and gets the tag-page headers.
 */
export function tagsFor(ctx: RenderCtx, pageType: SitePageType, assets: SiteAssetUrls | undefined, consentVersion: number): SiteTagsConfig | null {
  const ids = ctx.settings.tags;
  if (ctx.preview || !ids || !isTagPageType(pageType) || consentVersion < TAGS_MIN_CONSENT_VERSION) return null;
  const tags: SiteTagsConfig = { src: assets?.tagsJs ?? '/site-tags.js', ...(assets?.tagsJsIntegrity ? { integrity: assets.tagsJsIntegrity } : {}) };
  if (ids.ga4) tags.ga4 = ids.ga4;
  if (ids.gads) tags.gads = ids.gads;
  if (ids.meta) tags.meta = ids.meta;
  if (ids.tiktok) tags.tiktok = ids.tiktok;
  if (!tags.ga4 && !tags.gads && !tags.meta && !tags.tiktok) return null;
  ctx.needs.tags = { ga4: !!tags.ga4, gads: !!tags.gads, meta: !!tags.meta, tiktok: !!tags.tiktok };
  return tags;
}

/* ------------------------------------------------------------------ the document */

export function renderDocument(d: DocumentInput, now: Date = new Date()): string {
  const { ctx } = d;
  const { lang } = ctx;
  const consentVersion = ctx.globals.consentTexts?.version ?? DEFAULT_CONSENT_TEXTS_VERSION;
  const tags = tagsFor(ctx, d.pageType, d.assets, consentVersion);
  const config: SiteClientConfig = {
    // the preview (an opaque-origin sandbox in the editor) sends no beacon and asks no consent: it has no cookies
    v: 1, lang, hostKind: 'platform', pageType: d.pageType, consent: { version: consentVersion },
    collect: ctx.settings.collect && !ctx.preview, rumSample: ctx.preview ? 0 : RUM_SAMPLE_RATE,
    // the editor's frame only: site.js talks to the editor (click-to-select, scroll restore)
    ...(ctx.preview ? { preview: true as const } : {}),
    ...(tags ? { tags } : {}),
  };
  const landing = d.pageType === 'landing';
  const body = join([announcement(ctx, now), landing ? landingHeader(ctx, d.otherLangPath) : header(ctx, d.otherLangPath), html`<main id="main">${d.main}</main>`,
    landing ? landingFooter(ctx, now) : footer(ctx, d.otherLangPath, now), dock(ctx, d.pageType), ctx.preview ? '' : consent(ctx)]);
  const sprite = spriteFor(body.html);
  const assets = d.assets ?? { css: '/site.css', js: '/site.js' };
  const font = assets.fonts?.[lang];
  // SEO-A: the other Rubik subset this language needs at once (an Arabic page's spaces and digits: no reflow when it lands)
  const fontAlso = assets.fontsAlso?.[lang];
  const brandIcons = assets.brand ?? { favicon: '/favicon.ico', markSvg: '/brand/mark.svg', appleTouch: '/brand/apple-touch-icon.png' };
  // SEO-A: the mock screens' rules only where the body shows one (the editor's preview has no asset list: the plain path)
  const mocksCss = usesMockScreens(body.html) ? (assets.mocksCss ?? (d.assets ? null : '/site-mocks.css')) : null;
  const preload = (href: string | undefined) => (href ? html`<link rel="preload" href="${href}" as="font" type="font/woff2" crossorigin>` : '');
  const head = html`<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">${headSeo(ctx, d.seo)}<meta name="theme-color" content="#F5F4F1">${
    mediaPreconnect(ctx.mediaBase)}<link rel="icon" href="${brandIcons.favicon}" sizes="any"><link rel="icon" type="image/svg+xml" href="${brandIcons.markSvg}"><link rel="apple-touch-icon" href="${brandIcons.appleTouch}">${ctx.preview ? '' : html`<link rel="manifest" href="/site.webmanifest">`}${
    preload(font)}${fontAlso && fontAlso !== font ? preload(fontAlso) : ''}${imagePreload(ctx.lcp)}<link rel="stylesheet" href="${assets.css}">${mocksCss ? html`<link rel="stylesheet" href="${mocksCss}">` : ''}<script${attrs({ src: assets.js, defer: true, integrity: assets.jsIntegrity ?? null })}></script>${jsonLdScript([...(d.jsonLd ?? []), ...ctx.jsonLd])}`;
  const data = trusted(`<script type="application/json" id="${SITE_CONFIG_SCRIPT_ID}">${scriptJson(config)}</script><script type="application/json" id="ecms-site-texts">${
    scriptJson(clientTexts(lang))}</script><script type="application/json" id="ecms-site-api">${scriptJson(CLIENT_API)}</script>`);
  return `<!doctype html>\n<html lang="${lang}" dir="${dirOf(lang)}"><head>${head.html}</head><body>${sprite.html}<a class="skip-link" href="#main">${t('skip', lang)}</a>${body.html}${data.html}</body></html>`;
}

/** The endpoints site.js calls (`#ecms-site-api`): the shared routes (A1's form time trap is API.publicSite.formToken). */
export const CLIENT_API = {
  leads: API.publicSite.leads, collect: API.publicSite.collect, rum: API.publicSite.rum, formToken: API.publicSite.formToken,
} as const;

/** The texts site.js shows (forms, the find-center view, consent): from the copy deck, in the page's language. */
export function clientTexts(lang: Lang): Record<string, string> {
  const keys: ChromeKey[] = [
    'eRequired', 'eName', 'ePhone', 'eEmail', 'eMessageShort', 'eRate', 'eNetwork', 'eServer', 'fSending', 'consentSaved',
    'findSent', 'findResendWait', 'findResend', 'findBadCode', 'findBadCodePlain', 'findExpired', 'findLocked', 'findUnavailable', 'findNone', 'findOpen', 'findCodeHint',
  ];
  const out: Record<string, string> = Object.fromEntries(keys.map((k) => [k, CHROME[k][lang]]));
  // the counted forms of «إعادة الإرسال بعد {{time}}» (rule 10): site.js picks `seconds.<form>` by its own count form
  for (const [form, text] of Object.entries(COUNTED.seconds[lang])) out[`seconds.${form}`] = text;
  return out;
}
