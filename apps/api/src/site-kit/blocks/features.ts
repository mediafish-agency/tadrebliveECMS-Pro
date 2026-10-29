/**
 * The content blocks that present features (docs/DESIGN.md §9.5, §9.7):
 *  - `feature-grid`: icon + title + text (+ checks, + a link); the /pricing «كل شيء مشمول» groups (`plain`) or cards;
 *  - `feature-bento`: the 12-column bento of tiles (l = 7, m = 5, s = 4 columns), each tile one link, a small picture at
 *    the bottom, «قريبًا» for an unreleased feature;
 *  - `feature-rows`: `pairs` (before → with, a red chevron between), `alternate` / `stacked` rows of copy + picture; rows
 *    without any picture are a grid of cards (`rows-text`).
 *  Items may carry a `badge` (Phase 6: «جديد»), a small pill after the title.
 *  Phase 7: a row's / tile's picture may be a real screenshot in a browser / phone frame and loop a silent `clip` over
 *  its still (context.ts shotArt); the mock screen, when chosen, still wins. A tile with a clip is not one link (its
 *  clip has its own pause toggle): its title is the link.
 */
import { html, type SafeHtml } from '../html.js';
import { t, tl } from '../i18n.js';
import { icon } from '../icons.js';
import { bentoVisual, screenArt, screenFigure } from '../mocks/index.js';
import { numText } from '../num.js';
import { badgePill, frameOf, hrefOf, image, inlineLink, itemHeading, sectionHead, sectionOpen, shotArt, titleId, type RenderCtx } from '../context.js';
import type { BlockRenderer } from './types.js';

const checks = (lines: readonly { ar: string; en: string }[], ctx: RenderCtx): SafeHtml => {
  const items = lines.map((x) => tl(x, ctx.lang)).filter(Boolean);
  return items.length ? html`<ul class="checks" role="list">${items.map((x) => html`<li>${numText(x)}</li>`)}</ul>` : html``;
};

export const renderFeatureGrid: BlockRenderer<'feature-grid'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const title = tl(d.title, ctx.lang);
  const items = d.items.filter((it) => tl(it.title, ctx.lang)).map((it) => {
    const text = tl(it.text, ctx.lang);
    const link = inlineLink(ctx, it.link);
    const cls = variant === 'cards' ? 'group card' : 'group';
    const body = html`${itemHeading(!!title, html`<span class="ico" aria-hidden="true">${icon(it.icon)}</span>${numText(tl(it.title, ctx.lang))}${badgePill(it.badge, ctx.lang)}`)}${text ? html`<p>${numText(text)}</p>` : ''}${checks(it.bullets, ctx)}${link.html ? html`<p class="group-link">${link}</p>` : ''}`;
    return html`<div class="${cls}">${body}</div>`;
  });
  return html`${sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, spacing: s.design?.spacing })}<div class="wrap">${sectionHead(s.id, title, numText(tl(d.subtitle, ctx.lang)))}<div class="groups cols-${d.columns}">${items}</div></div></section>`;
};

const SPAN = { l: 'span-7', m: 'span-5', s: 'span-4 small' } as const;

export const renderFeatureBento: BlockRenderer<'feature-bento'> = ({ s, ctx, band }) => {
  const d = s.data;
  const { lang } = ctx;
  const title = tl(d.title, lang);
  const tiles = d.items.filter((it) => tl(it.title, lang)).map((it) => {
    const href = hrefOf(ctx, it.link?.href);
    const soon = it.soon ? html` <span class="tag tag-soon">${t('soon', lang)}</span>` : badgePill(it.badge, lang);
    const text = tl(it.text, lang);
    // Phase 7: a clip (a real loop) has its own toggle, so its tile is no single link and its picture is not hidden
    const clip = !it.visual && !it.mock && it.clip ? shotArt(ctx, it, { sizes: '(max-width: 860px) 100vw, 600px' }) : null;
    if (clip?.html) {
      const name = numText(tl(it.title, lang));
      const heading = itemHeading(!!title, html`${href ? html`<a class="tile-link" href="${href}">${name}</a>` : name}${soon}`);
      const badged = !it.soon && !!(it.badge && tl(it.badge, lang));
      return html`<div class="tile ${SPAN[it.size]} has-clip${badged ? ' is-new' : ''} reveal"><div class="tile-text">${heading}${text ? html`<p>${numText(text)}</p>` : ''}</div><div class="tile-visual"><div class="frame${frameOf(it) ? ` shot shot-${frameOf(it)}` : ''}">${clip}</div></div></div>`;
    }
    const visual = it.visual
      ? bentoVisual(it.visual, lang)
      : it.mock
        ? html`<div class="frame screen-art">${screenArt(it.mock, lang)}</div>`
        : it.media
          ? html`<div class="frame${frameOf(it) ? ` shot shot-${frameOf(it)}` : ''}">${shotArt(ctx, { ...it, clip: null }, { sizes: '(max-width: 860px) 100vw, 600px' })}</div>`
          : null;
    const more = href ? html`<span class="more chev" aria-hidden="true"></span>` : '';
    const heading = itemHeading(!!title, html`${numText(tl(it.title, lang))}${soon}`);
    // a tile without a picture (Phase 6: the new features as small tiles): its icon leads, a large tone-on-tone copy of it
    // fills the tile's corner; a badged one gets the accent wash
    const inner = visual
      ? html`<div class="tile-text">${heading}${text ? html`<p>${numText(text)}</p>` : ''}</div>${more}<div class="tile-visual" aria-hidden="true">${visual}</div>`
      : html`<span class="tile-icon" aria-hidden="true">${icon(it.icon)}</span><div class="tile-text">${heading}${text ? html`<p>${numText(text)}</p>` : ''}</div>${more}<span class="tile-mark" aria-hidden="true">${icon(it.icon)}</span>`;
    const badged = !it.soon && !!(it.badge && tl(it.badge, lang));
    const cls = `tile ${SPAN[it.size]}${visual ? '' : ' tile-plain'}${badged ? ' is-new' : ''} reveal`;
    return href ? html`<a class="${cls}" href="${href}">${inner}</a>` : html`<div class="${cls}">${inner}</div>`;
  });
  return html`${sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, spacing: s.design?.spacing })}<div class="wrap">${sectionHead(s.id, title, numText(tl(d.subtitle, lang)))}<div class="bento">${tiles}</div></div></section>`;
};

export const renderFeatureRows: BlockRenderer<'feature-rows'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const { lang } = ctx;
  const title = tl(d.title, lang);
  const head = sectionHead(s.id, title, numText(tl(d.subtitle, lang)));
  const open = sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, spacing: s.design?.spacing });
  const items = d.items.filter((it) => tl(it.title, lang));

  if (variant === 'pairs') {
    const before = t('before', lang, { product: ctx.product });
    const after = t('after', lang, { product: ctx.product });
    const rows = items.map((it) => html`<div class="pair reveal"><p class="was" data-label="${before}">${numText(tl(it.before, lang))}</p><span class="chev to" aria-hidden="true"></span><p class="now"><b>${numText(tl(it.title, lang))}${badgePill(it.badge, lang)}</b>${numText(tl(it.text, lang))}</p></div>`);
    return html`${open}<div class="wrap">${head}<div class="pairs"><div class="pairs-head" aria-hidden="true"><span>${before}</span><span></span><span>${after}</span></div>${rows}</div></div></section>`;
  }

  const rows = items.map((it, i) => {
    const frame = frameOf(it);
    const art = !it.mock && (it.media || it.clip) ? shotArt(ctx, it, { sizes: frame === 'phone' ? '(max-width: 960px) 60vw, 320px' : '(max-width: 960px) 100vw, 640px' }) : null;
    const picture = it.mock ? screenFigure(it.mock, lang, { uid: `${s.id}-${i + 1}` }) : art?.html ? html`<figure class="row-img${frame ? ` shot shot-${frame}` : ''} reveal">${art}</figure>` : '';
    const link = inlineLink(ctx, it.link);
    const text = tl(it.text, lang);
    return html`<div class="row${picture ? '' : ' row-solo'}"><div class="row-copy">${itemHeading(!!title, html`${numText(tl(it.title, lang))}${badgePill(it.badge, lang)}`)}${text ? html`<p>${numText(text)}</p>` : ''}${checks(it.bullets, ctx)}${link.html ? html`<p>${link}</p>` : ''}</div>${picture}</div>`;
  });
  // rows without any picture (a feature page's details) read as a grid of cards rather than a long column of text
  const text = items.every((it) => !it.mock && !it.media && !it.clip) ? ' rows-text' : '';
  return html`${open}<div class="wrap">${head}<div class="rows rows-${variant}${text}">${rows}</div></div></section>`;
};
