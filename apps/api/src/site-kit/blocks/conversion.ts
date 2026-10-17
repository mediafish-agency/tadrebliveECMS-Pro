/**
 * Conversion blocks (docs/DESIGN.md §9.5, docs/design/copy/demo-contact.md):
 *  - `cta-band`: the ink band with the page-size headline, the red CTA + an outline secondary, an optional WhatsApp line
 *    and the giant tone-on-tone chevron (`light` = the same on paper);
 *  - `lead-form`: the /demo and /contact forms. Without JS the form posts to `API.publicSite.leadsForm` (the API answers
 *    303 back to the page with `?sent=1`, or `?error=<code>`); site.js posts the same fields as JSON to
 *    `API.publicSite.leads` and shows field errors in place. Field names are LeadRequest's; the two consents are the flat
 *    `privacy` (always 1: the form states the privacy use) and `marketing` the no-JS endpoint reads, and the landing
 *    URL's `utm_*` / `gclid` / `fbclid` ride along as hidden fields (docs/SITE.md). No `formToken` without JS: the API
 *    accepts a missing time-trap token (a cached page cannot carry one).
 */
import { API, GOVERNORATES, LEAD_LIMITS, STUDENTS_RANGE_OPTIONS, TRACKING_QUERY_KEYS, type Lang } from '@ecms/shared';
import { attrs, html, join, type SafeHtml } from '../html.js';
import { t, tl, type ChromeKey } from '../i18n.js';
import { icon } from '../icons.js';
import { numText } from '../num.js';
import { langPath, linkRel, phoneDigits, phoneDisplay, whatsAppUrl } from '../url.js';
import { button, buttonPair, hrefOf, sectionHead, sectionOpen, titleId, type RenderCtx } from '../context.js';
import type { BlockRenderer } from './types.js';

/** The WhatsApp line under the CTA buttons: only the word «واتساب» / “WhatsApp” is the link when the label ends with it. */
function waLine(ctx: RenderCtx, link: { label: { ar: string; en: string }; href: string } | null): SafeHtml {
  if (!link) return html``;
  const label = tl(link.label, ctx.lang);
  const href = hrefOf(ctx, link.href);
  if (!label || !href) return html``;
  const { rel, target } = linkRel(href);
  const m = /^(.*?)(واتساب|WhatsApp)([.!]?)$/u.exec(label);
  const a = (text: string) => html`<a${attrs({ class: 'link', href, rel, target })}>${text}</a>`;
  return html`<p class="wa-line">${m && m[1] ? html`${numText(m[1])}${a(m[2]!)}${m[3]}` : a(label)}</p>`;
}

export const renderCtaBand: BlockRenderer<'cta-band'> = ({ s, ctx, band }) => {
  const d = s.data;
  const title = tl(d.title, ctx.lang);
  const text = tl(d.text, ctx.lang);
  const id = titleId(s.id);
  const [primary, secondary] = buttonPair(ctx, d.primary, d.secondary);
  const light = band !== 'ink';
  const open = sectionOpen(s.id, s.anchor, { cls: light ? 'cta-band cta-light' : 'cta-band', labelledBy: title ? id : null, label: title ? null : ctx.product });
  return html`${open}<span class="giant" aria-hidden="true"></span><div class="wrap">${title ? html`<h2 id="${id}">${numText(title)}</h2>` : ''}${text ? html`<p>${numText(text)}</p>` : ''}<div class="actions">${primary}${secondary}</div>${waLine(ctx, d.whatsapp)}</div></section>`;
};

/* ------------------------------------------------------------------ lead form */

interface FieldOpts {
  id: string;
  name: string;
  label: string;
  type?: 'text' | 'tel' | 'email';
  required?: boolean;
  hint?: string;
  max?: number;
  min?: number;
  autocomplete?: string;
  ltr?: boolean;
  inputmode?: string;
}

function input(o: FieldOpts): SafeHtml {
  const err = `${o.id}-err`;
  return html`<div class="field"><label for="${o.id}">${o.label}</label><input${attrs({
    id: o.id, name: o.name, type: o.type ?? 'text', required: !!o.required, maxlength: o.max ?? null, minlength: o.min ?? null, placeholder: o.hint ?? null,
    autocomplete: o.autocomplete ?? null, dir: o.ltr ? 'ltr' : null, inputmode: o.inputmode ?? null, 'aria-describedby': err,
  })}><p class="field-error" id="${err}" hidden></p></div>`;
}

function select(id: string, name: string, label: string, options: readonly { value: string; label: string }[], required: boolean, placeholder: string): SafeHtml {
  const err = `${id}-err`;
  return html`<div class="field"><label for="${id}">${label}</label><select${attrs({ id, name, required, 'aria-describedby': err })}><option value="">${placeholder}</option>${
    options.map((o) => html`<option value="${o.value}">${o.label}</option>`)}</select><p class="field-error" id="${err}" hidden></p></div>`;
}

function textarea(id: string, name: string, label: string, o: { required?: boolean; hint?: string; max: number; min?: number }): SafeHtml {
  const err = `${id}-err`;
  return html`<div class="field field-wide"><label for="${id}">${label}</label><textarea${attrs({
    id, name, rows: 4, required: !!o.required, maxlength: o.max, minlength: o.min ?? null, placeholder: o.hint ?? null, 'aria-describedby': err,
  })}></textarea><p class="field-error" id="${err}" hidden></p></div>`;
}

const TIME_KEYS: [string, ChromeKey][] = [['any', 'timeAny'], ['morning', 'timeMorning'], ['evening', 'timeEvening']];
const TOPIC_KEYS: [string, ChromeKey][] = [['system', 'topicSystem'], ['pricing', 'topicPricing'], ['payments', 'topicPayments'], ['partnership', 'topicPartner'], ['other', 'topicOther']];

/**
 * A lead form's success text: its `{{phone}}` (the copy deck's «على رقم {{phone}}») becomes a slot that site.js fills
 * with the number just sent; without JS the 303 back to `?sent=1` never names the number, so the slot keeps a neutral
 * «المحمول الذي أدخلته». The template is never shown raw.
 */
export function leadSuccessText(text: string, lang: Lang): SafeHtml {
  const slot = html`<bdi data-lead-phone>${t('successPhone', lang)}</bdi>`;
  return join(text.split('{{phone}}').flatMap((part, i) => (i === 0 ? [numText(part)] : [slot, numText(part)])));
}

export const renderLeadForm: BlockRenderer<'lead-form'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const { lang } = ctx;
  const f = (k: ChromeKey) => t(k, lang);
  const p = `f-${s.id}`;
  const title = tl(d.title, lang);
  const text = tl(d.text, lang);
  const demo = d.form === 'demo';
  ctx.forms = true;

  const sent = ctx.query['sent'] === '1';
  const error = ctx.query['error'];
  const success = html`<div class="form-success" data-form-success tabindex="-1"${sent ? '' : html` hidden`}><p class="form-success-title">${icon('circle-check')}<span>${f(demo ? 'successDemo' : 'successContact')}</span></p><p>${leadSuccessText(tl(d.successText, lang), lang)}</p><p>${f('successNext')}</p><div class="actions">${
    button(ctx, { label: { ar: t('ctaTrial', 'ar'), en: t('ctaTrial', 'en') }, href: '/signup' }, 'primary', '')}${button(ctx, { label: { ar: t('successBack', 'ar'), en: t('successBack', 'en') }, href: '/' }, 'secondary', '')}</div></div>`;

  const governorates = GOVERNORATES.map((g) => ({ value: g.value, label: g.label[lang] }));
  const ranges = STUDENTS_RANGE_OPTIONS.map((o) => ({ value: o.value, label: o.label[lang] }));
  const fields = demo
    ? [
      input({ id: `${p}-name`, name: 'name', label: f('fName'), hint: f('fNameHint'), required: true, max: LEAD_LIMITS.nameMax, min: 2, autocomplete: 'name' }),
      input({ id: `${p}-phone`, name: 'phone', label: f('fPhone'), hint: f('fPhoneHint'), type: 'tel', required: true, max: 20, autocomplete: 'tel', ltr: true, inputmode: 'tel' }),
      input({ id: `${p}-email`, name: 'email', label: f('fEmail'), hint: 'name@example.com', type: 'email', max: 254, autocomplete: 'email', ltr: true }),
      input({ id: `${p}-center`, name: 'centerName', label: f('fCenter'), hint: f('fCenterHint'), required: true, max: 120, min: 2, autocomplete: 'organization' }),
      select(`${p}-gov`, 'governorate', f('fGovernorate'), governorates, true, f('fGovernorateHint')),
      select(`${p}-students`, 'studentsRange', f('fStudents'), ranges, true, f('fChoose')),
      select(`${p}-time`, 'preferredTime', f('fTime'), TIME_KEYS.map(([value, k]) => ({ value, label: f(k) })), false, f('fChoose')),
      textarea(`${p}-msg`, 'message', f('fMessageDemo'), { hint: f('fMessageDemoHint'), max: 1000 }),
    ]
    : [
      input({ id: `${p}-name`, name: 'name', label: f('fName'), hint: f('fNameHint'), required: true, max: LEAD_LIMITS.nameMax, min: 2, autocomplete: 'name' }),
      input({ id: `${p}-phone`, name: 'phone', label: f('fPhone'), hint: f('fPhoneHint'), type: 'tel', required: true, max: 20, autocomplete: 'tel', ltr: true, inputmode: 'tel' }),
      input({ id: `${p}-email`, name: 'email', label: f('fEmail'), hint: 'name@example.com', type: 'email', max: 254, autocomplete: 'email', ltr: true }),
      select(`${p}-topic`, 'topic', f('fTopic'), TOPIC_KEYS.map(([value, k]) => ({ value, label: f(k) })), true, f('fChoose')),
      input({ id: `${p}-center`, name: 'centerName', label: f('fCenterOptional'), max: 120, autocomplete: 'organization' }),
      textarea(`${p}-msg`, 'message', f('fMessage'), { required: true, min: 10, max: LEAD_LIMITS.messageMax }),
    ];

  // the landing URL's campaign keys ride along with the no-JS post (site.js sends its own `utm` object instead)
  const tracking = TRACKING_QUERY_KEYS.filter((k) => ctx.tracking[k]).map((k) => html`<input type="hidden" name="${k}" value="${ctx.tracking[k]!}">`);
  // the no-JS post answers 303 back here with ?sent=1 or ?error=invalid | rate_limited | rejected (A1's leads controller)
  const errorText = error === 'rate_limited' ? f('eRate') : error === 'invalid' ? f('eInvalid') : error ? f('eServer') : '';
  const privacy = langPath('/legal/privacy', lang);
  const formHtml = html`<form class="lead-form" method="post" action="${API.publicSite.leadsForm}" data-lead-form="${d.form}" data-endpoint="${API.publicSite.leads}" novalidate${sent ? html` hidden` : ''}>
<input type="hidden" name="kind" value="${d.form}"><input type="hidden" name="lang" value="${lang}"><input type="hidden" name="sourcePath" value="${ctx.path}"><input type="hidden" name="privacy" value="1">${tracking}
<div class="hp" aria-hidden="true"><label>Website <input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
<div class="form-grid">${fields}</div>
<label class="check"><input type="checkbox" name="marketing" value="1"><span>${f('fMarketing')}</span></label>
<p class="privacy">${f('fPrivacy')} <a class="link" href="${privacy}">${f('fPrivacyLink')}</a></p>
<p class="form-status" role="alert" data-form-status${errorText ? '' : html` hidden`}>${errorText}</p>
<button class="btn btn-primary btn-l" type="submit" data-sending="${f('fSending')}"><span>${numText(tl(d.submitLabel, lang))}</span></button>
</form>`;

  // the sales contact (Phase 6): cms_globals.contact's phone and WhatsApp, else the platform's sales WhatsApp
  const waDigits = phoneDigits(ctx.globals.contact?.whatsapp) ?? ctx.settings.brand.salesWhatsApp;
  const wa = whatsAppUrl(waDigits, t(demo ? 'waDemo' : 'waSales', lang));
  const phone = phoneDigits(ctx.globals.contact?.phones?.[0]);
  const way = (href: string, ico: string, label: string, value: string | null, external: boolean) => html`<li><a${attrs({
    class: 'contact-way', href, rel: external ? 'noopener' : null, target: external ? '_blank' : null,
  })}><span class="cw-ico">${icon(ico)}</span><span class="cw-text"><span class="cw-k">${label}</span>${value ? html`<bdi class="cw-v" dir="ltr">${value}</bdi>` : ''}</span></a></li>`;
  const ways = [
    wa ? way(wa, 'message-circle', f('waPrefer'), waDigits ? phoneDisplay(waDigits) : null, true) : '',
    phone ? way(`tel:+${phone}`, 'phone', f('callUs'), phoneDisplay(phone), false) : '',
  ];
  const aside = html`<div class="form-aside">${phone || wa ? html`<ul class="contact-ways" role="list" aria-label="${f('contactWays')}">${ways}</ul>` : ''}${
    demo && ctx.settings.signupMode !== 'off' ? html`<p><a class="link" href="${hrefOf(ctx, '/signup') ?? '/signup'}">${f('orTrial')}</a></p>` : ''}</div>`;
  const id = titleId(s.id);
  const head = sectionHead(s.id, title, text ? numText(text) : '', { level: ctx.h1 ? 'h2' : 'h1' });
  if (title) ctx.h1 = true;
  const open = sectionOpen(s.id, s.anchor, { band, labelledBy: title ? id : null, label: title ? null : f(demo ? 'formDemo' : 'formContact'), spacing: s.design?.spacing });
  const card = html`<div class="form-card">${formHtml}${success}</div>`;
  return variant === 'split'
    ? html`${open}<div class="wrap form-split"><div>${head}${aside}</div>${card}</div></section>`
    : html`${open}<div class="wrap form-single">${head}${card}${aside}</div></section>`;
};
