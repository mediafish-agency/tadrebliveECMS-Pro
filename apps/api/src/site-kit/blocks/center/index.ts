/**
 * One renderer per CENTER block (@ecms/shared site/center-blocks.ts CENTER_BLOCKS) and the page composer (S2). The
 * composer re-validates every section (parseCenterSection: a snapshot is never trusted blindly), assigns the bands
 * (the hero on surface-2, then surface and surface-2 alternating; ink / brand for the contrast variants), makes sure
 * the page has exactly one h1 (a page that does not open with a hero gets a page head with its title) and isolates
 * failures: live, a section that fails validation, is hidden in this language, has nothing to show or throws is left
 * out; in the builder's preview it shows flagged, so the editor can still select it.
 */
import { CENTER_BLOCKS, parseCenterSection, type BlockDef, type CenterBlockType, type CenterSection } from '@ecms/shared';
import { html, type SafeHtml } from '../../html.js';
import { numText } from '../../num.js';
import { renderContact, renderCtaBand, renderInquiryForm } from './conversion.js';
import { renderCourses, renderSchedule, renderTeachers } from './catalog.js';
import { renderAbout, renderFaq, renderGallery, renderNews, renderRichText, renderVideo } from './content.js';
import { renderHero } from './hero.js';
import { CT } from './i18n.js';
import { renderAchievements, renderStats, renderTestimonials } from './social.js';
import type { CenterBand, CenterBlockArgs, CenterBlockRenderer, CenterCtx } from './types.js';
import { centerLangPath, keepDash } from './ui.js';

export const CENTER_BLOCK_RENDERERS: { [K in CenterBlockType]: CenterBlockRenderer<K> } = {
  hero: renderHero,
  about: renderAbout,
  stats: renderStats,
  courses: renderCourses,
  teachers: renderTeachers,
  schedule: renderSchedule,
  achievements: renderAchievements,
  gallery: renderGallery,
  testimonials: renderTestimonials,
  faq: renderFaq,
  contact: renderContact,
  'inquiry-form': renderInquiryForm,
  news: renderNews,
  'cta-band': renderCtaBand,
  'rich-text': renderRichText,
  video: renderVideo,
};

/** Every center block has a renderer (the specs check it against CENTER_BLOCK_TYPES). */
export const RENDERED_CENTER_BLOCK_TYPES = Object.keys(CENTER_BLOCK_RENDERERS) as CenterBlockType[];

const defOf = (type: CenterBlockType): BlockDef => CENTER_BLOCKS[type] as unknown as BlockDef;
const variantOf = (s: Pick<CenterSection, 'type' | 'variant'>): string => {
  const def = defOf(s.type);
  return s.variant && def.variants.some((v) => v.value === s.variant) ? s.variant : def.variants[0]?.value ?? 'default';
};

/** The band a section asks for; 'auto' alternates surface / surface-2. */
function naturalBand(s: CenterSection, variant: string): CenterBand | 'auto' {
  const bg = s.design?.background;
  if (bg === 'contrast') return 'ink';
  if (bg === 'brand') return 'brand';
  if (bg === 'muted') return 'paper';
  if (s.type === 'cta-band') return variant === 'brand' ? 'brand' : variant === 'contrast' ? 'ink' : 'auto';
  if (s.type === 'stats' && variant === 'contrast') return 'ink';
  return 'auto';
}

export interface ComposeResult {
  html: SafeHtml;
  skipped: { id: string; reason: 'invalid' | 'hidden' | 'error' | 'empty'; error?: unknown }[];
}

/** A flagged placeholder of the preview (invalid / hidden / empty / failed section), still selectable. */
function flagged(id: string, label: string, note: string): SafeHtml {
  return html`<section class="band band-surface section-flag" data-section-id="${id}"><div class="wrap"><p class="flag-note"><strong>${label}</strong> · ${note}</p></div></section>`;
}

/** Render a page's sections; `pageHead` is called first when the page does not open with a hero. */
export function composeCenterSections(rawSections: readonly unknown[], ctx: CenterCtx, pageHead: () => SafeHtml): ComposeResult {
  const skipped: ComposeResult['skipped'] = [];
  const { lang } = ctx;
  type Item = { kind: 'ok'; s: CenterSection } | { kind: 'invalid'; id: string; type: string } | { kind: 'hidden'; s: CenterSection };
  const items: Item[] = [];
  for (const raw of rawSections) {
    const r = parseCenterSection(raw);
    const rec = (raw ?? {}) as { id?: unknown; type?: unknown };
    if (!r.success) {
      const id = typeof rec.id === 'string' ? rec.id : '';
      skipped.push({ id, reason: 'invalid' });
      if (ctx.preview && id) items.push({ kind: 'invalid', id, type: typeof rec.type === 'string' ? rec.type : '?' });
    } else if (r.data.hidden?.[lang]) {
      skipped.push({ id: r.data.id, reason: 'hidden' });
      if (ctx.preview) items.push({ kind: 'hidden', s: r.data });
    } else items.push({ kind: 'ok', s: r.data });
  }

  const parts: SafeHtml[] = [];
  const first = items.find((it) => it.kind === 'ok');
  if (!(first?.kind === 'ok' && first.s.type === 'hero')) {
    parts.push(pageHead());
    ctx.h1 = true;
  }

  let last: 'surface' | 'paper' = 'paper'; // the page head / hero sit on surface-2
  for (const it of items) {
    if (it.kind === 'invalid') { parts.push(flagged(it.id, it.type, CT.flagInvalid[lang])); continue; }
    const s = it.s;
    const label = defOf(s.type).label[lang];
    if (it.kind === 'hidden') { parts.push(flagged(s.id, label, CT.flagHidden[lang])); continue; }
    const variant = variantOf(s);
    let band: CenterBand;
    if (s.type === 'hero') band = last = 'paper';
    else {
      const natural = naturalBand(s, variant);
      if (natural === 'ink' || natural === 'brand') band = natural;
      else if (natural === 'paper') band = last = 'paper';
      else band = last = last === 'surface' ? 'paper' : 'surface';
    }
    try {
      const render = CENTER_BLOCK_RENDERERS[s.type] as CenterBlockRenderer<CenterBlockType>;
      const out = render({ s, ctx, band, variant } as CenterBlockArgs<CenterBlockType>);
      if (out.html) parts.push(out);
      else {
        skipped.push({ id: s.id, reason: 'empty' });
        if (ctx.preview) parts.push(flagged(s.id, label, CT.flagEmpty[lang]));
      }
    } catch (error) {
      skipped.push({ id: s.id, reason: 'error', error });
      if (ctx.preview) parts.push(flagged(s.id, label, CT.flagError[lang]));
    }
  }
  return { html: html`${parts}`, skipped };
}

/**
 * The page head of a page without its own hero: the breadcrumb and the page's title as the h1. An unnamed section (no
 * region landmark): its h1 often reads like the title of a section below it (an «المجموعات الدراسية» page holding the
 * courses block), and two regions of one name are ambiguous to a screen reader (axe landmark-unique).
 */
export function pageHead(ctx: CenterCtx, title: string, lead = '', crumbs: { label: string; href: string }[] = []): SafeHtml {
  const home = { label: CT.home[ctx.lang], href: centerLangPath('/', ctx.lang) };
  const trail = ctx.path === home.href ? [] : [home, ...crumbs];
  return html`<section class="page-head band band-paper"><div class="wrap">${
    trail.length ? html`<nav class="crumbs" aria-label="${CT.breadcrumb[ctx.lang]}"><ol role="list">${trail.map((c) => html`<li><a href="${c.href}"><span>${numText(c.label)}</span></a></li>`)}<li aria-current="page"><span>${numText(title)}</span></li></ol></nav>` : ''}<h1 id="page-title">${
    numText(keepDash(title))}</h1>${lead ? html`<p class="lead">${numText(lead)}</p>` : ''}</div></section>`;
}
