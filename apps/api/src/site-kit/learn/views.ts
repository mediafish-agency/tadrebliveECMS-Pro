/**
 * L-S1 — the public learning pages of a center site (docs/PHASE9-LMS-PLAN.md §9.3), from the snapshot's `learn` catalog
 * only (model.ts):
 *  - `/learn` «التعلّم الإلكتروني»: one card per public course — the cover, title, summary, subject and grade, the
 *    teacher, the lesson count and total duration, the «نص السعر» only when the center typed one;
 *  - `/learn/<slug>`: the description (learning-render.ts: math allowed), the outline (titles, kinds and durations only;
 *    «و{{n}} درسًا آخر» where the budget cut it), the free previews (a text lesson rendered; a YouTube lesson through the
 *    site's click-to-load facade; Phase 9b: a lesson from another platform through the same kind of facade — it names
 *    the platform and the host, nothing is asked of the platform before the click, and the page's CSP gets
 *    `frame-src https:` (needs.embed) — the frame's address built here by lrnEmbedFrameSrc, its sandbox by
 *    lrnEmbedSandbox; site.js only creates it), and two CTAs: «ابدأ التعلّم» → `/portal/login?next=/portal/learn`, «استفسر عن
 *    الاشتراك» → `/register?learn=<slug>` (the center's inquiry form; else its contact page, else WhatsApp).
 * Built from the center blocks' pieces (the page head, cards, facts, the detail grid), so the pages wear the center's
 * theme. A course's texts are often Arabic only: on the English site they fall back to the Arabic, marked `lang="ar"`.
 */
import {
  LRN_EMBED_AUDIO_HEIGHT, LRN_EMBED_PROVIDER_INFO, PORTAL_PATHS, LEARNING_WEB_PATHS, centerPagePath, checkLrnDoc, clipDescription, docPreview, isEnglishText,
  lrnEmbedFrameSrc, lrnEmbedHost, lrnEmbedSandbox, type L, type Lang, type LrnDoc, type LrnEmbed,
} from '@ecms/shared';
import { EMPTY, attrs, html, join, type SafeHtml } from '../html.js';
import { tl } from '../i18n.js';
import { icon } from '../icons.js';
import { breadcrumbList } from '../jsonld.js';
import { num, numText } from '../num.js';
import { mediaSrc } from '../context.js';
import { linkRel } from '../url.js';
import { waHref } from '../blocks/center/conversion.js';
import { CT } from '../blocks/center/i18n.js';
import { pageHead } from '../blocks/center/index.js';
import { pageOf, pageOffered } from '../blocks/center/routes.js';
import { CENTER_ORG_TYPES } from '../blocks/center/seo.js';
import type { CenterCtx } from '../blocks/center/types.js';
import { centerLangPath, keepDash } from '../blocks/center/ui.js';
import { LRN_SITE_DOC_NODES, renderLrnDoc } from '../learning-render.js';
import { KIND_ICONS, KIND_LABELS, LT, counted, lt2 } from './i18n.js';
import type { LearnCourseModel, LearnLessonModel, LearnModel, LearnPreviewModel } from './model.js';

type Json = Record<string, unknown>;

export interface LearnViewResult {
  main: SafeHtml;
  title: string;
  description: string;
  jsonLd: Json[];
  otherLangPath: string | null;
  alternates: Partial<Record<Lang, string>>;
  /** the page shows a formula: it links KaTeX's stylesheet */
  math: boolean;
  /** SEO-B: the course's cover as the page's share image (its widest variant up to 1280 px), else none */
  ogImage?: { path: string; width: number; height: null; mime: string } | null;
}

/**
 * SEO-B: a course's English page exists only when its title is written in English (the catalog's texts are often
 * Arabic only: an `/en` page would be Arabic in English chrome) — else `/en/learn/<slug>` is the 404, without hreflang
 * or a sitemap entry, and the English catalog's card links to the Arabic page.
 */
export const learnOffered = (m: Pick<CenterCtx['m'], 'langs'>, c: Pick<LearnCourseModel, 'title'>, lang: Lang): boolean =>
  lang === 'ar' || (m.langs.includes('en') && isEnglishText(c.title.en));

/** The page of a course in the page's language — the Arabic one when it has no English page. */
const courseHref = (ctx: CenterCtx, c: LearnCourseModel): string => learnPath(learnOffered(ctx.m, c, ctx.lang) ? ctx.lang : 'ar', c.slug);

/** `/learn` and `/learn/<slug>` in the page's language. */
export const learnPath = (lang: Lang, slug?: string): string => centerLangPath(slug ? `/learn/${slug}` : '/learn', lang);

/** «ابدأ التعلّم»: the portal's sign-in, then the learner's home (a full page load into the SPA on the same host). */
export const LEARN_START_HREF = `${PORTAL_PATHS.login}?next=${LEARNING_WEB_PATHS.learner}`;

/* ------------------------------------------------------------------ texts */

/** A course text in the page's language; else the Arabic one, marked as Arabic (course texts are often Arabic only). */
function txt(ctx: CenterCtx, v: L | null | undefined): SafeHtml {
  if (!v) return EMPTY;
  const own = tl(v, ctx.lang);
  if (own) return numText(own);
  const ar = tl(v, 'ar');
  return ar ? html`<span lang="ar" dir="rtl">${numText(ar)}</span>` : EMPTY;
}
/** The same as plain text (titles in attributes, SEO, JSON-LD). */
const plain = (ctx: CenterCtx, v: L | null | undefined): string => (v ? tl(v, ctx.lang) || tl(v, 'ar') : '');

/** A counted noun with its number as a left-to-right isolate. */
const countedHtml = (kind: Parameters<typeof counted>[0], n: number, lang: Lang): SafeHtml =>
  join(counted(kind, n, lang).split(/(\{\{n\}\})/).map((part) => (part === '{{n}}' ? num(n) : part)));

/** A duration in whole minutes (at least one): «45 دقيقة», «ساعتان و15 دقيقة» / «2 h 15 min». */
export function durationText(sec: number, lang: Lang): SafeHtml {
  const mins = Math.max(1, Math.round(sec / 60));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (!h) return countedHtml('minutes', m, lang);
  if (!m) return countedHtml('hours', h, lang);
  return lang === 'ar' ? html`${countedHtml('hours', h, lang)} و${countedHtml('minutes', m, lang)}` : html`${countedHtml('hours', h, lang)} ${countedHtml('minutes', m, lang)}`;
}

/* ------------------------------------------------------------------ pieces */

/** A course's cover from the catalog's docMedia (this center's live images only); nothing when it has none. */
function cover(ctx: CenterCtx, learn: LearnModel, c: LearnCourseModel, o: { cls: string; sizes: string; priority?: boolean }): SafeHtml {
  const variants = c.coverMediaId ? [...(learn.docMedia[c.coverMediaId] ?? [])].sort((a, b) => a.w - b.w) : [];
  if (!variants.length) return EMPTY;
  const src = mediaSrc(ctx, (variants.find((v) => v.w >= 1280) ?? variants[variants.length - 1]!).path);
  const srcset = variants.map((v) => `${mediaSrc(ctx, v.path)} ${v.w}w`).join(', ');
  // SEO-B: the page's LCP image is preloaded from the head (layout.ts)
  if (o.priority && !ctx.lcp) ctx.lcp = { src, srcset, sizes: o.sizes };
  return html`<img${attrs({ class: o.cls, src, srcset, sizes: o.sizes, alt: '', loading: o.priority ? null : 'lazy', fetchpriority: o.priority ? 'high' : null, decoding: 'async' })}>`;
}

const IMAGE_MIME: Readonly<Record<string, string>> = { webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };

/** SEO-B: the cover's widest variant up to 1280 px (else its narrowest) as an OG image. */
function coverShare(learn: LearnModel, c: LearnCourseModel): LearnViewResult['ogImage'] {
  const variants = c.coverMediaId ? [...(learn.docMedia[c.coverMediaId] ?? [])].sort((a, b) => a.w - b.w) : [];
  const v = [...variants].reverse().find((x) => x.w <= 1280) ?? variants[0];
  const mime = v ? IMAGE_MIME[v.path.split('.').pop()?.toLowerCase() ?? ''] : undefined;
  return v && mime ? { path: v.path, width: v.w, height: null, mime } : null;
}

/** The course's facts as a description list (the card's and the course page's aside). */
function facts(ctx: CenterCtx, c: LearnCourseModel, full: boolean): SafeHtml {
  const { lang } = ctx;
  const row = (label: string, value: SafeHtml, ico: string) => html`<div><dt>${icon(ico)}<span>${label}</span></dt><dd>${value}</dd></div>`;
  const teacher = c.teacher ? txt(ctx, c.teacher.displayName) : EMPTY;
  const teacherPage = full && c.teacher?.slug && ctx.m.teachers.some((t) => t.slug === c.teacher!.slug)
    ? html`<a class="link" href="${centerLangPath(`/teachers/${c.teacher.slug}`, lang)}"><span>${teacher}</span></a>` : teacher;
  return html`<dl class="facts">${[
    full && c.subject ? row(LT.subject[lang], txt(ctx, c.subject.name), 'book-open') : '',
    full && c.grade ? row(LT.grade[lang], txt(ctx, c.grade.name), 'graduation-cap') : '',
    teacher.html ? row(LT.teacher[lang], teacherPage, 'user') : '',
    c.lessonCount ? row(LT.lessons[lang], num(c.lessonCount), 'layers') : '',
    c.durationSec ? row(LT.duration[lang], durationText(c.durationSec, lang), 'clock') : '',
    c.priceText ? row(LT.price[lang], txt(ctx, c.priceText), 'wallet') : '',
  ]}</dl>`;
}

/** A course card: the whole card is one link to the course page (its title's link stretches over it). */
function card(ctx: CenterCtx, learn: LearnModel, c: LearnCourseModel): SafeHtml {
  const img = cover(ctx, learn, c, { cls: 'card-img', sizes: '(max-width: 720px) 100vw, 380px' });
  const chips = [c.subject?.name, c.grade?.name].filter((x): x is L => !!x && !!plain(ctx, x));
  return html`<li class="card course lrn-card">${img.html ? html`<div class="card-media">${img}</div>` : ''}<div class="card-body">${
    chips.length ? html`<div class="card-top"><p class="chips">${chips.map((x, i) => html`<span class="chip${i === 0 ? ' chip-accent' : ''}">${txt(ctx, x)}</span>`)}</p></div>` : ''}<h2 class="card-title"><a class="card-link-main" href="${courseHref(ctx, c)}">${
    numText(keepDash(plain(ctx, c.title)))}</a></h2>${plain(ctx, c.summary) ? html`<p class="card-text">${txt(ctx, c.summary)}</p>` : ''}${facts(ctx, c, false)}<p class="card-more" aria-hidden="true"><span>${
    LT.details[ctx.lang]}</span>${icon('chevron-left')}</p></div></li>`;
}

/** Where «استفسر عن الاشتراك» goes: the inquiry form with the course named, else the contact page, else WhatsApp. */
function askHref(ctx: CenterCtx, c: LearnCourseModel): string | null {
  for (const kind of ['register', 'contact'] as const) {
    const page = pageOf(ctx.m, kind);
    const path = page && pageOffered(ctx.m, page, ctx.lang) ? centerPagePath(page, ctx.lang) : null;
    if (path) return kind === 'register' ? `${path}?learn=${encodeURIComponent(c.slug)}` : path;
  }
  return waHref(ctx.m.settings.contact.whatsapp, `${LT.askAbout[ctx.lang]}: ${plain(ctx, c.title)}`);
}

const startButton = (lang: Lang): SafeHtml => html`<a class="btn btn-primary btn-l" href="${LEARN_START_HREF}" rel="nofollow"><span>${LT.start[lang]}</span></a>`;

/** «الرئيسية» › «التعلّم الإلكتروني» as the course page's breadcrumb step. */
const catalogCrumb = (lang: Lang) => ({ label: LT.catalogTitle[lang], href: learnPath(lang) });

/** The views exist in both languages when the site offers English (SEO-B: a course page, when it has English text). */
function langPair(ctx: CenterCtx, arPath: string, english = true): { other: string | null; alternates: Partial<Record<Lang, string>> } {
  if (!ctx.m.langs.includes('en') || !english) return { other: null, alternates: {} };
  const en = `/en${arPath}`;
  return { other: ctx.lang === 'ar' ? en : arPath, alternates: { ar: arPath, en } };
}

const orgRef = (ctx: CenterCtx): Json => ({ '@type': [...CENTER_ORG_TYPES], '@id': `${ctx.origin}/#org`, name: ctx.name, url: `${ctx.origin}/` });
const homeCrumb = (ctx: CenterCtx) => ({ name: CT.home[ctx.lang], url: `${ctx.origin}${centerLangPath('/', ctx.lang)}` });

/* ------------------------------------------------------------------ /learn */

export function catalogView(ctx: CenterCtx, learn: LearnModel): LearnViewResult {
  const { lang } = ctx;
  const title = LT.catalogTitle[lang];
  const shown = learn.courses.length;
  const more = learn.more > 0
    ? html`<p class="note">${icon('info')}<span>${numText(lt2('catalogMore', lang, { shown, total: shown + learn.more }))}</span></p>` : '';
  const main = html`${pageHead(ctx, title, LT.catalogLead[lang])}<section class="band band-surface c-learn" aria-label="${LT.catalogLabel[lang]}"><div class="wrap"><ul class="cards cards-3" role="list">${
    learn.courses.map((c) => card(ctx, learn, c))}</ul>${more}<div class="more lrn-start">${startButton(lang)}<p class="lrn-note">${LT.startNote[lang]}</p></div></div></section>`;
  const { other, alternates } = langPair(ctx, '/learn');
  const url = ctx.origin + learnPath(lang);
  return {
    main, title, description: LT.catalogLead[lang], otherLangPath: other, alternates, math: false,
    jsonLd: [
      { '@type': 'ItemList', name: title, url, itemListElement: learn.courses.map((c, i) => ({ '@type': 'ListItem', position: i + 1, url: ctx.origin + learnPath(lang, c.slug), name: plain(ctx, c.title) })) },
      breadcrumbList([homeCrumb(ctx), { name: title, url }]),
    ],
  };
}

/* ------------------------------------------------------------------ /learn/<slug> */

function lessonItem(ctx: CenterCtx, l: LearnLessonModel): SafeHtml {
  const { lang } = ctx;
  const meta = l.durationSec ? html`${KIND_LABELS[l.kind][lang]} · ${durationText(l.durationSec, lang)}` : html`${KIND_LABELS[l.kind][lang]}`;
  const free = l.preview !== null ? html`<a class="chip chip-accent lrn-free" href="#preview-${l.preview + 1}">${LT.freeBadge[lang]}</a>` : '';
  return html`<li class="lrn-lesson">${icon(KIND_ICONS[l.kind])}<span class="lrn-lesson-title">${txt(ctx, l.title)}</span><span class="lrn-lesson-meta">${meta}</span>${free}</li>`;
}

function outline(ctx: CenterCtx, c: LearnCourseModel): SafeHtml {
  const { lang } = ctx;
  if (!c.outline.length) return EMPTY;
  const units = c.outline.map((u, i) => html`<li class="lrn-unit"><h3>${plain(ctx, u.title) ? txt(ctx, u.title) : html`${LT.unit[lang]} ${num(i + 1)}`}</h3>${
    u.lessons.length ? html`<ol class="lrn-lessons" role="list">${u.lessons.map((l) => lessonItem(ctx, l))}</ol>` : ''}${
    u.more ? html`<p class="lrn-unit-more">${countedHtml('moreLessons', u.more, lang)}</p>` : ''}</li>`);
  return html`<h2 class="s-title"><span class="mark" aria-hidden="true"></span><span>${LT.outline[lang]}</span></h2><ol class="lrn-outline" role="list">${units}</ol>`;
}

/** The page's host (Twitch's `parent`): the origin's hostname, '' when it is not a URL. */
function hostOf(origin: string): string {
  try {
    return new URL(origin).hostname;
  } catch {
    return '';
  }
}

/** The frame's shape as classes (the facade's and, through site.js, the frame's): lrn-a-<aspect>, an audio strip's lrn-h-<px>. */
export function embedShapeClasses(e: Pick<LrnEmbed, 'provider' | 'aspect'>): string {
  if (e.aspect === 'audio') return `lrn-a-audio lrn-h-${LRN_EMBED_AUDIO_HEIGHT[e.provider] ?? 166}`;
  return `lrn-a-${e.aspect.replace(':', 'x')}`;
}

/**
 * Phase 9b: a free preview from another platform — the facade (a drawn placeholder naming the platform and the host,
 * a link to the player's page without JS); site.js frames `data-embed` on the click only. EMPTY when the frame's address
 * cannot be built (never a frame of anything else). Security review #12: the note UNDER the box names the host too
 * («يُعرض من: …»), so once the click replaced the facade by the frame the host stays visible outside it (a framed page
 * cannot draw over it); a page of any other website (`generic`) adds «موقع خارجي: …».
 */
function embedFacade(ctx: CenterCtx, e: LrnEmbed, label: string): SafeHtml {
  const { lang } = ctx;
  const frame = lrnEmbedFrameSrc(e, { host: hostOf(ctx.origin), autoplay: true });
  if (!frame) return EMPTY;
  ctx.needs.embed = true;
  const info = LRN_EMBED_PROVIDER_INFO[e.provider];
  const platform = info.label[lang];
  const play = lt2(info.kind === 'audio' ? 'playAudio' : info.kind === 'slides' ? 'openSlides' : 'playVideo', lang, { title: label });
  const note = lt2(info.kind === 'audio' ? 'embedNoteAudio' : info.kind === 'slides' ? 'embedNoteSlides' : 'embedNoteVideo', lang, { platform });
  const host = lrnEmbedHost(e);
  // «يُعرض من: vimeo.com»: the host as a left-to-right isolate inside the sentence
  const from = LT.embedFrom[lang].split('{{host}}');
  return html`<div class="video lrn-embed"><a${attrs({
    class: `video-facade no-poster lrn-embed-facade ${embedShapeClasses(e)}`, href: e.src, 'data-embed': frame, 'data-embed-sandbox': lrnEmbedSandbox(e.provider),
    rel: 'noopener noreferrer', target: '_blank',
  })}><span class="video-play" aria-hidden="true">${icon('play')}</span><span class="sr-only">${play}</span><span class="lrn-embed-from"><strong>${platform}</strong>${
    host ? html`<span>${from[0]}<bdi dir="ltr">${host}</bdi>${from[1] ?? ''}</span>` : ''}</span></a></div><p class="lrn-note">${
    host ? html`<span class="lrn-embed-source">${from[0]}<bdi dir="ltr">${host}</bdi>${from[1] ?? ''}</span> ` : ''}${
    e.provider === 'generic' ? html`<strong class="lrn-embed-external">${LT.embedExternal[lang]}</strong> ` : ''}${note}</p>`;
}

function preview(ctx: CenterCtx, learn: LearnModel, p: LearnPreviewModel, i: number): SafeHtml {
  const { lang } = ctx;
  const title = plain(ctx, p.title);
  const head = html`<h3 id="pv-${i + 1}">${title ? txt(ctx, p.title) : LT.previews[lang]}</h3>`;
  let body: SafeHtml;
  if (p.kind === 'youtube') {
    ctx.needs.youtube = true;
    // no third-party request before the click: a drawn placeholder, site.js loads youtube-nocookie.com on press
    // (Phase 9b: from the stored start when there is one — absent, the bytes of before)
    body = html`<div class="video"><a class="video-facade no-poster"${attrs({
      href: `https://www.youtube.com/watch?v=${p.youtubeId}${p.start ? `&t=${p.start}s` : ''}`, 'data-youtube': p.youtubeId, 'data-start': p.start ? String(p.start) : null,
      'aria-label': lt2('playVideo', lang, { title: title || LT.previews[lang] }), rel: 'noopener', target: '_blank',
    })}><span class="video-play" aria-hidden="true">${icon('play')}</span></a></div><p class="lrn-note">${LT.youtubeNote[lang]}</p>`;
  } else if (p.kind === 'embed') {
    body = embedFacade(ctx, p.embed, title || LT.previews[lang]);
    if (!body.html) return EMPTY;
  } else {
    body = renderLrnDoc(p.body, { lang, tenantId: ctx.m.tenantId, media: learn.docMedia, mediaBase: ctx.mediaBase, kind: 'preview', topHeading: 4 });
    if (!body.html) return EMPTY;
  }
  return html`<article class="lrn-preview" id="preview-${i + 1}" aria-labelledby="pv-${i + 1}">${head}${body}</article>`;
}

/** The SEO description: the summary, else the start of the description's text. */
function describe(ctx: CenterCtx, c: LearnCourseModel): string {
  const summary = plain(ctx, c.summary);
  if (summary) return summary.slice(0, 300);
  const r = c.description ? checkLrnDoc(c.description, 'description', { nodes: LRN_SITE_DOC_NODES }) : null;
  return r?.ok ? docPreview(r.doc as LrnDoc, 300) : '';
}

export function courseView(ctx: CenterCtx, learn: LearnModel, c: LearnCourseModel): LearnViewResult {
  const { lang } = ctx;
  const title = plain(ctx, c.title);
  const path = learnPath(lang, c.slug);
  const img = cover(ctx, learn, c, { cls: 'detail-img', sizes: '(max-width: 900px) 100vw, 720px', priority: true });
  const description = renderLrnDoc(c.description, { lang, tenantId: ctx.m.tenantId, media: learn.docMedia, mediaBase: ctx.mediaBase, kind: 'description' });
  const previews = c.previews.map((p, i) => preview(ctx, learn, p, i)).filter((x) => x.html);
  const ask = askHref(ctx, c);
  const askRel = ask ? linkRel(ask) : { rel: null, target: null };
  const aside = html`<aside class="detail-aside card" aria-label="${LT.details[lang]}">${facts(ctx, c, true)}<div class="actions">${startButton(lang)}${
    ask ? html`<a${attrs({ class: 'btn btn-secondary btn-l', href: ask, rel: askRel.rel, target: askRel.target })}><span>${LT.ask[lang]}</span></a>` : ''}</div><p class="lrn-note">${LT.startNote[lang]}</p></aside>`;
  const body = html`<div class="detail-main">${img.html ? html`<div class="detail-media">${img}</div>` : ''}${
    description.html ? html`<h2 class="s-title"><span class="mark" aria-hidden="true"></span><span>${LT.aboutCourse[lang]}</span></h2>${description}` : ''}${outline(ctx, c)}${
    previews.length ? html`<h2 class="s-title"><span class="mark" aria-hidden="true"></span><span>${LT.previews[lang]}</span></h2><div class="lrn-previews">${previews}</div>` : ''}</div>`;
  const lead = [plain(ctx, c.subject?.name), plain(ctx, c.grade?.name)].filter(Boolean).join(' · ');
  const main = html`${pageHead(ctx, title, plain(ctx, c.summary) || lead, [catalogCrumb(lang)])}<section class="band band-surface c-detail c-learn" aria-label="${
    lt2('courseDetails', lang, { title })}"><div class="wrap detail-grid">${body}${aside}</div></section>`;
  const url = ctx.origin + path;
  const { other, alternates } = langPair(ctx, `/learn/${c.slug}`, learnOffered(ctx.m, c, 'en'));
  const teacher = c.teacher ? plain(ctx, c.teacher.displayName) : '';
  const summary = clipDescription(describe(ctx, c));
  const course: Json = {
    '@type': 'Course', name: title, ...(summary ? { description: summary } : {}), url, inLanguage: lang === 'ar' ? 'ar' : 'en', provider: orgRef(ctx),
    ...(plain(ctx, c.subject?.name) ? { about: plain(ctx, c.subject?.name) } : {}),
    ...(plain(ctx, c.grade?.name) ? { educationalLevel: plain(ctx, c.grade?.name) } : {}),
    hasCourseInstance: { '@type': 'CourseInstance', courseMode: 'online', ...(teacher ? { instructor: { '@type': 'Person', name: teacher } } : {}) },
  };
  return {
    // KaTeX's markup is on the page (a text can never write `class="katex`: its quotes are escaped)
    main, title, description: summary, otherLangPath: other, alternates, math: main.html.includes('class="katex'), ogImage: coverShare(learn, c),
    jsonLd: [course, breadcrumbList([homeCrumb(ctx), { name: LT.catalogTitle[lang], url: ctx.origin + learnPath(lang) }, { name: title, url }])],
  };
}
