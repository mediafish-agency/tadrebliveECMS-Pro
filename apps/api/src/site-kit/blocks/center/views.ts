/**
 * The center site's own views (S2): a course page `/courses/<slug>` and a teacher page `/teachers/<slug>` (views of the
 * public catalog, not site_pages rows), the 404 page (site_settings.not_found_text, a real 404) and the neutral 503
 * page of a locked / suspended center (site_settings.unavailable_text: the logo and the name only, no menu).
 */
import { DEFAULT_CENTER_SITE_TEXTS, centerPagePath, clipDescription, type CenterItemSeo, type Lang, type PublicCourse, type PublicTeacher } from '@ecms/shared';
import { html, type SafeHtml } from '../../html.js';
import { icon } from '../../icons.js';
import { breadcrumbList } from '../../jsonld.js';
import { numText } from '../../num.js';
import { markdown } from '../../richtext.js';
import { courseCard, courseFacts, coursePath, courseTitle, coursesOf, seatBadge, slotGroups, teacherPath } from './catalog.js';
import { mediaSizeOf } from './content.js';
import { waHref } from './conversion.js';
import { CT, DAYS, ct, experienceText, timeRange } from './i18n.js';
import { pageHead } from './index.js';
import { courseOffered, pageOf, pageOffered, pageTitleOf, teacherOffered } from './routes.js';
import { courseJsonLd, personJsonLd } from './seo.js';
import type { CenterCtx } from './types.js';
import { avatar, centerLangPath, image, largestSrc, lt } from './ui.js';

export interface CenterViewResult {
  status: number;
  main: SafeHtml;
  title: string;
  /** SEO-B: the `<title>`'s own part when it differs from the page's h1 (the item's SEO title); absent = `title` */
  headTitle?: string;
  description: string;
  jsonLd: Record<string, unknown>[];
  /** the same view in the other language, when offered */
  otherLangPath: string | null;
  alternates: Partial<Record<Lang, string>>;
  noindex: boolean;
  ogType: 'website' | 'profile';
  ogImageMediaId: number | null;
}

/** The list page of a kind ('courses' / 'teachers') as a breadcrumb step, when published in this language. */
function listCrumb(ctx: CenterCtx, kind: 'courses' | 'teachers'): { label: string; href: string }[] {
  const page = pageOf(ctx.m, kind);
  if (!page || !pageOffered(ctx.m, page, ctx.lang)) return [];
  const href = centerPagePath(page, ctx.lang);
  return href ? [{ label: pageTitleOf(page, ctx.lang), href }] : [];
}

/** The detail views exist in both languages when the site offers English and the item has English text (SEO-B). */
function langPair(ctx: CenterCtx, arPath: string, english: boolean): { other: string | null; alternates: Partial<Record<Lang, string>> } {
  if (!english) return { other: null, alternates: {} };
  const en = `/en${arPath}`;
  return { other: ctx.lang === 'ar' ? en : arPath, alternates: { ar: arPath, en } };
}

/** SEO-B: an item's own SEO title / description in this language ('' = none). */
const seoText = (ctx: CenterCtx, seo: CenterItemSeo | undefined, k: 'title' | 'description'): string => (seo ? lt(ctx, seo[k]) : '');

/** Plain text in paragraphs (a course description is text, not Markdown). */
const paragraphs = (text: string): SafeHtml => html`${text.split(/\n{2,}|\r\n\r\n/).map((p) => p.trim()).filter(Boolean).map((p) => html`<p>${numText(p)}</p>`)}`;

/** Where «سجّل الآن» goes from a course: the registration page with the course chosen, else the contact page. */
function registerHref(ctx: CenterCtx, slug: string): string | null {
  for (const kind of ['register', 'contact'] as const) {
    const page = pageOf(ctx.m, kind);
    const path = page && pageOffered(ctx.m, page, ctx.lang) ? centerPagePath(page, ctx.lang) : null;
    if (path) return kind === 'register' ? `${path}?course=${encodeURIComponent(slug)}` : path;
  }
  return null;
}

export function courseView(ctx: CenterCtx, c: PublicCourse): CenterViewResult {
  const { lang } = ctx;
  const title = courseTitle(ctx, c);
  const path = coursePath(ctx, c.slug);
  const description = lt(ctx, c.description);
  const crumbs = listCrumb(ctx, 'courses');
  const cover = image(ctx, c.coverMediaId ? { mediaId: c.coverMediaId } : null, { sizes: '(max-width: 900px) 100vw, 720px', cls: 'detail-img', priority: true, alt: '' });
  const register = registerHref(ctx, c.slug);
  const wa = waHref(ctx.m.settings.contact.whatsapp, `${ct('askAbout', lang)}: ${title}`);
  const groups = slotGroups(c.schedule);
  const week = c.schedule.length
    ? html`<h2 class="s-title"><span class="mark" aria-hidden="true"></span><span>${CT.weekly[lang]}</span></h2><table class="sched-table"><thead><tr><th scope="col">${CT.day[lang]}</th><th scope="col">${CT.time[lang]}</th></tr></thead><tbody>${
      groups.flatMap((g) => g.days.map((d) => html`<tr><th scope="row">${DAYS[d]![lang]}</th><td>${timeRange(g.start, g.end, lang)}</td></tr>`))}</tbody></table>`
    : '';
  const aside = html`<aside class="detail-aside card" aria-label="${CT.details[lang]}">${seatBadge(ctx, c)}${courseFacts(ctx, c, { full: true })}<div class="actions">${
    register ? html`<a class="btn btn-primary btn-l" href="${register}"><span>${CT.register[lang]}</span></a>` : ''}${
    wa ? html`<a class="btn btn-secondary btn-l" href="${wa}" rel="noopener" target="_blank">${icon('message-circle')}<span>${CT.askAbout[lang]}</span></a>` : ''}</div></aside>`;
  const body = html`<div class="detail-main">${cover.html ? html`<div class="detail-media">${cover}</div>` : ''}${
    description ? html`<h2 class="s-title"><span class="mark" aria-hidden="true"></span><span>${CT.aboutCourse[lang]}</span></h2><div class="prose">${paragraphs(description)}</div>` : ''}${week}</div>`;
  const lead = [lt(ctx, c.subject.name), lt(ctx, c.grade.name)].filter(Boolean).join(' · ');
  const main = html`${pageHead(ctx, title, lead, crumbs)}<section class="band band-surface c-detail" aria-label="${ct('courseDetails', lang, { title })}"><div class="wrap detail-grid">${body}${aside}</div></section>`;
  const url = ctx.origin + path;
  const { other, alternates } = langPair(ctx, `/courses/${c.slug}`, courseOffered(ctx.m, c, 'en'));
  return {
    status: 200, main, title, headTitle: seoText(ctx, c.seo, 'title') || title, description: clipDescription(seoText(ctx, c.seo, 'description') || description || lead),
    otherLangPath: other, alternates, noindex: !!c.seo?.noindex, ogType: 'website', ogImageMediaId: c.coverMediaId,
    jsonLd: [courseJsonLd(ctx, c, title, url), breadcrumbList([{ name: CT.home[lang], url: `${ctx.origin}${centerLangPath('/', lang)}` }, ...crumbs.map((x) => ({ name: x.label, url: ctx.origin + x.href })), { name: title, url }])],
  };
}

export function teacherView(ctx: CenterCtx, t: PublicTeacher): CenterViewResult {
  const { lang } = ctx;
  const name = lt(ctx, t.displayName);
  const path = teacherPath(ctx, t.slug);
  const headline = lt(ctx, t.headline);
  const bio = lt(ctx, t.bio);
  const crumbs = listCrumb(ctx, 'teachers');
  const photo = image(ctx, t.photoMediaId ? { mediaId: t.photoMediaId } : null, { sizes: '240px', cls: 'teacher-photo', priority: true, alt: name });
  const subjects = t.subjects.map((x) => lt(ctx, x)).filter(Boolean);
  const quals = t.qualifications.map((x) => lt(ctx, x)).filter(Boolean);
  const courses = coursesOf(ctx, t.slug);
  const aside = html`<aside class="detail-aside card teacher-card-lg" aria-label="${ct('profileOf', lang, { name })}"><div class="teacher-face">${photo.html ? photo : avatar(name, 'avatar avatar-xl')}</div>${
    subjects.length ? html`<div><p class="label">${CT.subjects[lang]}</p><p class="chips">${subjects.map((x) => html`<span class="chip chip-accent">${numText(x)}</span>`)}</p></div>` : ''}${
    t.yearsExperience ? html`<p class="meta meta-i">${icon('award')}<span>${experienceText(t.yearsExperience, lang)}</span></p>` : ''}${
    quals.length ? html`<div><p class="label">${CT.qualifications[lang]}</p><ul class="checks" role="list">${quals.map((q) => html`<li>${numText(q)}</li>`)}</ul></div>` : ''}</aside>`;
  const body = html`<div class="detail-main">${bio ? html`<h2 class="s-title"><span class="mark" aria-hidden="true"></span><span>${CT.aboutTeacher[lang]}</span></h2><div class="prose">${
    markdown(bio, lang, { idPrefix: `bio-`, imageSize: mediaSizeOf(ctx), mediaBase: ctx.mediaBase })}</div>` : ''}${
    courses.length ? html`<h2 class="s-title"><span class="mark" aria-hidden="true"></span><span>${CT.teacherCourses[lang]}</span></h2><ul class="cards cards-2" role="list">${courses.map((c) => courseCard(ctx, c, true, { media: false }))}</ul>` : ''}</div>`;
  const main = html`${pageHead(ctx, name, headline, crumbs)}<section class="band band-surface c-detail" aria-label="${ct('profileOf', lang, { name })}"><div class="wrap detail-grid detail-grid-teacher">${aside}${body}</div></section>`;
  const url = ctx.origin + path;
  const { other, alternates } = langPair(ctx, `/teachers/${t.slug}`, teacherOffered(ctx.m, t, 'en'));
  const photoPath = t.photoMediaId ? largestSrc(ctx, t.photoMediaId) : null;
  return {
    status: 200, main, title: name, headTitle: seoText(ctx, t.seo, 'title') || name,
    description: clipDescription(seoText(ctx, t.seo, 'description') || headline || bio.replace(/[#*_>`[\]()]/g, ' ')), otherLangPath: other, alternates, noindex: !!t.seo?.noindex,
    ogType: 'profile', ogImageMediaId: t.photoMediaId,
    jsonLd: [personJsonLd(ctx, t, url, photoPath), breadcrumbList([{ name: CT.home[lang], url: `${ctx.origin}${centerLangPath('/', lang)}` }, ...crumbs.map((x) => ({ name: x.label, url: ctx.origin + x.href })), { name, url }])],
  };
}

export function notFoundView(ctx: CenterCtx): CenterViewResult {
  const { lang } = ctx;
  const title = CT.notFoundTitle[lang];
  const text = lt(ctx, ctx.m.settings.notFoundText) || DEFAULT_CENTER_SITE_TEXTS.notFoundText[lang];
  const main = html`${pageHead(ctx, title)}<section class="band band-surface c-system" aria-label="${title}"><div class="wrap system-box">${icon('circle-question-mark')}<p class="lead">${numText(text)}</p><p class="actions"><a class="btn btn-primary btn-l" href="${centerLangPath('/', lang)}"><span>${CT.backHome[lang]}</span></a></p></div></section>`;
  return { status: 404, main, title, description: '', jsonLd: [], otherLangPath: null, alternates: {}, noindex: true, ogType: 'website', ogImageMediaId: null };
}

export function unavailableView(ctx: CenterCtx): CenterViewResult {
  const { lang } = ctx;
  const title = CT.unavailableTitle[lang];
  const text = lt(ctx, ctx.m.settings.unavailableText) || DEFAULT_CENTER_SITE_TEXTS.unavailableText[lang];
  const main = html`<section class="band band-paper c-system c-unavailable" aria-labelledby="page-title"><div class="wrap system-box">${icon('clock')}<h1 id="page-title">${title}</h1><p class="lead">${numText(text)}</p></div></section>`;
  return { status: 503, main, title, description: '', jsonLd: [], otherLangPath: null, alternates: {}, noindex: true, ogType: 'website', ogImageMediaId: null };
}
