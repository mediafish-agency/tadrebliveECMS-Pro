/**
 * Text and media blocks: `rich-text` (Markdown, richtext.ts), `image`, `video` (a YouTube facade: a self-hosted poster
 * and a link; site.js swaps in the youtube-nocookie frame on click, and only then does the page need `frame-src`),
 * `comparison` (a real table), `mock-screen` (one product screen in its device) and `logo-strip`.
 * Phase 7 (docs/PHASE7-PLAN.md §C.3): an image may stand in a browser / phone frame (a real screenshot); a video may be
 * an uploaded MP4 (`source: 'file'`): click-to-play (with its VideoObject JSON-LD) or a silent loop while on screen;
 * Markdown images alone in their paragraph are figures (richtext.ts `figures`).
 */
import { YOUTUBE_ID_RE } from '@ecms/shared';
import { attrs, html } from '../html.js';
import { t, tl } from '../i18n.js';
import { icon } from '../icons.js';
import { deviceFrame, screenFigure } from '../mocks/index.js';
import { numText } from '../num.js';
import { markdown } from '../richtext.js';
import { safeHref } from '../url.js';
import { frameOf, image, mediaUrl, sectionHead, sectionOpen, shotArt, titleId, videoEl, videoFile, videoPoster, type RenderCtx } from '../context.js';
import { videoObject } from '../jsonld.js';
import type { BlockRenderer } from './types.js';

/** `imageSize` for Markdown images: the intrinsic size of an uploaded file, looked up in the page's media. */
export function mediaSizeOf(ctx: RenderCtx): (src: string) => { width: number; height: number } | null {
  return (src) => {
    for (const m of ctx.media.values()) {
      const v = m.variants.find((x) => x.path === src);
      if (v) return { width: v.w, height: v.h ?? Math.round((v.w * m.height) / Math.max(1, m.width)) };
    }
    return null;
  };
}

/**
 * `imageSet` for Markdown figures (Phase 7): the library image one of whose stored variants `src` is — its intrinsic
 * size and every variant for the srcset (the stored relative paths; richtext.ts links them through mediaBase).
 */
export function mediaSetOf(ctx: RenderCtx): (src: string) => { width: number; height: number; variants: { path: string; w: number }[] } | null {
  return (src) => {
    for (const m of ctx.media.values()) {
      if (!m.variants.some((x) => x.path === src)) continue;
      return { width: m.width, height: m.height, variants: m.variants.map((v) => ({ path: v.path, w: v.w })) };
    }
    return null;
  };
}

/** The Markdown options of the platform's prose (rich text, posts, help): sizes, figures, the media CDN. */
export const proseOptions = (ctx: RenderCtx, idPrefix: string) => ({ idPrefix, imageSize: mediaSizeOf(ctx), imageSet: mediaSetOf(ctx), figures: true, mediaBase: ctx.mediaBase });

export const renderRichText: BlockRenderer<'rich-text'> = ({ s, ctx, band, variant }) => {
  const body = tl(s.data.body, ctx.lang);
  const prose = markdown(body, ctx.lang, proseOptions(ctx, `${s.id}-`));
  // running text of the page: an unnamed section (no landmark), so it never repeats the hero's name
  return html`${sectionOpen(s.id, s.anchor, { band, spacing: s.design?.spacing })}<div class="wrap"><div class="prose${variant === 'wide' ? '' : ' prose-narrow'}">${prose}</div></div></section>`;
};

export const renderImage: BlockRenderer<'image'> = ({ s, ctx, band }) => {
  const d = s.data;
  const caption = tl(d.caption, ctx.lang);
  const frame = frameOf(d);
  const sizes = frame === 'phone' ? '(max-width: 640px) 70vw, 360px'
    : d.width === 'full' ? '100vw' : d.width === 'wide' ? '(max-width: 1200px) 100vw, 1200px' : '(max-width: 760px) 100vw, 760px';
  const img = frame ? shotArt(ctx, d, { sizes }) : image(ctx, d.media, { sizes });
  if (!img.html) return html``;
  const fig = html`<figure class="img img-${d.width}${frame ? ` shot shot-${frame}` : ''}">${img}${caption ? html`<figcaption>${numText(caption)}</figcaption>` : ''}</figure>`;
  return html`${sectionOpen(s.id, s.anchor, { band, label: caption || null, spacing: s.design?.spacing })}${d.width === 'full' ? fig : html`<div class="wrap">${fig}</div>`}</section>`;
};

/** Phase 7: an uploaded MP4 — click-to-play (with its VideoObject) or a silent loop — optionally in a device frame. */
function fileVideo(s: Parameters<BlockRenderer<'video'>>[0]['s'], ctx: RenderCtx, band: Parameters<BlockRenderer<'video'>>[0]['band']) {
  const d = s.data;
  const title = tl(d.title, ctx.lang);
  const player = videoEl(ctx, d.file, { playback: d.playback, poster: d.poster });
  if (!player.html) return html``;
  const frame = frameOf(d);
  const art = frame ? deviceFrame(frame, player, d.framePath ?? '') : player;
  const m = d.file ? ctx.media.get(d.file.mediaId) : undefined;
  if (d.playback === 'click' && m && d.file) {
    const file = videoFile(m);
    const poster = videoPoster(ctx, m, d.poster);
    const alt = tl(d.file.alt, ctx.lang) || tl(m.alt, ctx.lang);
    if (file && poster) {
      ctx.jsonLd.push(videoObject({
        name: title || alt, description: alt || title, thumbnailUrl: mediaUrl(ctx, poster.path), contentUrl: mediaUrl(ctx, file.path),
        durationMs: m.durationMs ?? null, uploadDate: ctx.page?.publishedAt ?? null, lang: ctx.lang,
      }));
    }
  }
  const open = sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, label: title ? null : (tl(d.file?.alt, ctx.lang) || ctx.product), spacing: s.design?.spacing });
  return html`${open}<div class="wrap">${sectionHead(s.id, title, '')}<figure class="video video-file${frame ? ` shot shot-${frame}` : ''}">${art}</figure></div></section>`;
}

export const renderVideo: BlockRenderer<'video'> = ({ s, ctx, band }) => {
  const d = s.data;
  if (d.source === 'file') return fileVideo(s, ctx, band);
  const title = tl(d.title, ctx.lang);
  if (!d.youtubeId || !YOUTUBE_ID_RE.test(d.youtubeId)) return html``;
  ctx.needs.youtube = true;
  const poster = image(ctx, d.poster, { sizes: '(max-width: 960px) 100vw, 960px', cls: 'video-poster' });
  const watch = `https://www.youtube.com/watch?v=${d.youtubeId}`;
  const label = t('playVideo', ctx.lang, { title: title || ctx.product });
  const facade = html`<a class="video-facade"${attrs({ href: watch, 'data-youtube': d.youtubeId, 'aria-label': label, rel: 'noopener', target: '_blank' })}>${poster}<span class="video-play" aria-hidden="true">${icon('play')}</span></a>`;
  const open = sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, label: title ? null : label, spacing: s.design?.spacing });
  return html`${open}<div class="wrap">${sectionHead(s.id, title, '')}<div class="video">${facade}</div></div></section>`;
};

export const renderComparison: BlockRenderer<'comparison'> = ({ s, ctx, band }) => {
  const d = s.data;
  const { lang } = ctx;
  const title = tl(d.title, lang);
  const cols = d.columns.map((c) => ({ label: tl(c.label, lang), hl: c.highlight }));
  const cell = (c: (typeof d.rows)[number]['cells'][number] | undefined) => {
    if (!c) return html`<td></td>`;
    const text = tl(c.text, lang);
    if (c.kind === 'text') return html`<td>${numText(text)}</td>`;
    const word = t(c.kind, lang);
    const ico = c.kind === 'yes' ? 'circle-check' : c.kind === 'no' ? 'circle-x' : 'circle-dashed';
    return html`<td class="is-${c.kind}">${icon(ico)}<span class="${text ? '' : 'sr-only'}">${text ? numText(text) : word}</span></td>`;
  };
  const head = html`<tr><td></td>${cols.map((c) => html`<th scope="col"${c.hl ? html` class="hl"` : ''}>${numText(c.label)}</th>`)}</tr>`;
  const rows = d.rows.filter((r) => tl(r.label, lang)).map((r) => html`<tr><th scope="row">${numText(tl(r.label, lang))}</th>${cols.map((_, i) => cell(r.cells[i]))}</tr>`);
  return html`${sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, spacing: s.design?.spacing })}<div class="wrap">${sectionHead(s.id, title, numText(tl(d.subtitle, lang)))}<div class="table-wrap compare" tabindex="0" role="region"${attrs({ 'aria-label': title || null })}><table><thead>${head}</thead><tbody>${rows}</tbody></table></div></div></section>`;
};

export const renderMockScreen: BlockRenderer<'mock-screen'> = ({ s, ctx, band }) => {
  const d = s.data;
  const title = tl(d.title, ctx.lang);
  const caption = tl(d.caption, ctx.lang);
  const fig = screenFigure(d.screen, ctx.lang, { device: d.device, caption: caption ? numText(caption) : null, uid: s.id });
  return html`${sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, spacing: s.design?.spacing })}<div class="wrap mock-block">${sectionHead(s.id, title, '')}${fig}</div></section>`;
};

export const renderLogoStrip: BlockRenderer<'logo-strip'> = ({ s, ctx, band }) => {
  const d = s.data;
  const title = tl(d.title, ctx.lang);
  const logos = d.logos.map((lg) => {
    const img = image(ctx, { mediaId: lg.media.mediaId, alt: { ar: lg.name, en: lg.name } }, { sizes: '160px', cls: 'logo-img' });
    if (!img.html) return html``;
    const href = safeHref(lg.href);
    return html`<li>${href ? html`<a href="${href}" rel="noopener">${img}</a>` : img}</li>`;
  });
  return html`${sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, spacing: s.design?.spacing })}<div class="wrap">${sectionHead(s.id, title, '', { center: true })}<ul class="logos" role="list">${logos}</ul></div></section>`;
};
