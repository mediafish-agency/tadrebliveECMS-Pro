/**
 * Content blocks of the center sites (S2): about, rich text, FAQ (+ FAQPage JSON-LD), news, the video facade and the
 * gallery (lightbox). Markdown goes through site-kit's richtext.ts (html:false, safe links, uploaded images only).
 * The gallery is left out live when it shows students without the guardian's stamped consent (the publish check
 * refuses that already; the renderer never trusts it alone).
 */
import { YOUTUBE_ID_RE, consentIssues } from '@ecms/shared';
import { attrs, html } from '../../html.js';
import { icon } from '../../icons.js';
import { faqJsonLd } from '../../jsonld.js';
import { numText } from '../../num.js';
import { markdown } from '../../richtext.js';
import { mediaSrc } from '../../context.js';
import { CT, ct, dateText } from './i18n.js';
import type { CenterBlockRenderer, CenterCtx } from './types.js';
import { blockLabel, image, inlineLink, itemHeading, largestSrc, lt, sectionHead, sectionOpen, titleId } from './ui.js';

/** The intrinsic size of an uploaded image a Markdown body shows (no layout shift). */
export const mediaSizeOf = (ctx: CenterCtx) => (src: string): { width: number; height: number } | null => {
  for (const m of ctx.m.media.values()) {
    const v = m.variants.find((x) => x.path === src);
    if (v) return { width: v.w, height: v.h ?? Math.round((v.w * m.height) / m.width) };
  }
  return null;
};

const md = (ctx: CenterCtx, text: string, idPrefix: string) => markdown(text, ctx.lang, { idPrefix, imageSize: mediaSizeOf(ctx), mediaBase: ctx.mediaBase });

export const renderAbout: CenterBlockRenderer<'about'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const title = lt(ctx, d.title);
  const body = lt(ctx, d.body);
  const highlights = d.highlights.filter((h) => lt(ctx, h.text));
  const media = variant === 'image-side' ? image(ctx, d.media, { sizes: '(max-width: 900px) 100vw, 560px', cls: 'about-img' }) : html``;
  if (!title && !body && !highlights.length && !media.html) return html``;
  const open = sectionOpen(s.id, s.anchor, { cls: `c-about about-${variant}${media.html ? ' has-media' : ''}`, band, labelledBy: title ? titleId(s.id) : null, label: title ? null : blockLabel(s.type, ctx.lang), spacing: s.design?.spacing });
  const text = html`<div class="about-text">${sectionHead(ctx, s.id, title, '')}${body ? html`<div class="prose">${md(ctx, body, `${s.id}-`)}</div>` : ''}${
    highlights.length ? html`<ul class="highlights" role="list">${highlights.map((h) => html`<li>${icon(h.icon)}<span>${numText(lt(ctx, h.text))}</span></li>`)}</ul>` : ''}</div>`;
  return html`${open}<div class="wrap about-grid">${text}${media.html ? html`<div class="about-media">${media}</div>` : ''}</div></section>`;
};

export const renderRichText: CenterBlockRenderer<'rich-text'> = ({ s, ctx, band, variant }) => {
  const body = lt(ctx, s.data.body);
  if (!body) return html``;
  // prose without a title of its own: no region landmark (named after the page, it read like the page's other
  // sections — a FAQ titled like its page, a second prose section: axe landmark-unique)
  const open = sectionOpen(s.id, s.anchor, { cls: `c-rich rich-${variant}`, band, label: null, spacing: s.design?.spacing });
  return html`${open}<div class="wrap"><div class="prose${variant === 'wide' ? ' prose-wide' : ''}">${md(ctx, body, `${s.id}-`)}</div></div></section>`;
};

export const renderFaq: CenterBlockRenderer<'faq'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const title = lt(ctx, d.title);
  const items = d.items.filter((it) => lt(ctx, it.q) && lt(ctx, it.a));
  if (!items.length) return html``;
  if (d.jsonLd) ctx.jsonLd.push(faqJsonLd(items.map((it) => ({ q: lt(ctx, it.q), a: lt(ctx, it.a) }))));
  const list = items.map((it, i) => html`<details${i === 0 ? html` open` : ''}><summary><span>${numText(lt(ctx, it.q))}</span></summary><div class="faq-a prose">${md(ctx, lt(ctx, it.a), `${s.id}-${i}-`)}</div></details>`);
  const open = sectionOpen(s.id, s.anchor, { cls: `c-faq faq-${variant}`, band, labelledBy: title ? titleId(s.id) : null, label: title ? null : blockLabel(s.type, ctx.lang), spacing: s.design?.spacing });
  return html`${open}<div class="wrap${variant === 'two-columns' ? ' faq-grid' : ' faq-stack'}">${sectionHead(ctx, s.id, title, '')}<div class="faq">${list}</div></div></section>`;
};

export const renderNews: CenterBlockRenderer<'news'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const title = lt(ctx, d.title);
  const items = d.items.filter((it) => lt(ctx, it.title)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  if (!items.length) return html``;
  const titled = !!title;
  const cards = items.map((it, i) => {
    const text = lt(ctx, it.text);
    const pic = variant === 'cards' ? image(ctx, it.media, { sizes: '(max-width: 720px) 100vw, 380px', cls: 'card-img' }) : html``;
    return html`<li class="news-item card">${pic.html ? html`<div class="card-media">${pic}</div>` : ''}<div class="card-body"><p class="meta"><time datetime="${it.date}">${dateText(it.date, ctx.lang)}</time></p>${
      itemHeading(titled, numText(lt(ctx, it.title)), 'card-title')}${text ? html`<div class="prose small">${md(ctx, text, `${s.id}-${i}-`)}</div>` : ''}${
      it.link ? html`<p class="card-link">${inlineLink(ctx, it.link)}</p>` : ''}</div></li>`;
  });
  const open = sectionOpen(s.id, s.anchor, { cls: `c-news news-${variant}`, band, labelledBy: titled ? titleId(s.id) : null, label: titled ? null : ct('newsTitle', ctx.lang), spacing: s.design?.spacing });
  return html`${open}<div class="wrap">${sectionHead(ctx, s.id, title, '')}<ul class="${variant === 'cards' ? 'cards cards-3' : 'rows'}" role="list">${cards}</ul></div></section>`;
};

export const renderVideo: CenterBlockRenderer<'video'> = ({ s, ctx, band }) => {
  const d = s.data;
  if (!d.youtubeId || !YOUTUBE_ID_RE.test(d.youtubeId)) return html``;
  const title = lt(ctx, d.title);
  ctx.needs.youtube = true;
  const label = ct('playVideo', ctx.lang, { title: title || ctx.name });
  const poster = image(ctx, d.poster, { sizes: '(max-width: 960px) 100vw, 960px', cls: 'video-poster', alt: '' });
  // no third-party request before the click: the poster is the center's own file (or a drawn placeholder)
  const facade = html`<a class="video-facade${poster.html ? '' : ' no-poster'}"${attrs({ href: `https://www.youtube.com/watch?v=${d.youtubeId}`, 'data-youtube': d.youtubeId, 'aria-label': label, rel: 'noopener', target: '_blank' })}>${
    poster}<span class="video-play" aria-hidden="true">${icon('play')}</span></a>`;
  const open = sectionOpen(s.id, s.anchor, { cls: 'c-video', band, labelledBy: title ? titleId(s.id) : null, label: title ? null : ct('video', ctx.lang), spacing: s.design?.spacing });
  return html`${open}<div class="wrap">${sectionHead(ctx, s.id, title, '')}<div class="video">${facade}</div></div></section>`;
};

export const renderGallery: CenterBlockRenderer<'gallery'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  // students in the pictures without the guardians' stamped consent: never shown live
  if (!ctx.preview && consentIssues(s).length) return html``;
  const title = lt(ctx, d.title);
  const shots = d.images.flatMap((im, i) => {
    const pic = image(ctx, im.media, { sizes: '(max-width: 720px) 50vw, 300px', cls: 'gallery-img' });
    const full = largestSrc(ctx, im.media.mediaId);
    if (!pic.html || !full) return [];
    const caption = lt(ctx, im.caption);
    return [html`<li><figure><a class="gallery-link"${attrs({ href: mediaSrc(ctx, full), 'data-lightbox': s.id, 'data-index': i })}>${pic}<span class="sr-only">${CT.galleryOpen[ctx.lang]}${caption ? `: ${caption}` : ''}</span></a>${
      caption ? html`<figcaption>${numText(caption)}</figcaption>` : ''}</figure></li>`];
  });
  if (!shots.length) return html``;
  const open = sectionOpen(s.id, s.anchor, { cls: `c-gallery gallery-${variant}`, band, labelledBy: title ? titleId(s.id) : null, label: title ? null : blockLabel(s.type, ctx.lang), spacing: s.design?.spacing });
  return html`${open}<div class="wrap">${sectionHead(ctx, s.id, title, '')}<ul class="gallery" role="list" data-gallery>${shots}</ul></div></section>`;
};
