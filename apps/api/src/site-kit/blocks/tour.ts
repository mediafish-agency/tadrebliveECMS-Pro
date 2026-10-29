/**
 * `product-tour` (docs/DESIGN.md §9.5): an ink band of up to 6 tabs. The tabs are a native radio group (`input` +
 * `label`, arrow keys, no JS); the panels share one grid cell, so switching never moves the page. Each panel: title, lead,
 * ≤ 3 checks and one link beside the screen in its device.
 *  - `steps` (`row` / `column`): «كيف تبدأ», a numbered sequence with an ink rule over each step and one small picture;
 *    with `when` labels it is the /pricing trial timeline (dots on a line; vertical on phones, or always in `column`).
 */
import { html } from '../html.js';
import { tHtml, tl } from '../i18n.js';
import { icon } from '../icons.js';
import { screenFigure, stepVisual } from '../mocks/index.js';
import { num, numText } from '../num.js';
import { badgePill, frameOf, inlineLink, itemHeading, sectionHead, sectionOpen, shotArt, titleId } from '../context.js';
import type { BlockRenderer } from './types.js';

export const renderProductTour: BlockRenderer<'product-tour'> = ({ s, ctx, band }) => {
  const d = s.data;
  const { lang } = ctx;
  const title = tl(d.title, lang);
  const tabs = d.tabs.filter((tab) => tl(tab.label, lang));
  const name = `tour-${s.id}`;
  const inputs = tabs.map((_, i) => html`<input type="radio" name="${name}" id="${name}-${i + 1}"${i === 0 ? html` checked` : ''}>`);
  const labels = tabs.map((tab, i) => html`<label for="${name}-${i + 1}">${tab.icon ? icon(tab.icon) : ''}${numText(tl(tab.label, lang))}${badgePill(tab.badge, lang)}</label>`);
  const panels = tabs.map((tab, i) => {
    const heading = tl(tab.title, lang);
    const text = tl(tab.text, lang);
    const bullets = tab.bullets.map((b) => tl(b, lang)).filter(Boolean);
    const link = inlineLink(ctx, tab.link);
    // Phase 7: a real screenshot in its frame, looping its clip; the mock screen, when chosen, still wins
    const frame = frameOf(tab);
    const art = !tab.mock && (tab.media || tab.clip) ? shotArt(ctx, tab, { sizes: frame === 'phone' ? '(max-width: 960px) 60vw, 360px' : '(max-width: 960px) 100vw, 840px' }) : null;
    const picture = tab.mock
      ? screenFigure(tab.mock, lang, { uid: `${s.id}-${i + 1}` })
      : art?.html ? html`<figure class="mock-fig${frame ? ` shot shot-${frame}` : ''} reveal">${art}</figure>` : '';
    const lead = html`<div>${heading ? itemHeading(!!title, numText(heading)) : ''}${text ? html`<p>${numText(text)}</p>` : ''}</div>`;
    const list = bullets.length ? html`<ul class="checks" role="list">${bullets.map((b) => html`<li>${numText(b)}</li>`)}</ul>` : '';
    return html`<div class="tour-panel"><div class="copy">${lead}${list}${link.html ? html`<p>${link}</p>` : ''}</div>${picture}</div>`;
  });
  return html`${sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, label: title ? null : ctx.product, spacing: s.design?.spacing })}<div class="wrap">${
    sectionHead(s.id, title, numText(tl(d.subtitle, lang)), { center: true })}<div class="tour">${inputs}<div class="tour-tabs">${labels}</div><div class="tour-panels">${panels}</div></div></div></section>`;
};

export const renderSteps: BlockRenderer<'steps'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const { lang } = ctx;
  const title = tl(d.title, lang);
  const items = d.items.filter((it) => tl(it.title, lang));
  const timeline = items.some((it) => tl(it.when, lang));
  const open = sectionOpen(s.id, s.anchor, { band, labelledBy: title ? titleId(s.id) : null, spacing: s.design?.spacing });
  const head = sectionHead(s.id, title, numText(tl(d.subtitle, lang)));
  const col = variant === 'column' ? ' is-column' : '';
  if (timeline) {
    const lis = items.map((it, i) => {
      const text = tl(it.text, lang);
      return html`<li${i === 0 ? html` class="ok"` : ''}><span class="when">${numText(tl(it.when, lang))}</span>${itemHeading(!!title, numText(tl(it.title, lang)))}${text ? html`<p>${numText(text)}</p>` : ''}</li>`;
    });
    return html`${open}<div class="wrap">${head}<ol class="timeline${col}" role="list" style="--n:${items.length}">${lis}</ol></div></section>`;
  }
  const lis = items.map((it, i) => {
    const text = tl(it.text, lang);
    return html`<li class="step"><span class="step-n">${tHtml('step', lang, { n: num(i + 1) })}</span>${itemHeading(!!title, numText(tl(it.title, lang)))}${text ? html`<p>${numText(text)}</p>` : ''}${
      it.visual ? stepVisual(it.visual, lang, ctx.settings.signupMode) : ''}</li>`;
  });
  return html`${open}<div class="wrap">${head}<ol class="steps${col}" role="list" style="--n:${items.length}">${lis}</ol></div></section>`;
};
