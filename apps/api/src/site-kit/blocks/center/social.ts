/**
 * Social proof on the center sites (S2): stats (numbers left to right), students' achievements and testimonials.
 * Guardian consent (docs/SAAS-DESIGN.md §6): an achievement that names a student or shows a photo, a testimonial by a
 * student or with a photo, needs the toggle AND the server's stamp; live, an item without both is left out (publish
 * refuses it already — the renderer never relies on that alone); in the builder's preview it shows, flagged.
 */
import { consentTargets, type CenterSection } from '@ecms/shared';
import { html } from '../../html.js';
import { icon } from '../../icons.js';
import { num, numText } from '../../num.js';
import { CT, ct } from './i18n.js';
import type { CenterBlockRenderer } from './types.js';
import { avatar, blockLabel, image, itemHeading, lt, sectionHead, sectionOpen, titleId } from './ui.js';

/** Item indexes of a consent block that may not be shown (consent needed and not stamped). */
function blockedItems(s: Pick<CenterSection, 'type' | 'data'>): Set<number> {
  return new Set(consentTargets(s).filter((t) => !t.given && t.path.startsWith('items.')).map((t) => Number(t.path.slice('items.'.length))));
}

export const renderStats: CenterBlockRenderer<'stats'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const items = d.items.filter((it) => it.value && lt(ctx, it.label));
  if (!items.length) return html``;
  const title = lt(ctx, d.title);
  // a sign or `%` stays inside the number's isolate («98%», «+1200»); a word is its own run («15 عامًا»)
  const symbol = (t: string) => /^[%+\-−]*$/.test(t);
  const cells = items.map((it) => {
    const pre = lt(ctx, it.prefix);
    const suf = lt(ctx, it.suffix);
    const value = html`${pre && !symbol(pre) ? html`<span class="stat-affix">${pre}</span> ` : ''}${num(`${symbol(pre) ? pre : ''}${it.value}${symbol(suf) ? suf : ''}`)}${
      suf && !symbol(suf) ? html` <span class="stat-affix">${suf}</span>` : ''}`;
    return html`<li><p class="stat-value">${value}</p><p class="stat-label">${numText(lt(ctx, it.label))}</p></li>`;
  });
  const open = sectionOpen(s.id, s.anchor, { cls: `c-stats stats-${variant}`, band, labelledBy: title ? titleId(s.id) : null, label: title ? null : blockLabel(s.type, ctx.lang), spacing: s.design?.spacing ?? 's' });
  return html`${open}<div class="wrap">${sectionHead(ctx, s.id, title, '', { center: true })}<ul class="stats" role="list" data-count="${items.length}">${cells}</ul></div></section>`;
};

export const renderAchievements: CenterBlockRenderer<'achievements'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const blocked = blockedItems(s);
  const items = d.items.map((it, i) => ({ it, i, blocked: blocked.has(i) })).filter(({ it, blocked: b }) => lt(ctx, it.title) && (ctx.preview || !b));
  if (!items.length) return html``;
  const title = lt(ctx, d.title);
  const subtitle = lt(ctx, d.subtitle);
  const titled = !!title;
  const cards = items.map(({ it, blocked: b }) => {
    const student = lt(ctx, it.studentName);
    const text = lt(ctx, it.text);
    const photo = image(ctx, it.photo, { sizes: '96px', cls: 'ach-photo', alt: student });
    return html`<li class="card ach${b ? ' flagged' : ''}">${b ? html`<p class="flag-note">${CT.flagConsent[ctx.lang]}</p>` : ''}<div class="ach-head">${
      photo.html ? html`<div class="ach-photo-wrap">${photo}</div>` : html`<span class="ach-icon" aria-hidden="true">${icon('trophy')}</span>`}<div>${
      itemHeading(titled, numText(lt(ctx, it.title)), 'card-title')}${student ? html`<p class="ach-student">${numText(student)}</p>` : ''}</div></div>${
      text ? html`<p class="card-text">${numText(text)}</p>` : ''}${it.year ? html`<p class="meta">${CT.year[ctx.lang]}: ${num(it.year)}</p>` : ''}</li>`;
  });
  const open = sectionOpen(s.id, s.anchor, { cls: `c-achievements ach-${variant}`, band, labelledBy: titled ? titleId(s.id) : null, label: titled ? null : blockLabel(s.type, ctx.lang), spacing: s.design?.spacing });
  return html`${open}<div class="wrap">${sectionHead(ctx, s.id, title, subtitle ? numText(subtitle) : '')}<ul class="${variant === 'list' ? 'rows' : 'cards cards-3'}" role="list">${cards}</ul></div></section>`;
};

export const renderTestimonials: CenterBlockRenderer<'testimonials'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const blocked = blockedItems(s);
  const items = d.items.map((it, i) => ({ it, i, blocked: blocked.has(i) })).filter(({ it, blocked: b }) => lt(ctx, it.quote) && lt(ctx, it.name) && (ctx.preview || !b));
  if (!items.length) return html``;
  const title = lt(ctx, d.title);
  const quotes = items.map(({ it, blocked: b }) => {
    const name = lt(ctx, it.name);
    const role = lt(ctx, it.role) || (it.who === 'guardian' ? CT.guardian[ctx.lang] : it.who === 'student' ? CT.student[ctx.lang] : '');
    const photo = image(ctx, it.photo, { sizes: '56px', cls: 'quote-photo', alt: '' });
    return html`<li class="card quote${b ? ' flagged' : ''}">${b ? html`<p class="flag-note">${CT.flagConsent[ctx.lang]}</p>` : ''}<figure><blockquote><p>${numText(lt(ctx, it.quote))}</p></blockquote><figcaption>${
      photo.html ? photo : avatar(name)}<span><span class="quote-name">${numText(name)}</span>${role ? html`<span class="quote-role">${numText(role)}</span>` : ''}</span></figcaption></figure></li>`;
  });
  const open = sectionOpen(s.id, s.anchor, { cls: `c-testimonials quotes-${variant}`, band, labelledBy: title ? titleId(s.id) : null, label: title ? null : ct('testimonialsNav', ctx.lang), spacing: s.design?.spacing });
  // the carousel is a scroll-snap row (no script): every quote is reachable with the keyboard and by swiping
  const list = variant === 'carousel'
    ? html`<ul class="quotes-track" role="list" tabindex="0" aria-label="${ct('testimonialsNav', ctx.lang)}">${quotes}</ul>`
    : html`<ul class="cards cards-3" role="list">${quotes}</ul>`;
  return html`${open}<div class="wrap">${sectionHead(ctx, s.id, title, '')}${list}</div></section>`;
};
