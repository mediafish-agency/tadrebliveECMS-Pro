/**
 * `hero` (docs/DESIGN.md §9.5): the page's h1.
 *  - `split`: copy on the start side (5.2/12), the picture on the end side — `mock: 'pos'` is the composed stage, another
 *    mock its screen, else the uploaded image; the reassurance points and the flow line under it;
 *  - `mockup`: the same with the chosen screen alone;
 *  - `centered`: the page hero of inner pages (/pricing, /about …): headline and lead centred, optional buttons.
 * Always on paper; the trust bar or the pricing cards that follow close it on the same paper.
 */
import { html } from '../html.js';
import { tl } from '../i18n.js';
import { flowLabel, heroStage, screenFigure } from '../mocks/index.js';
import { numText } from '../num.js';
import { buttonPair, image, sectionOpen, titleId } from '../context.js';
import type { BlockRenderer } from './types.js';

export const renderHero: BlockRenderer<'hero'> = ({ s, ctx, variant }) => {
  const d = s.data;
  const { lang } = ctx;
  const title = tl(d.title, lang);
  const lead = tl(d.subtitle, lang);
  const eyebrow = tl(d.eyebrow, lang);
  const isH1 = !ctx.h1;
  ctx.h1 = true;
  const id = titleId(s.id);
  // SEO-A: the page's one h1 even when the hero has no headline in this language — the page's title, for screen readers
  // and crawlers only (`.sr-only`), never a second visible heading
  const pageTitle = tl(ctx.page?.title, lang) || ctx.product;
  const h = title ? (isH1 ? html`<h1 id="${id}">${numText(title)}</h1>` : html`<h2 id="${id}" class="hero-h">${numText(title)}</h2>`)
    : isH1 ? html`<h1 id="${id}" class="sr-only">${numText(pageTitle)}</h1>` : '';
  const [primary, secondary] = buttonPair(ctx, d.primary, d.secondary);
  const cta = primary.html || secondary!.html ? html`<div class="hero-cta">${primary}${secondary}</div>` : '';
  const badges = d.badges.map((b) => tl(b.text, lang)).filter(Boolean);
  const assure = badges.length ? html`<ul class="hero-assure" role="list">${badges.map((b) => html`<li><span>${numText(b)}</span></li>`)}</ul>` : '';
  const open = sectionOpen(s.id, s.anchor, { cls: variant === 'centered' ? 'page-hero' : 'hero', labelledBy: title || isH1 ? id : null, label: title || isH1 ? null : ctx.product });

  if (variant === 'centered') {
    const media = image(ctx, d.media, { priority: true, sizes: '(max-width: 1200px) 100vw, 1200px', cls: 'page-hero-img' });
    return html`${open}<div class="wrap">${eyebrow ? html`<p class="hero-eyebrow">${numText(eyebrow)}</p>` : ''}${h}${lead ? html`<p>${numText(lead)}</p>` : ''}${cta}${assure}${media}</div></section>`;
  }

  const picture = d.mock === 'pos' && variant === 'split'
    ? heroStage(lang)
    : d.mock
      ? screenFigure(d.mock, lang, { reveal: false, uid: s.id })
      : image(ctx, d.media, { priority: true, sizes: '(max-width: 1100px) 100vw, 680px', cls: 'hero-img' });
  const flow = variant === 'split' ? d.flow.map((f) => tl(f, lang)).filter(Boolean) : [];
  const flowList = flow.length
    ? html`<ol class="flow" role="list" aria-label="${flowLabel(lang)}">${flow.map((f, i) => (i === 0 ? html`<li><b>${numText(f)}</b></li>` : html`<li>${numText(f)}</li>`))}</ol>`
    : '';
  const single = picture.html ? '' : ' hero-solo';
  const copy = html`<div class="hero-copy">${eyebrow ? html`<p class="hero-eyebrow">${numText(eyebrow)}</p>` : ''}${h}${lead ? html`<p class="hero-lead">${numText(lead)}</p>` : ''}${cta}${assure}</div>`;
  return html`${open}<div class="wrap hero-grid${single}">${copy}${picture}${flowList}</div></section>`;
};
