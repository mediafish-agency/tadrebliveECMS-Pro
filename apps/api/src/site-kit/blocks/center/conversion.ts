/**
 * Conversion blocks of the center sites (S2): contact and map, the inquiry / registration form, the CTA band.
 *  - contact: the center's published address, phones (tel: links in E.164, shown as Egyptians write them — «010 1234
 *    5678» — left to right), e-mail, hours and WhatsApp
 *    click-to-chat (site_settings.contact); the map is a FACADE — a drawn placeholder and a link to Google Maps, the
 *    embed loads only after a click (site.js), and only this page's CSP allows the frame (`frame-src www.google.com`);
 *  - the inquiry form works WITHOUT script (a form post to API.publicSite.inquiriesForm → 303 back with `?sent=1` /
 *    `?error=`), with a honeypot and the consent box, and progressively with it (site.js: the time trap token, JSON
 *    post, inline errors, the success message in place).
 */
import { API, EG_LANDLINE_RE, EG_MOBILE_RE, SITE_INQUIRY_LIMITS, TRACKING_QUERY_KEYS, formatEgPhone, realCoords, toLocalEgPhone, type SiteLink } from '@ecms/shared';
import { attrs, html, type SafeHtml } from '../../html.js';
import { fill } from '../../i18n.js';
import { icon } from '../../icons.js';
import { num, numText } from '../../num.js';
import { CT, DAYS, WEEK_ORDER, ct, timeRange } from './i18n.js';
import type { CenterBlockRenderer, CenterCtx } from './types.js';
import { courseTitle } from './catalog.js';
import { button, inlineLink, lt, sectionHead, sectionOpen, titleId } from './ui.js';

/* ------------------------------------------------------------------ phones */

/** A phone as written → a `tel:` URI (Egyptian local numbers gain +20), or null. */
export function telHref(phone: string): string | null {
  const digits = phone.replace(/[\s-]/g, '');
  if (/^\+[1-9]\d{6,14}$/.test(digits)) return `tel:${digits}`;
  if (/^0\d{7,10}$/.test(digits)) return `tel:+20${digits.slice(1)}`;
  return null;
}

/**
 * A phone as an Egyptian visitor reads it: the staff app's display format (@ecms/shared formatEgPhone, the `phone`
 * pipe's) — «010 1234 5678», «02 2345 6789» — for an Egyptian mobile or landline, whether stored E.164 (+2010…) or
 * local; anything else (a foreign number) as written. The `tel:` link keeps E.164 (telHref).
 */
export function phoneText(phone: string): string {
  const local = toLocalEgPhone(phone);
  return local && (EG_MOBILE_RE.test(local) || EG_LANDLINE_RE.test(local)) ? formatEgPhone(local) : phone.trim();
}

/** A mobile → `https://wa.me/<international digits>` (Egyptian 01… → 201…), or null. */
export function waHref(phone: string | null, text?: string): string | null {
  if (!phone) return null;
  let digits = phone.replace(/[\s+-]/g, '');
  if (/^01[0125]\d{8}$/.test(digits)) digits = `2${digits}`;
  if (!/^[1-9]\d{9,14}$/.test(digits)) return null;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

/* ------------------------------------------------------------------ contact */

/**
 * SEO-B: the structured opening hours as lines («السبت – الخميس: 2:00 م – 10:00 م»; days not in a row listed), shown
 * when the free-text hours are empty — what visitors read and what the JSON-LD says stay the same.
 */
export function openingHoursLines(ctx: CenterCtx): SafeHtml[] {
  const { lang } = ctx;
  return (ctx.m.settings.contact.openingHours ?? []).map((r) => {
    const idx = r.days.map((d) => WEEK_ORDER.indexOf(d)).sort((a, b) => a - b);
    const run = idx.length > 2 && idx.every((v, i) => i === 0 || v === idx[i - 1]! + 1);
    const names = idx.map((i) => DAYS[WEEK_ORDER[i]!]![lang]);
    const days = run ? `${names[0]} – ${names[names.length - 1]}` : names.length > 1 ? `${names.slice(0, -1).join('، ')}${lang === 'ar' ? ' و' : ' & '}${names[names.length - 1]}` : names[0] ?? '';
    return html`<span class="hours-row">${days}: ${timeRange(r.opens, r.closes, lang)}</span>`;
  });
}

/** The contact details list (the contact block's and the footer's). */
export function contactList(ctx: CenterCtx, o: { hours: boolean }): SafeHtml {
  const c = ctx.m.settings.contact;
  const { lang } = ctx;
  const address = lt(ctx, c.address);
  const hours = o.hours ? lt(ctx, c.hours) : '';
  const hourRows = o.hours && !hours ? openingHoursLines(ctx) : [];
  const phones = c.phones.flatMap((p) => {
    const href = telHref(p);
    return href ? [html`<a class="phone" href="${href}" dir="ltr">${num(phoneText(p))}</a>`] : [num(phoneText(p))];
  });
  const item = (ico: string, label: string, value: SafeHtml) => html`<li>${icon(ico)}<div><p class="label">${label}</p><div class="value">${value}</div></div></li>`;
  const rows = [
    address ? item('map-pin', CT.address[lang], html`<p>${numText(address)}</p>`) : '',
    phones.length ? item('phone', CT.phones[lang], html`<p class="phones">${phones}</p>`) : '',
    c.email ? item('mail', CT.email[lang], html`<p><a class="link" href="mailto:${c.email}" dir="ltr">${c.email}</a></p>`) : '',
    hours ? item('clock', CT.hours[lang], html`<p class="pre">${numText(hours)}</p>`) : hourRows.length ? item('clock', CT.hours[lang], html`<p class="hours">${hourRows}</p>`) : '',
  ].filter((r) => r !== '');
  return rows.length ? html`<ul class="contact-list" role="list">${rows}</ul>` : html``;
}

/** The map facade: a drawn placeholder (no request), the link to Google Maps, the button site.js turns into the embed. */
function mapFacade(ctx: CenterCtx): SafeHtml {
  const map = ctx.m.settings.contact.map;
  if (!map) return html``;
  // SEO-B: the embed only with real coordinates (never 0,0: the ocean); a link without any → the facade links out only
  // (site.js shows the button for a `lat,lng` data-map alone)
  const point = realCoords(map.lat, map.lng) ? `${map.lat!.toFixed(6)},${map.lng!.toFixed(6)}` : '';
  if (point) ctx.needs.map = true;
  const open = map.url ?? `https://www.google.com/maps?q=${point}`;
  return html`<div class="map-facade" data-map="${point}" data-map-title="${ct('mapTitle', ctx.lang, { name: ctx.name })}"><div class="map-art" aria-hidden="true"><span class="map-pin">${icon('map-pin')}</span></div><div class="map-actions"><button type="button" class="btn btn-secondary btn-s" data-map-load hidden>${
    icon('map-pin')}<span>${CT.mapShow[ctx.lang]}</span></button><a class="link" href="${open}" rel="noopener" target="_blank">${CT.mapOpen[ctx.lang]}</a><p class="map-note">${CT.mapNote[ctx.lang]}</p></div></div>`;
}

export const renderContact: CenterBlockRenderer<'contact'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const title = lt(ctx, d.title);
  const text = lt(ctx, d.text);
  const list = contactList(ctx, { hours: d.showHours });
  const wa = d.showWhatsapp ? waHref(ctx.m.settings.contact.whatsapp) : null;
  const map = d.showMap ? mapFacade(ctx) : html``;
  if (!list.html && !wa && !map.html && !title && !text) return html``;
  const head = sectionHead(ctx, s.id, title, text ? numText(text) : '', { canH1: true });
  const waBtn = wa ? html`<p class="actions"><a class="btn btn-whatsapp" href="${wa}" rel="noopener" target="_blank">${icon('message-circle')}<span>${CT.whatsapp[ctx.lang]}</span></a></p>` : '';
  const open = sectionOpen(s.id, s.anchor, { cls: `c-contact contact-${variant}${map.html ? ' has-map' : ''}`, band, labelledBy: title ? titleId(s.id) : null, label: title ? null : ct('contactUs', ctx.lang), spacing: s.design?.spacing });
  return html`${open}<div class="wrap contact-grid"><div class="contact-info">${head}${list}${waBtn}</div>${map.html ? html`<div class="contact-map">${map}</div>` : ''}</div></section>`;
};

/* ------------------------------------------------------------------ the inquiry form */

interface FieldOpts { id: string; name: string; label: string; type?: string; required?: boolean; max?: number; min?: number; hint?: string; autocomplete?: string; ltr?: boolean; inputmode?: string; optional?: string }

function input(o: FieldOpts): SafeHtml {
  const err = `${o.id}-err`;
  return html`<div class="field"><label for="${o.id}">${o.label}${o.optional ? html` <span class="opt">${o.optional}</span>` : ''}</label><input${attrs({
    id: o.id, name: o.name, type: o.type ?? 'text', required: !!o.required, maxlength: o.max ?? null, minlength: o.min ?? null, placeholder: o.hint ?? null,
    autocomplete: o.autocomplete ?? null, dir: o.ltr ? 'ltr' : null, inputmode: o.inputmode ?? null, 'aria-describedby': err,
  })}><p class="field-error" id="${err}" hidden></p></div>`;
}

function select(id: string, name: string, label: string, options: readonly { value: string; label: string }[], placeholder: string, optional: string): SafeHtml {
  const err = `${id}-err`;
  return html`<div class="field"><label for="${id}">${label} <span class="opt">${optional}</span></label><select${attrs({ id, name, 'aria-describedby': err })}><option value="">${placeholder}</option>${
    options.map((o) => html`<option value="${o.value}">${o.label}</option>`)}</select><p class="field-error" id="${err}" hidden></p></div>`;
}

export const renderInquiryForm: CenterBlockRenderer<'inquiry-form'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const { lang } = ctx;
  const p = `f-${s.id}`;
  const title = lt(ctx, d.title);
  const text = lt(ctx, d.text);
  const optional = CT.optional[lang];
  ctx.forms = true;
  const sent = ctx.query['sent'] === '1';
  const error = ctx.query['error'];
  // the no-JS post's answer (A5: 303 back here with ?error=invalid | rate_limited | rejected)
  const errorText = error === 'rate_limited' ? CT.eRate[lang] : error === 'invalid' ? CT.eInvalid[lang] : error === 'rejected' ? CT.eRejected[lang] : error ? CT.eServer[lang] : '';

  const fields: SafeHtml[] = [
    input({ id: `${p}-name`, name: 'studentName', label: CT.studentName[lang], hint: CT.studentNameHint[lang], required: true, max: SITE_INQUIRY_LIMITS.nameMax, min: 2, autocomplete: 'name' }),
    input({ id: `${p}-phone`, name: 'phone', label: CT.phone[lang], hint: CT.phoneHint[lang], type: 'tel', required: true, max: 20, autocomplete: 'tel', ltr: true, inputmode: 'tel' }),
  ];
  if (d.askGuardian) {
    fields.push(
      input({ id: `${p}-gname`, name: 'guardianName', label: CT.guardianName[lang], max: SITE_INQUIRY_LIMITS.nameMax, optional }),
      input({ id: `${p}-gphone`, name: 'guardianPhone', label: CT.guardianPhone[lang], hint: CT.phoneHint[lang], type: 'tel', max: 20, ltr: true, inputmode: 'tel', optional }),
    );
  }
  if (d.askGrade && ctx.m.grades.length) {
    fields.push(select(`${p}-grade`, 'gradeId', CT.grade[lang], ctx.m.grades.map((g) => ({ value: String(g.id), label: lt(ctx, g.name) })).filter((o) => o.label), CT.choose[lang], optional));
  }
  if (d.askSubject && ctx.m.subjects.length) {
    fields.push(select(`${p}-subject`, 'subjectId', CT.subject[lang], ctx.m.subjects.map((x) => ({ value: String(x.id), label: lt(ctx, x.name) })).filter((o) => o.label), CT.choose[lang], optional));
  }
  if (d.askCourse && ctx.m.courses.length) {
    const label = (c: (typeof ctx.m.courses)[number]) => {
      const t = courseTitle(ctx, c);
      const g = lt(ctx, c.grade.name);
      return g && !t.includes(g) ? `${t} – ${g}` : t;
    };
    fields.push(select(`${p}-course`, 'courseSlug', CT.group[lang], ctx.m.courses.map((c) => ({ value: c.slug, label: label(c) })), CT.choose[lang], optional));
  }
  const msgErr = `${p}-msg-err`;
  // Phase 9 (p9-int): a course page's «استفسر عن الاشتراك» → `?learn=<slug>`: the message names that course — its title
  // from the snapshot's learn catalog (an unknown slug names nothing; the query's text is never echoed)
  const learnCourse = ctx.query['learn'] ? ctx.m.learnCourses.find((c) => c.slug === ctx.query['learn']) : undefined;
  const learnTitle = learnCourse ? lt(ctx, learnCourse.title) : '';
  const prefill = learnTitle ? fill(CT.learnInquiry[lang], { title: learnTitle }).slice(0, SITE_INQUIRY_LIMITS.messageMax) : '';
  fields.push(html`<div class="field field-wide"><label for="${p}-msg">${CT.message[lang]} <span class="opt">${optional}</span></label><textarea${attrs({
    id: `${p}-msg`, name: 'message', rows: 3, maxlength: SITE_INQUIRY_LIMITS.messageMax, placeholder: CT.messageHint[lang], 'aria-describedby': msgErr,
  })}>${prefill}</textarea><p class="field-error" id="${msgErr}" hidden></p></div>`);

  // the landing URL's campaign keys ride along with the no-JS post (site.js sends its own `utm` object instead)
  const tracking = TRACKING_QUERY_KEYS.filter((k) => ctx.tracking[k]).map((k) => html`<input type="hidden" name="${k}" value="${ctx.tracking[k]!}">`);
  const consentErr = `${p}-consent-err`;
  const success = html`<div class="form-success" data-form-success tabindex="-1"${sent ? '' : html` hidden`}><p class="form-success-title">${icon('circle-check')}<span>${CT.sentTitle[lang]}</span></p><p>${numText(lt(ctx, d.successText) || CT.sentNotice[lang])}</p></div>`;
  const form = html`<form class="inquiry-form" method="post" action="${API.publicSite.inquiriesForm}" data-inquiry-form="${d.form}" data-endpoint="${API.publicSite.inquiries}" novalidate${sent ? html` hidden` : ''}>
<input type="hidden" name="kind" value="${d.form}"><input type="hidden" name="lang" value="${lang}"><input type="hidden" name="sourcePath" value="${ctx.path}">${tracking}
<div class="hp" aria-hidden="true"><label>Website <input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
<div class="form-grid">${fields}</div>
<div class="field field-wide"><label class="check"><input${attrs({ type: 'checkbox', name: 'consent', value: '1', required: true, id: `${p}-consent`, 'aria-describedby': consentErr })}><span>${CT.consent[lang]}</span></label><p class="field-error" id="${consentErr}" hidden></p></div>
<p class="form-status" role="alert" data-form-status${errorText ? '' : html` hidden`}>${errorText}</p>
<button class="btn btn-primary btn-l" type="submit" data-sending="${CT.fSending[lang]}"><span>${numText(lt(ctx, d.submitLabel) || ct('register', lang))}</span></button>
</form>`;
  const head = sectionHead(ctx, s.id, title, text ? numText(text) : '', { canH1: true });
  const open = sectionOpen(s.id, s.anchor, { cls: `c-inquiry inquiry-${variant}`, band, labelledBy: title ? titleId(s.id) : null, label: title ? null : ct(d.form === 'registration' ? 'formRegistration' : 'formInquiry', lang), spacing: s.design?.spacing });
  const card = html`<div class="form-card">${form}${success}</div>`;
  return variant === 'split'
    ? html`${open}<div class="wrap form-split"><div class="form-intro">${head}${contactAside(ctx)}</div>${card}</div></section>`
    : html`${open}<div class="wrap form-single">${head}${card}</div></section>`;
};

/** Beside the split form: WhatsApp and the first phone, for visitors who prefer to call. */
function contactAside(ctx: CenterCtx): SafeHtml {
  const c = ctx.m.settings.contact;
  const wa = waHref(c.whatsapp);
  const tel = c.phones[0] ? telHref(c.phones[0]) : null;
  if (!wa && !tel) return html``;
  return html`<ul class="form-aside" role="list">${wa ? html`<li><a class="link" href="${wa}" rel="noopener" target="_blank">${icon('message-circle')}<span>${CT.whatsapp[ctx.lang]}</span></a></li>` : ''}${
    tel ? html`<li><a class="link" href="${tel}">${icon('phone')}${num(phoneText(c.phones[0]!))}</a></li>` : ''}</ul>`;
}

/* ------------------------------------------------------------------ the CTA band */

export const renderCtaBand: CenterBlockRenderer<'cta-band'> = ({ s, ctx, band }) => {
  const d = s.data;
  const title = lt(ctx, d.title);
  const text = lt(ctx, d.text);
  const strong = band === 'ink' || band === 'brand';
  const actions = [button(ctx, d.primary, strong ? 'inverse' : 'primary'), button(ctx, d.secondary, 'secondary')].filter((b) => b.html);
  if (!title && !actions.length) return html``;
  const wa = inlineLink(ctx, d.whatsappLink);
  const id = titleId(s.id);
  const open = sectionOpen(s.id, s.anchor, { cls: 'c-cta', band, labelledBy: title ? id : null, label: title ? null : ct('contactUs', ctx.lang), spacing: s.design?.spacing });
  return html`${open}<div class="wrap cta-inner"><div class="cta-copy">${title ? html`<h2 id="${id}" class="cta-title">${numText(title)}</h2>` : ''}${text ? html`<p>${numText(text)}</p>` : ''}</div><div class="cta-actions"><div class="actions">${actions}</div>${
    wa.html ? html`<p class="cta-wa">${icon('message-circle')}${wa}</p>` : ''}</div></div></section>`;
};
