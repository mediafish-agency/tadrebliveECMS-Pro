/**
 * The data-bound blocks of the center sites (S2): courses «المجموعات الدراسية», teachers and the schedule. The section
 * holds only its layout and texts; the data is the snapshot's PUBLIC catalog (the whitelist of @ecms/shared
 * site/center-dto.ts): a course shows its subject, title, grade, audience, the teacher's display name, days and times,
 * start date, the fee only when it is shown and the seat bucket («متاح / أماكن محدودة / مكتمل») only when seats are
 * shown — never a room, a count, a phone. The cards and rows here are reused by the course / teacher pages (views.ts).
 */
import type { PublicCourse, PublicScheduleSlot, PublicTeacher } from '@ecms/shared';
import { attrs, html, type SafeHtml } from '../../html.js';
import { icon } from '../../icons.js';
import { numText } from '../../num.js';
import { AUDIENCE, CT, DAYS, WEEK_ORDER, ct, dateText, experienceText, feeText, seatLabel, timeRange } from './i18n.js';
import { courseOffered, teacherOffered } from './routes.js';
import type { CenterBlockRenderer, CenterCtx } from './types.js';
import { avatar, centerLangPath, image, inlineLink, itemHeading, keepDash, lt, sectionHead, sectionOpen, titleId } from './ui.js';

/* ------------------------------------------------------------------ shared pieces */

/**
 * The course / teacher page in the page's language — SEO-B: on the English site, the Arabic page of an item without
 * English text (its English page is the 404: courseOffered / teacherOffered), so a card never links to a 404.
 */
export function coursePath(ctx: CenterCtx, slug: string): string {
  const c = ctx.m.courses.find((x) => x.slug === slug);
  return centerLangPath(`/courses/${slug}`, c && !courseOffered(ctx.m, c, ctx.lang) ? 'ar' : ctx.lang);
}
export function teacherPath(ctx: CenterCtx, slug: string): string {
  const t = ctx.m.teachers.find((x) => x.slug === slug);
  return centerLangPath(`/teachers/${slug}`, t && !teacherOffered(ctx.m, t, ctx.lang) ? 'ar' : ctx.lang);
}

/** The course's title in this language (its subject + grade when the title is empty). */
export function courseTitle(ctx: CenterCtx, c: PublicCourse): string {
  return lt(ctx, c.title) || [lt(ctx, c.subject.name), lt(ctx, c.grade.name)].filter(Boolean).join(' – ');
}

/** The teacher's public name on a course («أ. أحمد علي»). */
export const courseTeacher = (ctx: CenterCtx, c: PublicCourse): string => lt(ctx, c.teacher.displayName);

/** Slots grouped by their time: [{days: [6, 2], start, end}], in the Egyptian week order. */
export function slotGroups(slots: readonly PublicScheduleSlot[]): { days: number[]; start: string; end: string }[] {
  const groups = new Map<string, { days: number[]; start: string; end: string }>();
  const order = (d: number) => WEEK_ORDER.indexOf(d);
  for (const s of [...slots].sort((a, b) => order(a.day) - order(b.day) || a.start.localeCompare(b.start))) {
    const key = `${s.start}-${s.end}`;
    const g = groups.get(key) ?? { days: [], start: s.start, end: s.end };
    if (!g.days.includes(s.day)) g.days.push(s.day);
    groups.set(key, g);
  }
  return [...groups.values()];
}

/** «السبت والثلاثاء: 4:00 م – 5:30 م» per time group. */
export function slotLines(ctx: CenterCtx, slots: readonly PublicScheduleSlot[]): SafeHtml[] {
  const and = ctx.lang === 'ar' ? ' و' : ' & ';
  return slotGroups(slots).map((g) => {
    const days = g.days.map((d) => DAYS[d]![ctx.lang]);
    const joined = days.length > 1 ? `${days.slice(0, -1).join('، ')}${and}${days[days.length - 1]}` : days[0] ?? '';
    return html`<span class="slot"><span class="slot-days">${joined}</span> ${timeRange(g.start, g.end, ctx.lang)}</span>`;
  });
}

export function seatBadge(ctx: CenterCtx, c: PublicCourse): SafeHtml {
  if (!c.seats || !ctx.m.settings.showSeats) return html``;
  return html`<span class="seat seat-${c.seats}"><span class="seat-dot" aria-hidden="true"></span>${seatLabel(c.seats, ctx.lang)}</span>`;
}

/** The facts of a course as a description list (the card's and the course page's). */
export function courseFacts(ctx: CenterCtx, c: PublicCourse, o: { full?: boolean } = {}): SafeHtml {
  const { lang } = ctx;
  const row = (label: string, value: SafeHtml | string, ico: string) => html`<div><dt>${icon(ico)}<span>${label}</span></dt><dd>${value}</dd></div>`;
  const teacher = courseTeacher(ctx, c);
  const teacherValue = o.full && c.teacher.slug && ctx.m.teachers.some((t) => t.slug === c.teacher.slug)
    ? html`<a class="link" href="${teacherPath(ctx, c.teacher.slug)}"><span>${numText(teacher)}</span></a>` : numText(teacher);
  const lines = slotLines(ctx, c.schedule);
  const audience = c.audience ? AUDIENCE[c.audience]?.[lang] : '';
  return html`<dl class="facts">${[
    o.full && lt(ctx, c.subject.name) ? row(CT.subject[lang], numText(lt(ctx, c.subject.name)), 'book-open') : '',
    o.full && lt(ctx, c.grade.name) ? row(CT.grade[lang], numText(lt(ctx, c.grade.name)), 'graduation-cap') : '',
    teacher ? row(CT.teacher[lang], teacherValue, 'user') : '',
    lines.length ? row(CT.schedule[lang], html`${lines}`, 'calendar-days') : '',
    c.startDate ? row(CT.startDate[lang], dateText(c.startDate, lang), 'calendar-check') : '',
    o.full && audience ? row(CT.audience[lang], audience, 'users') : '',
    c.fee ? row(CT.fee[lang], feeText(c.fee, lang), 'wallet') : '',
  ]}</dl>`;
}

/** A course card: the whole card is one link to the course page (its title's link stretches over it). */
export function courseCard(ctx: CenterCtx, c: PublicCourse, titled: boolean, o: { media?: boolean } = {}): SafeHtml {
  const title = courseTitle(ctx, c);
  const cover = o.media === false ? html`` : image(ctx, c.coverMediaId ? { mediaId: c.coverMediaId } : null, { sizes: '(max-width: 720px) 100vw, 380px', cls: 'card-img', alt: '' });
  const chips = [lt(ctx, c.subject.name), lt(ctx, c.grade.name)].filter(Boolean);
  return html`<li class="card course" data-grade="${c.grade.id}">${cover.html ? html`<div class="card-media">${cover}</div>` : ''}<div class="card-body"><div class="card-top"><p class="chips">${
    chips.map((x, i) => html`<span class="chip${i === 0 ? ' chip-accent' : ''}">${numText(x)}</span>`)}</p>${seatBadge(ctx, c)}</div>${
    itemHeading(titled, html`<a class="card-link-main" href="${coursePath(ctx, c.slug)}">${numText(keepDash(title))}</a>`, 'card-title')}${courseFacts(ctx, c)}<p class="card-more" aria-hidden="true"><span>${CT.details[ctx.lang]}</span>${icon('chevron-left')}</p></div></li>`;
}

/** A teacher card (photo only with the teacher's consent: the snapshot never holds it otherwise). */
export function teacherCard(ctx: CenterCtx, t: PublicTeacher, titled: boolean): SafeHtml {
  const name = lt(ctx, t.displayName);
  const photo = image(ctx, t.photoMediaId ? { mediaId: t.photoMediaId } : null, { sizes: '120px', cls: 'teacher-photo', alt: '' });
  const subjects = t.subjects.map((x) => lt(ctx, x)).filter(Boolean);
  const headline = lt(ctx, t.headline);
  return html`<li class="card teacher"><div class="teacher-face">${photo.html ? photo : avatar(name, 'avatar avatar-l')}</div><div class="card-body">${
    itemHeading(titled, html`<a class="card-link-main" href="${teacherPath(ctx, t.slug)}">${numText(name)}</a>`, 'card-title')}${
    headline ? html`<p class="card-text">${numText(headline)}</p>` : ''}${
    subjects.length ? html`<p class="chips">${subjects.map((x) => html`<span class="chip">${numText(x)}</span>`)}</p>` : ''}${
    t.yearsExperience ? html`<p class="meta">${experienceText(t.yearsExperience, ctx.lang)}</p>` : ''}</div></li>`;
}

const limited = <T>(xs: readonly T[], limit: number): T[] => (limit > 0 ? xs.slice(0, limit) : [...xs]);

/* ------------------------------------------------------------------ courses */

export const renderCourses: CenterBlockRenderer<'courses'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const title = lt(ctx, d.title);
  const subtitle = lt(ctx, d.subtitle);
  const titled = !!title || !ctx.h1;
  const head = sectionHead(ctx, s.id, title, subtitle ? numText(subtitle) : '', { canH1: true });
  const courses = limited(ctx.m.courses, d.limit);
  const open = sectionOpen(s.id, s.anchor, { cls: `c-courses courses-${variant}`, band, labelledBy: title ? titleId(s.id) : null, label: title ? null : ct('coursesTitle', ctx.lang), spacing: s.design?.spacing });
  const more = d.more && ctx.m.courses.length ? html`<p class="more">${inlineLink(ctx, d.more, 'btn btn-secondary')}</p>` : '';
  if (!courses.length) {
    const empty = lt(ctx, d.emptyText) || ct('noCourses', ctx.lang);
    return html`${open}<div class="wrap">${head}<p class="empty">${icon('calendar-days')}<span>${numText(empty)}</span></p></div></section>`;
  }
  let body: SafeHtml;
  if (variant === 'grade-tabs') body = gradeTabs(ctx, s.id, courses, titled);
  else if (variant === 'list') body = html`<ul class="rows course-rows" role="list">${courses.map((c) => courseCard(ctx, c, titled, { media: false }))}</ul>`;
  else body = html`<ul class="cards cards-3" role="list">${courses.map((c) => courseCard(ctx, c, titled))}</ul>`;
  return html`${open}<div class="wrap">${head}${body}${more}</div></section>`;
};

/**
 * Tabs by grade without script: a radio per grade (arrow keys move between them), every grade's cards in its own
 * panel; center.css shows only the checked grade's panel where `:has()` is supported and every panel (with its grade
 * heading) elsewhere.
 */
function gradeTabs(ctx: CenterCtx, sectionId: string, courses: readonly PublicCourse[], titled: boolean): SafeHtml {
  const order = new Map(ctx.m.grades.map((g, i) => [g.id, i]));
  const byGrade = new Map<number, PublicCourse[]>();
  for (const c of courses) byGrade.set(c.grade.id, [...(byGrade.get(c.grade.id) ?? []), c]);
  const grades = [...byGrade.keys()].sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999)).slice(0, 12);
  if (grades.length < 2) return html`<ul class="cards cards-3" role="list">${courses.map((c) => courseCard(ctx, c, titled))}</ul>`;
  const name = (id: number) => lt(ctx, byGrade.get(id)![0]!.grade.name) || `#${id}`;
  const group = `g-${sectionId}`;
  const bar = html`<fieldset class="gtab-bar"><legend class="sr-only">${CT.gradeTabs[ctx.lang]}</legend>${grades.map((g, i) => html`<label><input${attrs({ type: 'radio', name: group, value: String(g), checked: i === 0 })}><span>${numText(name(g))}</span></label>`)}</fieldset>`;
  const panels = grades.map((g) => html`<div class="gtab-panel"><p class="gtab-title">${numText(name(g))}</p><ul class="cards cards-3" role="list">${byGrade.get(g)!.map((c) => courseCard(ctx, c, titled))}</ul></div>`);
  return html`<div class="gtabs">${bar}<div class="gtab-panels">${panels}</div></div>`;
}

/* ------------------------------------------------------------------ teachers */

export const renderTeachers: CenterBlockRenderer<'teachers'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const teachers = limited(ctx.m.teachers, d.limit);
  if (!teachers.length) return html``;
  const title = lt(ctx, d.title);
  const subtitle = lt(ctx, d.subtitle);
  const titled = !!title || !ctx.h1;
  const head = sectionHead(ctx, s.id, title, subtitle ? numText(subtitle) : '', { canH1: true });
  const open = sectionOpen(s.id, s.anchor, { cls: `c-teachers teachers-${variant}`, band, labelledBy: title ? titleId(s.id) : null, label: title ? null : ct('teachersTitle', ctx.lang), spacing: s.design?.spacing });
  const more = d.more ? html`<p class="more">${inlineLink(ctx, d.more, 'btn btn-secondary')}</p>` : '';
  return html`${open}<div class="wrap">${head}<ul class="${variant === 'list' ? 'rows teacher-rows' : 'cards cards-4'}" role="list">${teachers.map((t) => teacherCard(ctx, t, titled))}</ul>${more}</div></section>`;
};

/* ------------------------------------------------------------------ schedule */

export const renderSchedule: CenterBlockRenderer<'schedule'> = ({ s, ctx, band, variant }) => {
  const d = s.data;
  const { lang } = ctx;
  const title = lt(ctx, d.title);
  const subtitle = lt(ctx, d.subtitle);
  const note = lt(ctx, d.note);
  const head = sectionHead(ctx, s.id, title, subtitle ? numText(subtitle) : '', { canH1: true });
  const open = sectionOpen(s.id, s.anchor, { cls: `c-schedule schedule-${variant}`, band, labelledBy: title ? titleId(s.id) : null, label: title ? null : ct('schedule', lang), spacing: s.design?.spacing });
  const courses = ctx.m.courses.filter((c) => c.schedule.length);
  const noteHtml = note ? html`<p class="note">${icon('info')}<span>${numText(note)}</span></p>` : '';
  if (!courses.length) return html`${open}<div class="wrap">${head}<p class="empty">${icon('calendar-days')}<span>${CT.noSchedule[lang]}</span></p>${noteHtml}</div></section>`;
  const courseLink = (c: PublicCourse) => html`<a class="link" href="${coursePath(ctx, c.slug)}"><span>${numText(courseTitle(ctx, c))}</span></a>`;

  if (variant === 'by-grade') {
    const order = new Map(ctx.m.grades.map((g, i) => [g.id, i]));
    const grades = [...new Set(courses.map((c) => c.grade.id))].sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999));
    const tables = grades.map((g) => {
      const list = courses.filter((c) => c.grade.id === g);
      const gname = lt(ctx, list[0]!.grade.name);
      return html`<div class="sched-grade"><h3>${numText(gname)}</h3><table class="sched-table"><thead><tr><th scope="col">${CT.group[lang]}</th><th scope="col">${CT.teacher[lang]}</th><th scope="col">${CT.schedule[lang]}</th></tr></thead><tbody>${
        list.map((c) => html`<tr><th scope="row">${courseLink(c)}</th><td>${numText(courseTeacher(ctx, c))}</td><td>${slotLines(ctx, c.schedule)}</td></tr>`)}</tbody></table></div>`;
    });
    return html`${open}<div class="wrap">${head}<div class="sched-grades">${tables}</div>${noteHtml}</div></section>`;
  }

  const days = WEEK_ORDER.map((day) => {
    const entries = courses.flatMap((c) => c.schedule.filter((sl) => sl.day === day).map((sl) => ({ c, sl })))
      .sort((a, b) => a.sl.start.localeCompare(b.sl.start));
    if (!entries.length) return html``;
    return html`<li class="sched-day"><h3>${DAYS[day]![lang]}</h3><ul role="list">${entries.map(({ c, sl }) => html`<li><p class="sched-time">${timeRange(sl.start, sl.end, lang)}</p><p class="sched-course">${courseLink(c)}</p><p class="meta">${
      [lt(ctx, c.grade.name), courseTeacher(ctx, c)].filter(Boolean).map((x, i) => html`${i ? ' · ' : ''}${numText(x)}`)}</p></li>`)}</ul></li>`;
  });
  return html`${open}<div class="wrap">${head}<ul class="sched-week" role="list">${days}</ul>${noteHtml}</div></section>`;
};

/** How many courses a teacher teaches (the teacher page's list). */
export const coursesOf = (ctx: CenterCtx, slug: string): PublicCourse[] => ctx.m.courses.filter((c) => c.teacher.slug === slug);

