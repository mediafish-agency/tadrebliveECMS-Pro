/**
 * The site's own views (not CMS pages; docs/SAAS-DESIGN.md §5.1, docs/design/copy/{blog-help-chrome,signin,system-pages}.md):
 * the blog (index, tag, post), the help center (hub, category, article, search), `/signin` and its «نسيت رابط مركزك؟» view,
 * and the built-in 404 / 500 used until the editable system pages are published. Each returns its `<main>` content, its
 * SEO and JSON-LD; layout.ts wraps it.
 */
import { API, SLUG_RE, type Lang } from '@ecms/shared';
import { categoryGrid, dateText, helpSearchForm, postCard, postOffered, postPath, postsFor } from './blocks/data.js';
import { proseOptions } from './blocks/media.js';
import { pageHeroFor } from './blocks/index.js';
import { attrs, html, type SafeHtml } from './html.js';
import { t, tHtml, tl } from './i18n.js';
import { icon } from './icons.js';
import { article, blogPosting, breadcrumbList, faqJsonLd, itemList, plainText, postFaq, webPage, type ListEntry } from './jsonld.js';
import { num, numText } from './num.js';
import { renderMarkdown, type MarkdownHeading } from './richtext.js';
import type { SitePageType } from './page-types.js';
import { ogImageIdFor, type HeadSeo } from './seo.js';
import type { SiteCategoryView, SitePostView } from './types.js';
import { langPath, whatsAppUrl } from './url.js';
import { button, hrefOf, image, mediaUrl, ogImage, type RenderCtx } from './context.js';

export interface View {
  main: SafeHtml;
  seo: HeadSeo;
  pageType: SitePageType;
  status: number;
  jsonLd?: Record<string, unknown>[];
  /** the other language's path of this view, when it exists there */
  otherLangPath: string | null;
}

/** What `/blog`, `/help` and `/signin` render (the server resolves the route and loads the data). */
export type SiteView =
  | { kind: 'blog-index'; page: number }
  | { kind: 'blog-tag'; tag: string }
  | { kind: 'blog-post'; post: SitePostView }
  | { kind: 'help-hub' }
  | { kind: 'help-category'; category: SiteCategoryView }
  | { kind: 'help-article'; category: SiteCategoryView; post: SitePostView }
  | { kind: 'help-search'; q: string; results: readonly SitePostView[] | 'short' | 'rate' }
  | { kind: 'signin'; find: boolean; value?: string; error?: 'required' | 'shape' | 'not_found' | 'rate' | 'unavailable' | null; baseDomain: string }
  | { kind: 'not-found' }
  | { kind: 'error' };

const other = (lang: Lang): Lang => (lang === 'ar' ? 'en' : 'ar');
const both = (path: string): Partial<Record<Lang, string>> => ({ ar: langPath(path, 'ar'), en: langPath(path, 'en') });
/** SEO-A: hreflang only when BOTH languages answer 200 with content (`has(lang)`); else none (both or none, seo.ts). */
const bothIf = (path: string, has: (lang: Lang) => boolean): Partial<Record<Lang, string>> => (has('ar') && has('en') ? both(path) : {});
/** A post's alternates: both languages only when the post has a page in each (postOffered: what server.ts answers). */
const postAlternates = (p: SitePostView, path: string) => bothIf(path, (l) => postOffered(p, l));

function seo(ctx: RenderCtx, path: string, title: string, description: string, o: Partial<HeadSeo> = {}): HeadSeo {
  return { title, description, path: langPath(path, ctx.lang), alternates: both(path), ogType: 'website', ogImageMediaId: null, noindex: false, ...o };
}

/** The visible breadcrumb trail (`nav.crumbs`): every item but the last a link (SEO-A: feature pages show it too). */
export function breadcrumbNav(ctx: RenderCtx, items: { name: string; path: string | null }[]): SafeHtml {
  return html`<nav class="crumbs" aria-label="${t('breadcrumb', ctx.lang)}"><ol role="list">${items.map((it, i) => (it.path && i < items.length - 1
    ? html`<li><a href="${it.path}">${numText(it.name)}</a></li>`
    : html`<li aria-current="page">${numText(it.name)}</li>`))}</ol></nav>`;
}

function toc(ctx: RenderCtx, headings: readonly MarkdownHeading[], key: 'toc' | 'tocArticle'): SafeHtml {
  const h2 = headings.filter((h) => h.level === 2);
  if (h2.length < 2) return html``;
  return html`<nav class="toc" aria-labelledby="toc-title"><p id="toc-title" class="toc-title">${t(key, ctx.lang)}</p><ol role="list">${h2.map((h) => html`<li><a href="#${h.id}">${numText(h.text)}</a></li>`)}</ol></nav>`;
}

function readingMinutes(md: string): number {
  return Math.max(1, Math.round(md.split(/\s+/).filter(Boolean).length / 200));
}

function postCta(ctx: RenderCtx): SafeHtml {
  const primary = button(ctx, { label: { ar: t('ctaTrial', 'ar'), en: t('ctaTrial', 'en') }, href: '/signup' }, 'primary');
  const secondary = ctx.settings.signupMode === 'off' ? html`` : button(ctx, { label: { ar: t('ctaDemo', 'ar'), en: t('ctaDemo', 'en') }, href: '/demo' }, 'secondary');
  return html`<section class="cta-band" aria-labelledby="post-cta"><span class="giant" aria-hidden="true"></span><div class="wrap"><h2 id="post-cta">${t('postCtaTitle', ctx.lang)}</h2><p>${numText(t('postCtaText', ctx.lang))}</p><div class="actions">${primary}${secondary}</div></div></section>`;
}

/* ------------------------------------------------------------------ blog */

const PAGE_SIZE = 12;

function blogIndex(ctx: RenderCtx, page: number): View | null {
  const { lang } = ctx;
  const posts = postsFor(ctx, 'blog');
  const pagesIn = (l: Lang) => Math.max(1, Math.ceil(postsFor(ctx, 'blog', null, l).length / PAGE_SIZE));
  const pages = pagesIn(lang);
  // a page past the last one does not exist: the 404 (never stored), so `?page=1…9999` cannot fill the HTML cache
  if (page > pages) return null;
  const n = Math.max(1, page);
  const slice = posts.slice((n - 1) * PAGE_SIZE, n * PAGE_SIZE);
  const list = slice.length
    ? html`<div class="post-grid">${slice.map((p) => postCard(ctx, p, 'h2'))}</div>`
    : html`<div class="empty-state"><h2>${t('emptyPosts', lang)}</h2><p>${t('blogEmptyBody', lang)}</p><p><a class="link" href="${langPath('/help', lang)}">${t('helpCenter', lang)}</a></p></div>`;
  const base = langPath('/blog', lang);
  const pager = pages > 1
    ? html`<nav class="pager" aria-label="${t('pager', lang)}">${n > 1 ? html`<a class="btn btn-secondary btn-s" rel="prev" href="${n === 2 ? base : `${base}?page=${n - 1}`}">${t('prev', lang)}</a>` : ''}<span>${
      tHtml('pageOf', lang, { n: num(n), total: num(pages) })}</span>${n < pages ? html`<a class="btn btn-secondary btn-s" rel="next" href="${`${base}?page=${n + 1}`}">${t('next', lang)}</a>` : ''}</nav>`
    : '';
  const main = html`${pageHeroFor(t('blogH1', lang), numText(t('blogLead', lang)))}<section class="band band-white" aria-label="${t('latest', lang)}"><div class="wrap">${list}${pager}</div></section>`;
  // a later page is its own canonical (never folded into page 1) with a numbered title; SEO-A: its alternates only when
  // the other language has that page too (both must answer 200), and a language without posts is noindex
  const self = n > 1 ? `/blog?page=${n}` : '/blog';
  const has = (l: Lang) => postsFor(ctx, 'blog', null, l).length > 0 && n <= pagesIn(l);
  const title = n > 1 ? t('pageTitleN', lang, { title: t('blogSeoTitle', lang), n }) : t('blogSeoTitle', lang);
  const url = ctx.origin + langPath(self, lang);
  const entries: ListEntry[] = slice.flatMap((p) => { const href = postPath(ctx, p); return href ? [{ name: tl(p.title, lang), url: ctx.origin + href }] : []; });
  return {
    main, pageType: 'blog', status: 200, otherLangPath: has(other(lang)) ? langPath(self, other(lang)) : null,
    seo: seo(ctx, self, title, t('blogSeoDescription', lang), { alternates: bothIf(self, has), noindex: !posts.length, follow: true }),
    jsonLd: [webPage(ctx, 'CollectionPage', url, title, itemList(entries))],
  };
}

function blogTag(ctx: RenderCtx, tag: string): View {
  const { lang } = ctx;
  const posts = postsFor(ctx, 'blog', tag);
  const title = t('tagH1', lang, { tag });
  const list = posts.length ? html`<div class="post-grid">${posts.map((p) => postCard(ctx, p, 'h2'))}</div>` : html`<p class="empty">${t('tagEmpty', lang)}</p>`;
  const main = html`${pageHeroFor(title, html`${t('tagLead', lang)} ${tHtml('tagCount', lang, { n: num(posts.length) })}`)}<section class="band band-white"><div class="wrap">${list}<p class="back"><a class="link" href="${langPath('/blog', lang)}">${t('allPosts', lang)}</a></p></div></section>`;
  const path = `/blog/tag/${encodeURIComponent(tag)}`;
  // SEO-A: a tag page is a thin listing — never indexed, its links followed (it is not in the sitemap either); the other
  // language's switch only when the tag has posts there
  const there = postsFor(ctx, 'blog', tag, other(lang)).length > 0;
  return {
    main, seo: seo(ctx, path, title, t('tagLead', lang), { alternates: {}, noindex: true, follow: true }), pageType: 'blog-tag', status: posts.length ? 200 : 404,
    otherLangPath: there ? langPath(path, other(lang)) : null,
  };
}

function blogPost(ctx: RenderCtx, p: SitePostView): View {
  const { lang } = ctx;
  const title = tl(p.title, lang);
  const md = tl(p.body, lang);
  const body = renderMarkdown(md, { lang, ...proseOptions(ctx, 'p-') });
  const path = `/blog/${p.slug}`;
  const url = ctx.origin + langPath(path, lang);
  const author = p.authorName ? tl(p.authorName, lang) : '';
  const date = dateText(p.publishedAt);
  const updated = p.updatedAt && dateText(p.updatedAt) !== date ? dateText(p.updatedAt) : '';
  const meta = html`<p class="post-meta">${date ? html`<time datetime="${p.publishedAt}">${num(date)}</time>` : ''}${author ? html` · ${t('by', lang, { author })}` : ''} · ${tHtml('readingTime', lang, { n: num(readingMinutes(md)) })}${
    updated ? html` · ${tHtml('updated', lang, { date: num(updated) })}` : ''}</p>`;
  const tags = p.tags.length
    ? html`<ul class="tags" role="list" aria-label="${t('tags', lang)}">${p.tags.map((tag) => html`<li><a class="tag" href="${langPath(`/blog/tag/${encodeURIComponent(tag)}`, lang)}">${tag}</a></li>`)}</ul>`
    : '';
  const share = html`<p class="share"><a class="link" href="${`https://wa.me/?text=${encodeURIComponent(`${title} ${url}`)}`}" rel="noopener" target="_blank">${icon('message-circle')}<span>${t('shareWhatsApp', lang)}</span></a></p>`;
  const related = postsFor(ctx, 'blog').filter((x) => x.id !== p.id && x.tags.some((tg) => p.tags.includes(tg))).slice(0, 3);
  const relatedHtml = related.length ? html`<section class="band band-paper" aria-labelledby="related"><div class="wrap"><h2 id="related" class="signal-title"><span class="chev" aria-hidden="true"></span>${t('related', lang)}</h2><div class="post-grid">${related.map((r) => postCard(ctx, r))}</div></div></section>` : '';
  const cover = image(ctx, p.coverMediaId ? { mediaId: p.coverMediaId } : null, { priority: true, sizes: '(max-width: 760px) 100vw, 760px', cls: 'post-hero-img' });
  const head = html`<header class="page-hero post-head"><div class="wrap">${breadcrumbNav(ctx, [{ name: t('blogCrumb', lang), path: langPath('/blog', lang) }, { name: title, path: null }])}<h1>${numText(title)}</h1>${meta}</div></header>`;
  const article = html`<article class="post">${head}<div class="band band-white post-band"><div class="wrap post-layout">${toc(ctx, body.headings, 'toc')}<div class="prose prose-narrow">${cover}${body.html}${tags}${share}</div></div></div></article>`;
  const main = html`${article}${relatedHtml}${postCta(ctx)}`;
  const ogId = ogImageIdFor(p.seo, lang) ?? p.coverMediaId;
  const og = ogImage(ctx, ogId);
  const jsonLd = [
    blogPosting(ctx, { url, headline: title, description: tl(p.excerpt, lang) || plainText(md).slice(0, 200), datePublished: p.publishedAt, dateModified: p.updatedAt, author: author || null, image: og ? mediaUrl(ctx, og.path) : null }),
    breadcrumbList([{ name: t('blogCrumb', lang), url: ctx.origin + langPath('/blog', lang) }, { name: title, url }]),
  ];
  // SEO-D: the post's «أسئلة شائعة» (its `####` questions) as a FAQPage
  const faq = postFaq(md);
  if (faq.length) jsonLd.push(faqJsonLd(faq));
  const alternates = postAlternates(p, path);
  return {
    main, jsonLd, pageType: 'blog-post', status: 200, otherLangPath: postOffered(p, other(lang)) ? langPath(path, other(lang)) : null,
    seo: { title: tl(p.seo?.title, lang) || title, description: tl(p.seo?.description, lang) || tl(p.excerpt, lang), path: langPath(path, lang), alternates, ogType: 'article', ogImageMediaId: ogId, noindex: !!p.seo?.noindex },
  };
}

/* ------------------------------------------------------------------ help */

function contactBox(ctx: RenderCtx): SafeHtml {
  const { lang } = ctx;
  const wa = whatsAppUrl(ctx.settings.brand.salesWhatsApp, t('waSales', lang));
  return html`<aside class="help-contact"><h2>${t('helpContactTitle', lang)}</h2><p>${t('helpContactText', lang)}</p><div class="actions"><a class="btn btn-secondary" href="${hrefOf(ctx, '/contact') ?? '/contact'}"><span>${t('contactUs', lang)}</span></a>${
    wa ? html`<a class="link" href="${wa}" rel="noopener" target="_blank">${t('messageWhatsApp', lang)}</a>` : ''}</div></aside>`;
}

function helpHero(ctx: RenderCtx, value = ''): SafeHtml {
  const { lang } = ctx;
  return html`<section class="page-hero help-hero" aria-labelledby="page-title"><div class="wrap"><h1 id="page-title">${t('helpH1', lang)}</h1><p>${t('helpLead', lang)}</p>${helpSearchForm(ctx, 'help-q', t('helpSearchHint', lang), value)}</div></section>`;
}

function helpHub(ctx: RenderCtx): View {
  const { lang } = ctx;
  const featured = postsFor(ctx, 'help').filter((p) => p.featured).slice(0, 6);
  const main = html`${helpHero(ctx)}<section class="band band-white" aria-labelledby="cats"><div class="wrap"><h2 id="cats" class="signal-title"><span class="chev" aria-hidden="true"></span>${t('categories', lang)}</h2>${categoryGrid(ctx)}</div></section>${
    featured.length ? html`<section class="band band-paper" aria-labelledby="start"><div class="wrap"><h2 id="start" class="signal-title"><span class="chev" aria-hidden="true"></span>${t('helpFeatured', lang)}</h2><ul class="article-list" role="list">${featured.map((p) => articleItem(ctx, p))}</ul></div></section>` : ''}<section class="band band-white"><div class="wrap">${contactBox(ctx)}</div></section>`;
  // SEO-A: the hub is indexed in a language that has articles; hreflang only when both have them
  const has = (l: Lang) => postsFor(ctx, 'help', null, l).length > 0;
  const title = t('helpSeoTitle', lang);
  const cats = ctx.posts.categories.filter((c) => c.kind === 'help' && tl(c.name, lang) && postsFor(ctx, 'help').some((p) => p.categoryId === c.id));
  const url = ctx.origin + langPath('/help', lang);
  return {
    main, seo: seo(ctx, '/help', title, t('helpSeoDescription', lang), { alternates: bothIf('/help', has), noindex: !has(lang), follow: true }), pageType: 'help', status: 200,
    otherLangPath: has(other(lang)) ? langPath('/help', other(lang)) : null,
    jsonLd: [webPage(ctx, 'CollectionPage', url, title, itemList(cats.map((c) => ({ name: tl(c.name, lang), url: ctx.origin + langPath(`/help/${c.slug}`, lang) }))))],
  };
}

function articleItem(ctx: RenderCtx, p: SitePostView): SafeHtml {
  const href = postPath(ctx, p);
  if (!href) return html``;
  const excerpt = tl(p.excerpt, ctx.lang);
  return html`<li><a class="article-link" href="${href}"><b>${numText(tl(p.title, ctx.lang))}</b>${excerpt ? html`<span>${numText(excerpt)}</span>` : ''}</a></li>`;
}

function helpCategory(ctx: RenderCtx, c: SiteCategoryView): View {
  const { lang } = ctx;
  const name = tl(c.name, lang);
  const posts = postsFor(ctx, 'help').filter((p) => p.categoryId === c.id);
  const others = ctx.posts.categories.filter((x) => x.kind === 'help' && x.id !== c.id && tl(x.name, lang));
  const path = `/help/${c.slug}`;
  const list = posts.length ? html`<ul class="article-list" role="list">${posts.map((p) => articleItem(ctx, p))}</ul>` : html`<p class="empty">${t('categoryEmpty', lang)}</p>`;
  const main = html`<section class="page-hero" aria-labelledby="page-title"><div class="wrap">${breadcrumbNav(ctx, [{ name: t('helpCenter', lang), path: langPath('/help', lang) }, { name, path: null }])}<h1 id="page-title">${numText(name)}</h1>${
    tl(c.description, lang) ? html`<p>${numText(tl(c.description, lang))}</p>` : ''}<p class="post-meta">${tHtml('articleCount', lang, { n: num(posts.length) })}</p></div></section><section class="band band-white"><div class="wrap">${list}</div></section>${
    others.length ? html`<section class="band band-paper" aria-labelledby="others"><div class="wrap"><h2 id="others" class="signal-title"><span class="chev" aria-hidden="true"></span>${t('otherCategories', lang)}</h2><ul class="chips" role="list">${others.map((x) => html`<li><a class="tag" href="${langPath(`/help/${x.slug}`, lang)}">${numText(tl(x.name, lang))}</a></li>`)}</ul></div></section>` : ''}`;
  // SEO-A: a category has a page in a language where it has a name (server.ts: else 404); it is indexed (and in the
  // sitemap) only with articles there, and hreflang names both only when both have them
  const has = (l: Lang) => !!tl(c.name, l) && postsFor(ctx, 'help', null, l).some((p) => p.categoryId === c.id);
  const url = ctx.origin + langPath(path, lang);
  const entries: ListEntry[] = posts.flatMap((p) => { const href = postPath(ctx, p); return href ? [{ name: tl(p.title, lang), url: ctx.origin + href }] : []; });
  return {
    main, pageType: 'help-category', status: 200, otherLangPath: tl(c.name, other(lang)) ? langPath(path, other(lang)) : null,
    seo: seo(ctx, path, name, tl(c.description, lang), { alternates: bothIf(path, has), noindex: !posts.length, follow: true }),
    jsonLd: [
      webPage(ctx, 'CollectionPage', url, name, itemList(entries)),
      breadcrumbList([{ name: t('helpCenter', lang), url: ctx.origin + langPath('/help', lang) }, { name, url }]),
    ],
  };
}

function helpArticle(ctx: RenderCtx, c: SiteCategoryView, p: SitePostView): View {
  const { lang } = ctx;
  const title = tl(p.title, lang);
  const cat = tl(c.name, lang);
  const md = tl(p.body, lang);
  const body = renderMarkdown(md, { lang, ...proseOptions(ctx, 'a-') });
  const path = `/help/${c.slug}/${p.slug}`;
  const url = ctx.origin + langPath(path, lang);
  const updated = dateText(p.updatedAt ?? p.publishedAt);
  const related = postsFor(ctx, 'help').filter((x) => x.categoryId === c.id && x.id !== p.id).slice(0, 4);
  const contact = hrefOf(ctx, '/contact') ?? '/contact';
  const main = html`<article class="post"><header class="page-hero post-head"><div class="wrap">${breadcrumbNav(ctx, [{ name: t('helpCenter', lang), path: langPath('/help', lang) }, { name: cat, path: langPath(`/help/${c.slug}`, lang) }, { name: title, path: null }])}<h1>${numText(title)}</h1>${
    updated ? html`<p class="post-meta">${tHtml('updated', lang, { date: num(updated) })}</p>` : ''}</div></header><div class="band band-white post-band"><div class="wrap post-layout">${toc(ctx, body.headings, 'tocArticle')}<div class="prose prose-narrow">${body.html}<p class="article-contact"><a class="link" href="${contact}">${t('articleContact', lang)}</a></p></div></div></div></article>${
    related.length ? html`<section class="band band-paper" aria-labelledby="related"><div class="wrap"><h2 id="related" class="signal-title"><span class="chev" aria-hidden="true"></span>${t('relatedArticles', lang)}</h2><ul class="article-list" role="list">${related.map((r) => articleItem(ctx, r))}</ul><p class="back"><a class="link" href="${langPath(`/help/${c.slug}`, lang)}">${t('backTo', lang, { category: cat })}</a></p></div></section>` : ''}`;
  // Phase 7: the article itself (its image: the first figure of the body)
  const jsonLd = [
    article(ctx, {
      url, headline: title, description: tl(p.excerpt, lang) || plainText(md).slice(0, 200), datePublished: p.publishedAt, dateModified: p.updatedAt,
      image: body.firstImage ? mediaUrl(ctx, body.firstImage) : null,
    }),
    breadcrumbList([
      { name: t('helpCenter', lang), url: ctx.origin + langPath('/help', lang) }, { name: cat, url: ctx.origin + langPath(`/help/${c.slug}`, lang) }, { name: title, url },
    ]),
  ];
  const alternates = postAlternates(p, path);
  return {
    main, jsonLd, pageType: 'help-article', status: 200, otherLangPath: postOffered(p, other(lang)) ? langPath(path, other(lang)) : null,
    seo: { title: tl(p.seo?.title, lang) || title, description: tl(p.seo?.description, lang) || tl(p.excerpt, lang), path: langPath(path, lang), alternates, ogType: 'article', ogImageMediaId: ogImageIdFor(p.seo, lang), noindex: !!p.seo?.noindex },
  };
}

function helpSearch(ctx: RenderCtx, q: string, results: readonly SitePostView[] | 'short' | 'rate'): View {
  const { lang } = ctx;
  const title = t('searchH1', lang, { q });
  const body = results === 'short' ? html`<p class="empty">${t('searchShort', lang)}</p>`
    : results === 'rate' ? html`<p class="empty">${t('searchRate', lang)}</p>`
      : results.length
        ? html`<p class="post-meta">${tHtml('resultCount', lang, { n: num(results.length) })}</p><ul class="article-list" role="list">${results.map((p) => articleItem(ctx, p))}</ul>`
        : html`<div class="empty-state"><h2>${t('noResults', lang)}</h2><p>${t('noResultsHint', lang)}</p></div>`;
  const main = html`${helpHero(ctx, q)}<section class="band band-white" aria-labelledby="results-title"><div class="wrap"><h2 id="results-title" class="results-title">${title}</h2>${body}<p class="back"><a class="link" href="${langPath('/help', lang)}">${t('clearSearch', lang)}</a></p></div></section>`;
  return { main, seo: seo(ctx, '/help', title, '', { noindex: true }), pageType: 'help-search', status: 200, otherLangPath: null };
}

/* ------------------------------------------------------------------ /signin */

function signin(ctx: RenderCtx, v: Extract<SiteView, { kind: 'signin' }>): View {
  const { lang } = ctx;
  if (v.find) return findCenter(ctx, v.baseDomain);
  const errors = {
    required: t('signinRequired', lang), shape: t('signinShape', lang), not_found: t('signinNotFound', lang), rate: t('signinRate', lang), unavailable: t('signinUnavailable', lang),
  } as const;
  const error = v.error ? errors[v.error] : '';
  // the form's answer is a 302 to https://<slug>.<base>/admin/login (development: http, the dev server's port). No link to
  // the platform team's sign-in (Phase 7: the console lives on its own host, never linked from the marketing site)
  if (/^[a-z0-9.-]{1,253}$/i.test(v.baseDomain)) {
    ctx.needs.formRedirect = ctx.origin.startsWith('https:') ? `https://*.${v.baseDomain}` : `http://*.${v.baseDomain}:*`;
  }
  const id = 'signin-center';
  const field = html`<div class="field"><label for="${id}">${t('signinLabel', lang)}</label><span class="slug-input" dir="ltr"><input${attrs({
    id, name: 'center', type: 'text', required: true, maxlength: 253, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', inputmode: 'url',
    placeholder: 'alnour', value: v.value || null, 'aria-invalid': error ? 'true' : null, 'aria-describedby': `${id}-hint${error ? ` ${id}-err` : ''}`,
  })}><span class="suffix" aria-hidden="true">.${v.baseDomain}</span></span><p class="field-hint" id="${id}-hint">${t('signinHint', lang, { base: v.baseDomain })}</p>${
    error ? html`<p class="field-error" id="${id}-err" role="alert">${error}</p>` : ''}</div>`;
  const signup = hrefOf(ctx, '/signup') ?? '/signup';
  const main = html`<section class="page-hero signin" aria-labelledby="page-title"><div class="wrap"><h1 id="page-title">${t('signinH1', lang)}</h1><p>${t('signinLead', lang)}</p><div class="form-card signin-card"><form class="signin-form" method="get" action="${langPath('/signin', lang)}" data-signin-form>${field}<button class="btn btn-primary btn-l" type="submit"><span>${t('signin', lang)}</span></button></form><p class="signin-links"><a class="link" href="${langPath('/signin', lang)}?find=1">${t('signinForgot', lang)}</a></p><p class="field-hint">${t('signinCustomDomain', lang)}</p></div><p class="signin-links"><a class="link" href="${signup}">${t('signinNoAccount', lang)}</a></p></div></section>`;
  return { main, seo: seo(ctx, '/signin', t('signinSeoTitle', lang), t('signinSeoDescription', lang)), pageType: 'signin', status: 200, otherLangPath: langPath('/signin', other(lang)) };
}

function findCenter(ctx: RenderCtx, baseDomain: string): View {
  const { lang } = ctx;
  const phone = 'find-phone';
  const code = 'find-code';
  const main = html`<section class="page-hero signin" aria-labelledby="page-title"><div class="wrap"><h1 id="page-title">${t('findH1', lang)}</h1><p>${t('findLead', lang)}</p><div class="form-card signin-card" data-find-center data-start="${API.saas.findCenter.start}" data-verify="${API.saas.findCenter.verify}" data-base="${baseDomain}">
<noscript><p class="form-status">${t('noscript', lang)}</p></noscript>
<form class="find-step" data-step="phone" novalidate><div class="field"><label for="${phone}">${t('fPhone', lang)}</label><input${attrs({ id: phone, name: 'phone', type: 'tel', dir: 'ltr', inputmode: 'tel', autocomplete: 'tel', required: true, maxlength: 20, placeholder: t('fPhoneHint', lang), 'aria-describedby': `${phone}-err` })}><p class="field-error" id="${phone}-err" hidden></p></div><div class="hp" aria-hidden="true"><label>Website <input type="text" name="website" tabindex="-1" autocomplete="off"></label></div><button class="btn btn-primary btn-l" type="submit"><span>${t('findSend', lang)}</span></button></form>
<form class="find-step" data-step="code" novalidate hidden><p class="form-note" role="status">${t('findSent', lang)}</p><div class="field"><label for="${code}">${t('findCode', lang)}</label><input${attrs({ id: code, name: 'code', type: 'text', dir: 'ltr', inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9]{6}', maxlength: 6, required: true, 'aria-describedby': `${code}-hint ${code}-err` })}><p class="field-hint" id="${code}-hint">${t('findCodeHint', lang)}. ${t('findNotArrived', lang)}</p><p class="field-error" id="${code}-err" hidden></p></div><button class="btn btn-primary btn-l" type="submit"><span>${t('findVerify', lang)}</span></button><p class="find-actions"><button type="button" class="btn btn-quiet btn-s" data-resend disabled>${t('findResend', lang)}</button><button type="button" class="btn btn-quiet btn-s" data-change>${t('findChange', lang)}</button></p></form>
<div class="find-step" data-step="result" hidden tabindex="-1"><h2>${t('findResult', lang)}</h2><ul class="center-list" role="list" data-centers></ul></div>
<p class="form-status" role="alert" data-form-status hidden></p></div><p class="signin-links"><a class="link" href="${langPath('/signin', lang)}">${t('backToSignin', lang)}</a></p></div></section>`;
  // the view is noindex with the canonical /signin (docs/design/copy/signin.md)
  return { main, seo: seo(ctx, '/signin', t('findH1', lang), t('findSeoDescription', lang), { noindex: true }), pageType: 'signin-find', status: 200, otherLangPath: `${langPath('/signin', other(lang))}?find=1` };
}

/* ------------------------------------------------------------------ system */

function notFound(ctx: RenderCtx, baseDomain: string): View {
  const { lang } = ctx;
  const main = html`<section class="page-hero system-page" aria-labelledby="page-title"><div class="wrap"><h1 id="page-title">${t('notFoundTitle', lang)}</h1><p>${t('notFoundBody', lang)}</p><div class="hero-cta">${
    button(ctx, { label: { ar: t('homePage', 'ar'), en: t('homePage', 'en') }, href: '/' }, 'primary')}${button(ctx, { label: { ar: t('helpCenter', 'ar'), en: t('helpCenter', 'en') }, href: '/help' }, 'secondary')}</div><p class="field-hint">${
    t('notFoundCenter', lang, { base: baseDomain })} <a class="link" href="${langPath('/signin', lang)}">${t('signin', lang)}</a></p></div></section>`;
  return { main, seo: { ...seo(ctx, ctx.path, t('notFoundTitle', lang), '', { noindex: true }), path: ctx.path, alternates: {} }, pageType: 'not-found', status: 404, otherLangPath: null };
}

function serverError(ctx: RenderCtx): View {
  const { lang } = ctx;
  const main = html`<section class="page-hero system-page" aria-labelledby="page-title"><div class="wrap"><h1 id="page-title">${t('errorTitle', lang)}</h1><p>${t('errorBody', lang)}</p><div class="hero-cta"><a class="btn btn-primary btn-l" href="${ctx.path}"><span>${t('retry', lang)}</span></a>${
    button(ctx, { label: { ar: t('homePage', 'ar'), en: t('homePage', 'en') }, href: '/' }, 'secondary')}</div></div></section>`;
  return { main, seo: { ...seo(ctx, ctx.path, t('errorTitle', lang), '', { noindex: true }), path: ctx.path, alternates: {} }, pageType: 'error', status: 500, otherLangPath: null };
}

/** Render a view's content (the caller wraps it in the document). */
export function renderView(ctx: RenderCtx, v: SiteView, baseDomain: string): View {
  switch (v.kind) {
    case 'blog-index': return blogIndex(ctx, v.page) ?? notFound(ctx, baseDomain);
    case 'blog-tag': return blogTag(ctx, v.tag);
    case 'blog-post': return blogPost(ctx, v.post);
    case 'help-hub': return helpHub(ctx);
    case 'help-category': return helpCategory(ctx, v.category);
    case 'help-article': return helpArticle(ctx, v.category, v.post);
    case 'help-search': return helpSearch(ctx, v.q, v.results);
    case 'signin': return signin(ctx, v);
    case 'not-found': return notFound(ctx, baseDomain);
    case 'error': return serverError(ctx);
  }
}

/** A slug typed into /signin → the center's slug, or null when it is not one ('alnour', 'alnour.ecms.tadreb.live', 'https://alnour…/admin'). */
export function slugFromSigninInput(input: string, baseDomain: string): string | null {
  let v = input.trim().toLowerCase();
  if (!v) return null;
  v = v.replace(/^https?:\/\//, '').split(/[/?#]/)[0] ?? '';
  v = v.replace(/:\d+$/, '').replace(/\.$/, '');
  const base = baseDomain.toLowerCase();
  if (v.endsWith(`.${base}`)) v = v.slice(0, -(base.length + 1));
  return SLUG_RE.test(v) ? v : null;
}
