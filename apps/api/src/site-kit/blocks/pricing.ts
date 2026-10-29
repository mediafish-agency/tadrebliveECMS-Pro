/**
 * `pricing` (docs/DESIGN.md §9.8, docs/design/copy/pricing.md), bound to the public plans and their active prices:
 *  - `cards` (/pricing): the monthly / yearly toggle as two radios placed before what they control (no JS; site.js only
 *    keeps the signup link's `period` in step), the plan card per plan: name, promise, the price as ONE isolate with its
 *    currency, or «تواصل معنا» until a price exists; VAT line, CTAs (signup with `?plan=&period=`, demo), trial line and
 *    what is included. «التوفير: {{n}}%» is computed from the two prices, never typed;
 *  - `teaser` (home): the copy and a checks list (the section's bullets, else the plan's features) beside one plan card;
 *  - `payments`: the «ادفع بالطريقة التي تناسبك» band — neutral chips (a Lucide icon + the method's name), or the
 *    method's self-hosted mark once uploaded.
 *
 * Phase 10 (docs/PHASE10-PLANS-PLAN.md §3.8): the cards show every public plan side by side («الباقة الأساسية»,
 * «باقة التعلّم» highlighted by its row), and under the prices of a plan that can take a public add-on — its `requires`
 * entitlement among the plan's `entitlements`, or none required — the add-on's line with ITS price per period
 * («مساحة تعلّم إضافية 5 جيجابايت: 150 ج.م شهريًا»), switched by the same toggle. A plan without `entitlements` on the
 * wire (an earlier API) takes no add-on that requires one: nothing is shown rather than a wrong line.
 */
import { SAAS_PERIODS, saasYearlySavingPct, type SaasPeriod, type SaasPublicAddon, type SaasPublicPlan } from '@ecms/shared';
import { attrs, html, type SafeHtml } from '../html.js';
import { countedHtml, t, tHtml, tl } from '../i18n.js';
import { ICONS, icon } from '../icons.js';
import { money, num, numText } from '../num.js';
import { button, hrefOf, image, sectionHead, sectionOpen, titleId, type RenderCtx } from '../context.js';
import type { BlockRenderer } from './types.js';

type Plan = SaasPublicPlan;

const priceOf = (plan: Plan, period: SaasPeriod): number | null => plan.prices.find((p) => p.period === period)?.amountGross ?? null;
const pct = (n: number) => num(`${n}%`);

/** The plans a section shows: `planCodes` in that order, or every public plan. */
export function sectionPlans(ctx: RenderCtx, codes: readonly string[]): Plan[] {
  const all = ctx.plans.plans;
  return codes.length ? codes.map((c) => all.find((p) => p.code === c)).filter((p): p is Plan => !!p) : [...all];
}

/** The signup URL of a plan / period (the wizard reads `?plan=&period=`); the demo page when signup is off. */
function signupLink(ctx: RenderCtx, plan: Plan, period: SaasPeriod): string {
  return hrefOf(ctx, `/signup?plan=${encodeURIComponent(plan.code)}&period=${period}`) ?? '/signup';
}

/** The VAT rate as «14%». */
const vatPct = (ctx: RenderCtx) => pct(Math.round(ctx.plans.vatRate * 100));

function trialLine(ctx: RenderCtx, plan: Plan): SafeHtml {
  if (!plan.trialDays) return html``;
  return html`<p class="trial-line">${icon('circle-check')}<span>${tHtml('trialLine', ctx.lang, { n: num(plan.trialDays), days: countedHtml('daysFor', plan.trialDays, ctx.lang, (n) => num(n)) })}</span></p>`;
}

function actions(ctx: RenderCtx, plan: Plan, period: SaasPeriod, secondary: 'demo' | 'pricing'): SafeHtml {
  const href = signupLink(ctx, plan, period);
  const off = ctx.settings.signupMode === 'off';
  const primary = html`<a${attrs({ class: 'btn btn-primary btn-l', href, 'data-period-link': off ? null : plan.code })}><span>${t('ctaTrial', ctx.lang)}</span></a>`;
  const sec = secondary === 'demo'
    ? (off ? html`` : button(ctx, { label: { ar: t('ctaDemo', 'ar'), en: t('ctaDemo', 'en') }, href: '/demo' }, 'secondary'))
    : button(ctx, { label: { ar: t('pricingDetails', 'ar'), en: t('pricingDetails', 'en') }, href: '/pricing' }, 'secondary');
  return html`<div class="actions">${primary}${sec}</div>`;
}

/** The price block of a card: both periods (the toggle hides one), or «تواصل معنا». */
function prices(ctx: RenderCtx, plan: Plan, periods: readonly SaasPeriod[], note: string): SafeHtml {
  const { lang } = ctx;
  const month = priceOf(plan, 'month');
  const year = priceOf(plan, 'year');
  if (month === null && year === null) {
    return html`<div><div class="price-contact">${t('contactPrice', lang)}</div><p class="price-note">${t('contactNote', lang)}</p></div>`;
  }
  const saving = saasYearlySavingPct(month, year);
  const toggled = periods.length > 1;
  const block = (period: SaasPeriod) => {
    const amount = period === 'month' ? month : year;
    if (amount === null) return html``;
    const cls = toggled ? ` is-${period}` : '';
    const note = period === 'month'
      ? (year !== null ? t('noteMonth', lang) : '')
      : month !== null && saving > 0 ? tHtml('noteYear', lang, { perMonth: money(Math.round((amount / 12) * 100) / 100, lang), n: pct(saving) }) : '';
    return html`<div class="price${cls}"><span class="amount">${money(amount, lang, { small: true })}</span><span class="per">${t(period === 'month' ? 'perMonth' : 'perYear', lang)}</span></div>${
      note ? html`<p class="price-note${cls}">${note}</p>` : ''}`;
  };
  // the section's note is the line under the prices (default: the VAT sentence)
  const vat = note ? numText(note) : tHtml('vat', lang, { n: vatPct(ctx) });
  return html`<div>${periods.map(block)}</div><p class="vat">${icon('receipt-text')}<span>${vat}</span></p>${addonLines(ctx, plan, periods)}`;
}

/** Phase 10: the public add-ons a plan can take (its entitlements hold the add-on's `requires`), each with a price. */
export function planAddons(ctx: RenderCtx, plan: Plan): SaasPublicAddon[] {
  return (ctx.plans.addons ?? []).filter((a) => a.prices.length > 0 && (a.requires === null || plan.entitlements?.[a.requires] === true));
}

/**
 * The add-on lines under a plan's prices: «{{name}}: {{price}} شهريًا / سنويًا» — the period the toggle shows (both
 * periods, one hidden by it), or the card's one period; an add-on without a price for a shown period is left out there.
 */
function addonLines(ctx: RenderCtx, plan: Plan, periods: readonly SaasPeriod[]): SafeHtml {
  const { lang } = ctx;
  const toggled = periods.length > 1;
  const lines = planAddons(ctx, plan).flatMap((a) => periods.flatMap((period) => {
    const amount = a.prices.find((p) => p.period === period)?.amountGross;
    if (amount === undefined) return [];
    const cls = toggled ? ` is-${period}` : '';
    return [html`<p class="vat addon-line${cls}">${icon('database')}<span>${numText(tl(a.name, lang))}: ${money(amount, lang)} ${t(period === 'month' ? 'perMonth' : 'perYear', lang)}</span></p>`];
  }));
  return lines.length ? html`<div class="plan-addons">${lines}</div>` : html``;
}

function planCard(ctx: RenderCtx, plan: Plan, o: { periods: readonly SaasPeriod[]; headingLevel: 'h2' | 'h3'; id: string; teaser: boolean; note?: string }): SafeHtml {
  const { lang } = ctx;
  const name = tl(plan.name, lang);
  const tagline = tl(plan.tagline, lang);
  const h = o.headingLevel === 'h2' ? html`<h2 id="${o.id}">${numText(name)}</h2>` : html`<h3 id="${o.id}">${numText(name)}</h3>`;
  const features = plan.features.map((f) => ({ text: tl(f.text, lang), icon: f.icon })).filter((f) => f.text);
  const defaultPeriod = o.periods[0] ?? 'month';

  if (o.teaser) {
    const month = priceOf(plan, 'month');
    const year = priceOf(plan, 'year');
    const price = month !== null
      ? html`<div class="price"><span class="amount">${money(month, lang, { small: true })}</span><span class="per">${t('perMonth', lang)}</span></div>`
      : year !== null
        ? html`<div class="price"><span class="amount">${money(year, lang, { small: true })}</span><span class="per">${t('perYear', lang)}</span></div>`
        : html`<div class="price-contact">${t('contactPrice', lang)}</div><p class="price-note">${t('contactNote', lang)}</p>`;
    const tag = plan.trialDays ? html`<span class="tag tag-ok">${tHtml('trialTag', lang, { n: num(plan.trialDays), days: countedHtml('days', plan.trialDays, lang, (n) => num(n)) })}</span>` : '';
    return html`<article class="plan reveal" aria-labelledby="${o.id}"><div class="plan-top">${h}${tag}</div><div>${price}</div>${actions(ctx, plan, month !== null ? 'month' : year !== null ? 'year' : 'month', 'pricing')}</article>`;
  }

  const includes = features.length
    // a feature's own icon (set in /admin/plans) when the sites have it; the check otherwise
    ? html`<div class="divider"></div><p class="includes-title">${t('includes', lang)}</p><ul class="checks" role="list">${features.map((f) => (Object.hasOwn(ICONS, f.icon)
      ? html`<li class="has-icon">${icon(f.icon)}<span>${numText(f.text)}</span></li>`
      : html`<li>${numText(f.text)}</li>`))}</ul>`
    : '';
  return html`<article class="plan${plan.highlight ? ' is-highlight' : ''}" aria-labelledby="${o.id}"><div><div class="plan-top">${h}</div>${tagline ? html`<p class="plan-sub">${numText(tagline)}</p>` : ''}</div>${
    prices(ctx, plan, o.periods, o.note ?? '')}${actions(ctx, plan, defaultPeriod, 'demo')}${trialLine(ctx, plan)}${includes}</article>`;
}

export const renderPricing: BlockRenderer<'pricing'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const { lang } = ctx;
  const title = tl(d.title, lang);
  const subtitle = tl(d.subtitle, lang);
  const note = tl(d.note, lang);
  const id = titleId(s.id);
  const open = (cls: string | null, label?: string) => sectionOpen(s.id, s.anchor, { band, cls, labelledBy: title ? id : null, label: title ? null : label ?? t('plansLabel', lang), spacing: s.design?.spacing });

  if (variant === 'payments') {
    const chips = d.paymentMethods.filter((m) => tl(m.label, lang)).map((m) => {
      const label = tl(m.label, lang);
      const mark = image(ctx, m.media ? { mediaId: m.media.mediaId, alt: { ar: '', en: '' } } : null, { sizes: '96px', cls: 'pay-mark' });
      return html`<li${mark.html ? html` class="has-mark"` : ''}>${mark.html ? mark : icon(m.icon)}<span>${label}</span></li>`;
    });
    return html`${open('pay-band', t('paymentMethods', lang))}<div class="wrap pay">${sectionHead(s.id, title, subtitle ? numText(subtitle) : '')}<div><ul class="paychips" role="list">${chips}</ul>${
      note ? html`<div class="notes"><p>${numText(note)}</p></div>` : ''}</div></div></section>`;
  }

  const plans = sectionPlans(ctx, d.planCodes);

  if (variant === 'teaser') {
    const plan = plans[0];
    const bullets = (d.bullets.length ? d.bullets.map((b) => tl(b, lang)) : (plan?.features ?? []).map((f) => tl(f.text, lang))).filter(Boolean);
    const card = plan ? planCard(ctx, plan, { periods: ['month'], headingLevel: title ? 'h3' : 'h2', id: `${s.id}-plan`, teaser: true }) : '';
    return html`${open(null)}<div class="wrap teaser"><div>${sectionHead(s.id, title, subtitle ? numText(subtitle) : '')}${
      bullets.length ? html`<ul class="checks" role="list">${bullets.map((b) => html`<li>${numText(b)}</li>`)}</ul>` : ''}</div>${card}</div></section>`;
  }

  // cards: the toggle appears only when the section asks for it AND some plan has both periods
  const both = plans.some((p) => priceOf(p, 'month') !== null && priceOf(p, 'year') !== null);
  const toggle = d.showToggle && both;
  const order: SaasPeriod[] = d.defaultPeriod === 'year' ? ['year', 'month'] : ['month', 'year'];
  const periods = toggle ? [...SAAS_PERIODS] : [order.find((p) => plans.some((pl) => priceOf(pl, p) !== null)) ?? 'month'];
  const savings = Math.max(0, ...plans.map((p) => saasYearlySavingPct(priceOf(p, 'month'), priceOf(p, 'year'))));
  const name = `period-${s.id}`;
  const radios = toggle
    ? html`<input type="radio" class="period-month" name="${name}" id="${name}-month"${d.defaultPeriod === 'month' ? html` checked` : ''}><input type="radio" class="period-year" name="${name}" id="${name}-year"${
      d.defaultPeriod === 'year' ? html` checked` : ''}><div class="period-row"><div class="period" role="group" aria-label="${t('periodGroup', lang)}"><label class="l-month" for="${name}-month">${t('month', lang)}</label><label class="l-year" for="${name}-year">${t('year', lang)}${
      savings > 0 ? html` <span class="save">${tHtml('saving', lang, { n: pct(savings) })}</span>` : ''}</label></div></div>`
    : '';
  const cards = plans.map((p, i) => planCard(ctx, p, { periods: toggle ? order : periods, headingLevel: title ? 'h3' : 'h2', id: `${s.id}-p${i}`, teaser: false, note }));
  return html`${open('pricing-band')}<div class="wrap pricing-root" data-pricing>${sectionHead(s.id, title, subtitle ? numText(subtitle) : '', { center: true })}${radios}<div class="plans plans-${Math.min(cards.length, 3)}">${cards}</div></div></section>`;
};
