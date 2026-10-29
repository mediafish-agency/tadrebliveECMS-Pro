/**
 * Data-bound blocks: `faq` (`<details>` / `<summary>`, the first open, Markdown answers, FAQPage JSON-LD), `blog-latest`
 * (the newest published posts or articles, optionally of one tag) and `help-search` (the GET search form of /help and the
 * category grid).
 */
import { attrs, html } from '../html.js';
import { t, tHtml, tl } from '../i18n.js';
import { icon } from '../icons.js';
import { num, numText } from '../num.js';
import { markdown } from '../richtext.js';
import { langPath } from '../url.js';
import { image, inlineLink, sectionHead, sectionOpen, titleId, type RenderCtx } from '../context.js';
import { faqJsonLd } from '../jsonld.js';
import { mediaSizeOf } from './media.js';
import type { BlockRenderer } from './types.js';
import type { SitePostView } from '../types.js';
import type { Lang } from '@ecms/shared';

export const renderFaq: BlockRenderer<'faq'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const { lang } = ctx;
  const title = tl(d.title, lang);
  const items = d.items.filter((it) => tl(it.q, lang) && tl(it.a, lang));
  const more = inlineLink(ctx, d.more);
  const head = html`<div class="section-head">${title ? html`<h2 id="${titleId(s.id)}" class="signal-title"><span class="chev" aria-hidden="true"></span>${numText(title)}</h2>` : ''}${more.html ? html`<p>${more}</p>` : ''}</div>`;
  const list = items.map((it, i) => html`<details${i === 0 ? html` open` : ''}><summary>${numText(tl(it.q, lang))}</summary><div class="faq-a">${markdown(tl(it.a, lang), lang, { imageSize: mediaSizeOf(ctx), mediaBase: ctx.mediaBase })}</div></details>`);
  if (d.jsonLd && items.length) ctx.jsonLd.push(faqJsonLd(items.map((it) => ({ q: tl(it.q, lang), a: tl(it.a, lang) }))));
  const open = sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, label: title ? null : t('helpCenter', lang), spacing: s.design?.spacing });
  return html`${open}<div class="wrap${variant === 'two-columns' ? ' faq-grid' : ' faq-stack'}">${head}<div class="faq">${list}</div></div></section>`;
};

/**
 * Whether a post has a page in `lang`: it lists the language and has its title and body there — exactly what ecms-site
 * answers 200 for (server.ts), what the sitemap lists and what hreflang may name (SEO-A).
 */
export function postOffered(p: Pick<SitePostView, 'langs' | 'title' | 'body'>, lang: Lang): boolean {
  return p.langs.includes(lang) && !!p.title[lang]?.trim() && !!p.body[lang]?.trim();
}

/** Published posts of `kind` with a page in `lang` (ctx.lang by default; newest first), optionally with a tag. */
export function postsFor(ctx: Pick<RenderCtx, 'lang' | 'posts'>, kind: 'blog' | 'help', tag: string | null = null, lang: Lang = ctx.lang): SitePostView[] {
  const list = kind === 'blog' ? ctx.posts.blog : ctx.posts.help;
  return list.filter((p) => postOffered(p, lang) && (!tag || p.tags.includes(tag)));
}

/** A post's public path (`/blog/<slug>`, `/help/<category>/<slug>`) in `lang`; null for a help article without a category. */
export function postPath(ctx: RenderCtx, p: SitePostView): string | null {
  if (p.kind === 'blog') return langPath(`/blog/${p.slug}`, ctx.lang);
  const cat = ctx.posts.categories.find((c) => c.id === p.categoryId);
  return cat ? langPath(`/help/${cat.slug}/${p.slug}`, ctx.lang) : null;
}

/**
 * The Cairo calendar day, built ONCE: an Intl.DateTimeFormat holds ~25 KB of native (ICU) memory that only a V8 GC
 * frees, and the V8 heap of a renderer stays small, so one per render grew ecms-site by hundreds of MB under load.
 */
const CAIRO_DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', day: '2-digit', month: '2-digit', year: 'numeric' });

/** A date as «10/10/2026» (Cairo calendar day), one isolate. */
export function dateText(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = CAIRO_DAY.formatToParts(d);
  const get = (type: string) => parts.find((x) => x.type === type)?.value ?? '';
  return `${get('day')}/${get('month')}/${get('year')}`;
}

/** One post card (blog index, latest posts, related posts). */
export function postCard(ctx: RenderCtx, p: SitePostView, headingLevel: 'h2' | 'h3' = 'h3') {
  const href = postPath(ctx, p);
  if (!href) return html``;
  const title = numText(tl(p.title, ctx.lang));
  const excerpt = tl(p.excerpt, ctx.lang);
  const cover = image(ctx, p.coverMediaId ? { mediaId: p.coverMediaId } : null, { sizes: '(max-width: 900px) 100vw, 380px', cls: 'post-cover' });
  const date = dateText(p.publishedAt);
  const heading = headingLevel === 'h2' ? html`<h2><a href="${href}">${title}</a></h2>` : html`<h3><a href="${href}">${title}</a></h3>`;
  return html`<article class="post-card">${cover}<div class="post-body">${heading}${excerpt ? html`<p>${numText(excerpt)}</p>` : ''}${
    date ? html`<p class="post-meta"><time${attrs({ datetime: p.publishedAt })}>${num(date)}</time></p>` : ''}</div></article>`;
}

export const renderBlogLatest: BlockRenderer<'blog-latest'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const { lang } = ctx;
  const title = tl(d.title, lang) || t('latest', lang);
  const posts = postsFor(ctx, d.kind, d.tag).slice(0, d.count);
  const body = posts.length
    ? (variant === 'list'
      ? html`<ul class="post-list" role="list">${posts.map((p) => html`<li>${postCard(ctx, p)}</li>`)}</ul>`
      : html`<div class="post-grid">${posts.map((p) => postCard(ctx, p))}</div>`)
    : html`<p class="empty">${t('emptyPosts', lang)}</p>`;
  return html`${sectionOpen(s.id, s.anchor, { band, labelledBy: titleId(s.id), spacing: s.design?.spacing })}<div class="wrap">${sectionHead(s.id, title, '')}${body}</div></section>`;
};

/** The help search form (GET /help?q=): server-side search, never cached. */
export function helpSearchForm(ctx: RenderCtx, id: string, placeholder: string, value = '') {
  const { lang } = ctx;
  return html`<form class="help-search" role="search" method="get" action="${langPath('/help', lang)}"><label class="sr-only" for="${id}">${t('helpSearchLabel', lang)}</label><span class="search-field">${icon('search')}<input${attrs({
    id, type: 'search', name: 'q', value: value || null, placeholder, maxlength: 100, minlength: 2, required: true, autocomplete: 'off', enterkeyhint: 'search',
  })}></span><button class="btn btn-primary" type="submit"><span>${t('search', lang)}</span></button></form>`;
}

/** The help categories with their article counts. */
export function categoryGrid(ctx: RenderCtx, headingLevel: 'h2' | 'h3' = 'h3') {
  const { lang } = ctx;
  const cards = ctx.posts.categories.filter((c) => c.kind === 'help' && tl(c.name, lang)).map((c) => {
    const n = ctx.posts.help.filter((p) => p.categoryId === c.id && p.langs.includes(lang)).length;
    const href = langPath(`/help/${c.slug}`, lang);
    const name = numText(tl(c.name, lang));
    const h = headingLevel === 'h2' ? html`<h2><a href="${href}">${name}</a></h2>` : html`<h3><a href="${href}">${name}</a></h3>`;
    const desc = tl(c.description, lang);
    return html`<article class="cat-card"><span class="ico" aria-hidden="true">${icon(c.icon)}</span>${h}${desc ? html`<p>${numText(desc)}</p>` : ''}<p class="post-meta">${tHtml('articleCount', lang, { n: num(n) })}</p></article>`;
  });
  return cards.length ? html`<div class="cat-grid">${cards}</div>` : html``;
}

export const renderHelpSearch: BlockRenderer<'help-search'> = ({ s, ctx, band }) => {
  const d = s.data;
  const { lang } = ctx;
  const title = tl(d.title, lang) || t('helpH1', lang);
  const isH1 = !ctx.h1;
  ctx.h1 = true;
  const id = titleId(s.id);
  const h = isH1 ? html`<h1 id="${id}">${numText(title)}</h1>` : html`<h2 id="${id}">${numText(title)}</h2>`;
  const form = helpSearchForm(ctx, `${s.id}-q`, tl(d.placeholder, lang) || t('helpSearchHint', lang));
  return html`${sectionOpen(s.id, s.anchor, { band, cls: 'help-hero', labelledBy: id })}<div class="wrap"><div class="help-head">${h}${form}</div>${d.showCategories ? categoryGrid(ctx) : ''}</div></section>`;
};
