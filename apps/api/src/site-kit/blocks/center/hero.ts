/**
 * The center hero (S2): the page's h1 and its one primary action. Layouts: `split` (text on the start side, the image on
 * the end side), `centered`, `image` (the image across the page under a scrim that keeps the text at AA). The image is
 * the LCP candidate: eager with fetchpriority=high when the hero opens the page.
 */
import { html } from '../../html.js';
import { icon } from '../../icons.js';
import { numText } from '../../num.js';
import type { CenterBlockRenderer } from './types.js';
import { MARK, button, image, lt, sectionOpen, titleId } from './ui.js';

export const renderHero: CenterBlockRenderer<'hero'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const title = lt(ctx, d.title);
  const subtitle = lt(ctx, d.subtitle);
  const eyebrow = lt(ctx, d.eyebrow);
  const id = titleId(s.id);
  const first = !ctx.h1;
  ctx.h1 = true;
  const heading = first
    ? html`<h1 id="${id}" class="hero-title">${numText(title || ctx.name)}</h1>`
    : html`<h2 id="${id}" class="hero-title s-title">${MARK}<span>${numText(title || ctx.name)}</span></h2>`;
  const badges = d.badges.filter((b) => lt(ctx, b.text));
  const actions = [button(ctx, d.primary, 'primary'), button(ctx, d.secondary, variant === 'image' ? 'inverse' : 'secondary')].filter((b) => b.html);
  const copy = html`<div class="hero-copy">${eyebrow ? html`<p class="eyebrow">${MARK}<span>${numText(eyebrow)}</span></p>` : ''}${heading}${
    subtitle ? html`<p class="hero-lead">${numText(subtitle)}</p>` : ''}${actions.length ? html`<div class="actions">${actions}</div>` : ''}${
    badges.length ? html`<ul class="hero-badges" role="list">${badges.map((b) => html`<li>${icon(b.icon)}<span>${numText(lt(ctx, b.text))}</span></li>`)}</ul>` : ''}</div>`;
  const media = image(ctx, d.media, {
    priority: first, cls: 'hero-img', alt: '',
    sizes: variant === 'split' ? '(max-width: 900px) 100vw, 600px' : '(max-width: 1440px) 100vw, 1440px',
  });
  const open = sectionOpen(s.id, s.anchor, { cls: `c-hero hero-${variant}${media.html ? ' has-media' : ''}`, band: variant === 'image' && media.html ? null : band, labelledBy: id, spacing: s.design?.spacing });
  if (variant === 'image' && media.html) return html`${open}<div class="hero-bg">${media}</div><div class="wrap">${copy}</div></section>`;
  if (variant === 'split') return html`${open}<div class="wrap hero-grid">${copy}${media.html ? html`<div class="hero-media">${media}</div>` : ''}</div></section>`;
  return html`${open}<div class="wrap hero-center">${copy}${media.html ? html`<div class="hero-media">${media}</div>` : ''}</div></section>`;
};
