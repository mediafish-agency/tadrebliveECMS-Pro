/**
 * Building blocks of the CMS seed: bilingual texts, links, sections of the block catalog
 * (packages/shared/src/site/blocks.ts), the bands of docs/DESIGN.md §9.3 and per-page SEO.
 *
 * Hrefs are language-neutral same-site paths (`/pricing`, `/#faq`): ecms-site prefixes `/en` on the English pages.
 * Marketing CTAs are imperatives (docs/ARABIC-STYLE.md rule 12); numbers stay plain digits (site-kit `num()` renders
 * them left to right).
 */
import { SECTION_ID_RE, type L, type SiteBlockData, type SiteBlockType, type SiteLink, type SiteSection, type SiteSeo } from '@ecms/shared';

export const l = (ar: string, en: string): L => ({ ar, en });
export const noText = (): L => l('', '');
/** Markdown from its source lines (one line per string keeps every line visible to the Arabic lint). */
export const md = (...lines: string[]): string => lines.join('\n');

export const link = (ar: string, en: string, href: string): SiteLink => ({ label: l(ar, en), href });

/* ------------------------------------------------------------------ the shared calls to action */

export const START_TRIAL = (): SiteLink => link('ابدأ تجربتك المجانية', 'Start your free trial', '/signup');
export const BOOK_DEMO = (): SiteLink => link('احجز عرضًا توضيحيًا', 'Book a demo', '/demo');
export const MORE_QUESTIONS = (): SiteLink => link('لم تجد إجابتك؟ تواصل معنا', 'Didn’t find your answer? Contact us', '/contact');

/** The sales WhatsApp number (owner decision 2026-10-16, «tadreb.live»): the `contact` global and the CTA bands' line. */
export const SALES_WHATSAPP = '+201125353363';
/** The CTA band's line under its buttons: site-kit links the word «واتساب» / “WhatsApp” to the sales chat. */
export const SALES_WHATSAPP_LINE = (): SiteLink =>
  link('أو تحدّث مع فريق المبيعات عبر واتساب.', 'Or talk to our sales team on WhatsApp.', `https://wa.me/${SALES_WHATSAPP.slice(1)}`);

/** The «جديد» / “New” pill of an item (Phase 6 contract: feature-grid / bento / rows items, tour tabs). */
export const NEW_BADGE = (): L => l('جديد', 'New');

/**
 * Phase 7 (docs/PHASE7-PLAN.md §C.4): the picture of a bento tile / feature row / tour tab without a real screenshot —
 * no device frame, no address-bar path, no loop clip (the catalog's defaults). A real one sets `frame` ('browser' /
 * 'phone'), `framePath` ('/attendance') and `clip` (`m.ref('<clip key>')`) with `media: m.ref('<still key>')`.
 */
export const NO_SHOT = () => ({ frame: 'none' as const, framePath: null, clip: null });

/* ------------------------------------------------------------------ bands (docs/DESIGN.md §9.3) */

/** paper (the hero and alternate bands), white, ink (at most two per page: the product tour and the CTA band) */
export const BAND = {
  paper: { background: 'muted', spacing: 'l' },
  white: { background: 'default', spacing: 'l' },
  ink: { background: 'contrast', spacing: 'l' },
} as const;
export type Band = keyof typeof BAND;

/* ------------------------------------------------------------------ sections */

export interface SectionOpts {
  band?: Band;
  anchor?: string;
  /** left out of the live page in that language (the editor still shows it) */
  hidden?: { ar: boolean; en: boolean };
}

/** Hidden in both languages: content kept in the editor until it may go live. */
export const HIDDEN = { ar: true, en: true } as const;

/**
 * One section of the catalog with a stable id (the preview's click-to-select and the tests rely on it; the same seed
 * always writes the same ids).
 */
export function section<T extends SiteBlockType>(id: string, type: T, variant: string, data: SiteBlockData<T>, opts: SectionOpts = {}): SiteSection<T> {
  if (!SECTION_ID_RE.test(id)) throw new Error(`cms seed: bad section id '${id}'`);
  const s: SiteSection<T> = { id, type, variant, data };
  if (opts.anchor) s.anchor = opts.anchor;
  if (opts.hidden) s.hidden = { ...opts.hidden };
  if (opts.band) s.design = { ...BAND[opts.band] };
  return s;
}

/**
 * The SEO of docs/design/copy/seo.md: the page's own title part (the renderer appends « | ECMS Pro», shared seoTitle();
 * the whole `<title>` stays ≤ 60) and the meta description (≤ 160).
 */
export const seo = (titleAr: string, descriptionAr: string, titleEn: string, descriptionEn: string, noindex = false): SiteSeo => ({
  title: l(titleAr, titleEn), description: l(descriptionAr, descriptionEn), ogImageMediaId: null, noindex,
});

/* ------------------------------------------------------------------ common section data */

/** A `hero` with only a title and a lead (and optional buttons): the head of every inner page. */
export const pageHero = (title: L, subtitle: L, primary: SiteLink | null = null, secondary: SiteLink | null = null, eyebrow: L = noText()): SiteBlockData<'hero'> => ({
  eyebrow, title, subtitle, primary, secondary, media: null, mock: null, badges: [], flow: [],
});

/** The final ink band: title, lead, «ابدأ تجربتك المجانية», «احجز عرضًا توضيحيًا» and the sales WhatsApp line. */
export const ctaBand = (title: L, text: L, primary: SiteLink = START_TRIAL(), secondary: SiteLink | null = BOOK_DEMO()): SiteBlockData<'cta-band'> => ({
  title, text, primary, secondary, whatsapp: SALES_WHATSAPP_LINE(),
});

/** A question and its Markdown answer. */
export const qa = (qAr: string, aAr: string, qEn: string, aEn: string) => ({ q: l(qAr, qEn), a: l(aAr, aEn) });
