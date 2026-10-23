/**
 * L-S1 — the public learning catalog in the center's site snapshot (cms/center/public-learn.ts + snapshot.ts's `learn`
 * hunk; docs/PHASE9-LMS-PLAN.md §9.3), on throw-away `a5` databases (../center-site/fixtures.ts) with real `lrn_*`
 * rows:
 *  1. `learn` is there only while «التعلّم» is OPEN for the center (the platform lists it, its portal is listed and on,
 *     `lrn_settings.enabled`, not billing_only) AND a public course is published — otherwise the payload is the bytes
 *     it was (site-off.int.spec.ts pins the closed states);
 *  2. THE WHITELIST WALKER (learnWhitelistIssues) finds nothing in what the builder writes, and the forbidden-keys walker
 *     neither: only the published, PUBLIC courses (never a portal-only, hidden, draft or archived one), only published
 *     lessons, the previews' bodies and YouTube ids only for free previews, never a PDF's media, a teacher's phone or
 *     note, a draft lesson's title; docMedia only for live images of this center (a deleted cover is no cover);
 *  3. THE BUDGET, trimmed in the contract's order: 60 courses (newest first, the rest in `more`), 120 outline lessons
 *     a course (`more` per unit), 2 previews of ≤ 8 KB, then the oldest courses until `learn` fits its share — never
 *     more than the rest of the payload leaves under 512 KB (the site's pages always win);
 *  4. the teacher's public name follows public-catalog.ts's rule (the visible profile's, else «أ. <name>»);
 *  5. item 20 (p9-fix): every trim of (3) is REPORTED (`trims`: CenterLearnTrim, for the publish's `learn_trimmed`
 *     warnings) — the courses past the cap by name, each outline cut with its count, each preview past 2 or over 8 KB,
 *     each course the bytes dropped — and reporting changes no byte of the catalog;
 *  6. Phase 9b: a free preview from another platform is its canonical LrnEmbed (a stored embed that is not canonical
 *     is no preview), a non-preview embed lesson shows only its title and kind, a YouTube preview gains `start` only
 *     when its stored embed has one.
 */
import '../cms/cms-test-env.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import {
  CENTER_LEARN_TRIM_NAMED, CENTER_SITE_LIMITS, DEFAULT_PLATFORM_SETTINGS, LEARN_CATALOG_LIMITS, forbiddenPublicKeys, parseLrnEmbed, type CenterLearnTrim, type LrnDoc,
  type LrnEmbed, type PublicLearnCatalog, type PublicLearnCourse,
} from '@ecms/shared';
import { openSiteTestEnv, type Center } from '../center-site/fixtures.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { buildPublicLearn, fitLearn, learnBudget, learnTrimIssues, learnWhitelistIssues, siteLearnOpen } from '../../src/cms/center/public-learn.js';
import { buildSitePayload, rebuildSnapshotData, withLearn } from '../../src/cms/center/snapshot.js';
import { siteSettings } from '../../src/db/tenant.schema.js';
import { tenantDomains, tenants } from '../../src/db/platform.schema.js';

const env = await openSiteTestEnv(1);
const c = env.centers[0] as Center;
const NOW = new Date('2026-10-21T10:00:00Z');

afterAll(async () => {
  await env.end();
});

const q = (s: ReturnType<typeof sql>) => c.db.execute(s);
const id = async (s: ReturnType<typeof sql>): Promise<number> => Number(((await q(s)).rows[0] as { id: number }).id);
const json = (v: unknown) => sql`${JSON.stringify(v)}::jsonb`;
const L = (ar: string, en = '') => ({ ar, en });
const doc = (...content: unknown[]): LrnDoc => ({ type: 'doc', schemaVersion: 1, content } as LrnDoc);
const para = (s: string) => ({ type: 'paragraph', content: [{ type: 'text', text: s }] });
/** a free text preview with a formula */
const PREVIEW = doc({ type: 'paragraph', content: [{ type: 'text', text: 'نص المعاينة ' }, { type: 'inlineMath', attrs: { latex: 'x^2' } }] });
const sha = (n: number) => n.toString(16).padStart(2, '0').repeat(32);
const variants = (n: number) => [640, 1280].map((w) => ({ w, path: `/files/t${c.tenant.id}/lrn/${sha(n).slice(0, 2)}/${sha(n)}-${w}.webp`, bytes: 100, h: Math.round(w / 2), sha256: sha(n) }));

const payload = async () => {
  const [settings] = await c.db.select().from(siteSettings).where(eq(siteSettings.id, 1)).limit(1);
  return buildSitePayload(c.db, env.platform, c.tenant, settings!, NOW);
};

/** «التعلّم» open for the center (or one of its conditions off). */
async function open(o: { platform?: boolean; portalListed?: boolean; portalOn?: boolean; learning?: boolean; access?: 'full' | 'billing_only' } = {}) {
  await putSetting('learning', { ...DEFAULT_PLATFORM_SETTINGS.learning, tenantIds: o.platform === false ? [] : [c.tenant.id] }, env.platform);
  await putSetting('portal', { allCenters: false, tenantIds: o.portalListed === false ? [] : [c.tenant.id] }, env.platform);
  await q(o.portalOn === false ? sql`update portal_settings set enabled = false` : sql`update portal_settings set processor_notice_version = 1, enabled = true`);
  await q(o.learning === false
    ? sql`update lrn_settings set enabled = false where id = 1`
    : sql`update lrn_settings set processor_notice_version = 1, processor_notice_accepted_at = now(), enabled = true where id = 1`);
  await env.platform.update(tenants).set({ access: o.access ?? 'full' }).where(eq(tenants.id, c.tenant.id));
}

let img = { cover: 0, inDoc: 0, deleted: 0, pdf: 0 };
let courses = { math: 0, chem: 0, portal: 0, hidden: 0, draft: 0, archived: 0 };

async function course(slug: string, o: { status?: string; visibility?: string; publishedAt?: string; cover?: number | null; description?: unknown; teacher?: number | null; priceText?: unknown; summary?: unknown } = {}): Promise<number> {
  return id(sql`
    insert into lrn_courses (slug, title, summary, description, cover_media_id, teacher_id, subject_id, grade_id, status, visibility, settings, published_at)
    values (${slug}, ${json(L(`مقرر ${slug}`, `Course ${slug}`))}, ${json(o.summary ?? L('ملخص المقرر', 'The summary'))}, ${o.description === undefined ? null : json(o.description)},
      ${o.cover ?? null}, ${o.teacher === undefined ? c.teacherId : o.teacher}, ${c.subjectIds[0]}, ${c.gradeIds[1]}, ${o.status ?? 'published'}, ${o.visibility ?? 'public'},
      ${json({ sequential: false, completionPct: null, priceText: o.priceText ?? null })}, ${o.publishedAt ?? '2026-10-01T10:00:00Z'})
    returning id`);
}
const unit = (courseId: number, title: string, sort = 0) => id(sql`insert into lrn_units (course_id, title, sort) values (${courseId}, ${json(L(title))}, ${sort}) returning id`);
async function lesson(courseId: number, unitId: number, o: { kind?: string; title?: string; status?: string; free?: boolean; youtube?: string | null; body?: unknown; media?: number | null; duration?: number | null; sort?: number }) {
  return id(sql`
    insert into lrn_lessons (course_id, unit_id, kind, title, body, media_id, youtube_id, duration_sec, free_preview, status, sort)
    values (${courseId}, ${unitId}, ${o.kind ?? 'text'}, ${json(L(o.title ?? 'درس'))}, ${o.body === undefined ? null : json(o.body)}, ${o.media ?? null}, ${o.youtube ?? null},
      ${o.duration ?? null}, ${o.free ?? false}, ${o.status ?? 'published'}, ${o.sort ?? 0})
    returning id`);
}

beforeAll(async () => {
  if (!env.up) return;
  const media = (kind: string, n: number, deleted = false) => id(sql`
    insert into lrn_media (kind, status, mime, variants, ready_at, deleted_at, sha256, src_key)
    values (${kind}, ${deleted ? 'deleted' : 'ready'}, ${kind === 'pdf' ? 'application/pdf' : 'image/webp'}, ${kind === 'image' ? json(variants(n)) : null}, now(), ${deleted ? sql`now()` : null}, ${sha(n)},
      ${kind === 'pdf' ? `t${c.tenant.id}/lrn-src/secret-handout.pdf` : null})
    returning id`);
  img = { cover: await media('image', 1), inDoc: await media('image', 2), deleted: await media('image', 3, true), pdf: await media('pdf', 4) };
  await q(sql`insert into teacher_profiles (teacher_id, visible, slug, display_name) values (${c.teacherId}, true, 'ahmed-samir', ${json(L('أ. أحمد سمير', 'Mr Ahmed Samir'))})`);

  courses.math = await course('math-online', {
    publishedAt: '2026-10-10T10:00:00Z', cover: img.cover, priceText: L('300 ج.م شهريًا', 'EGP 300 a month'),
    description: doc(para('وصف المقرر'), { type: 'blockMath', attrs: { latex: '\\frac{a}{b}' } }, { type: 'image', attrs: { mediaId: img.inDoc, alt: 'رسم', width: 50 } }, { type: 'image', attrs: { mediaId: img.deleted, alt: 'صورة محذوفة', width: 50 } }),
  });
  const u1 = await unit(courses.math, 'الوحدة الأولى', 1);
  const u2 = await unit(courses.math, 'الوحدة الثانية', 2);
  await lesson(courses.math, u1, { title: 'معاينة نصية', free: true, body: PREVIEW, duration: 600, sort: 1 });
  await lesson(courses.math, u1, { kind: 'youtube', title: 'معاينة يوتيوب', free: true, youtube: 'AAAAAAAAAAA', duration: 900, sort: 2 });
  await lesson(courses.math, u1, { kind: 'youtube', title: 'يوتيوب للطلاب فقط', youtube: 'SECRETVIDEO', duration: 300, sort: 3 });
  await lesson(courses.math, u2, { kind: 'pdf', title: 'ملزمة', media: img.pdf, sort: 1 });
  await lesson(courses.math, u2, { title: 'درس مسودة سري', status: 'draft', sort: 2, body: doc(para('نص مسودة سري')) });
  await lesson(courses.math, u2, { title: 'درس نصي للطلاب', body: doc(para('نص الدرس الكامل السري')), sort: 3 });

  courses.chem = await course('chem-online', { publishedAt: '2026-10-12T10:00:00Z', cover: img.deleted, teacher: null, summary: L('', '') });
  await lesson(courses.chem, await unit(courses.chem, 'وحدة'), { title: 'الدرس الأول' });
  courses.portal = await course('portal-only', { visibility: 'portal' });
  courses.hidden = await course('hidden-course', { visibility: 'hidden' });
  courses.draft = await course('draft-course', { status: 'draft' });
  courses.archived = await course('archived-course', { status: 'archived' });
  for (const cid of [courses.portal, courses.hidden, courses.draft, courses.archived]) await lesson(cid, await unit(cid, 'وحدة'), { title: 'درس' });
});

beforeEach(async () => {
  if (env.up) await open();
});

describe.skipIf(!env.up)('when `learn` is in the payload', () => {
  it('only while «التعلّم» is open for the center: each condition closes it', async () => {
    expect(await siteLearnOpen(c.db, c.tenant.id, env.platform)).toBe(true);
    expect((await payload()).learn).toBeDefined();
    for (const off of [{ platform: false }, { portalListed: false }, { portalOn: false }, { learning: false }, { access: 'billing_only' as const }]) {
      await open(off);
      expect(await siteLearnOpen(c.db, c.tenant.id, env.platform), JSON.stringify(off)).toBe(false);
      const p = await payload();
      expect('learn' in p, JSON.stringify(off)).toBe(false);
    }
  });

  it('open, but no PUBLIC published course: no `learn` (the payload of a closed center)', async () => {
    await q(sql`update lrn_courses set visibility = 'portal' where id in (${courses.math}, ${courses.chem})`);
    try {
      const p = await payload();
      expect('learn' in p).toBe(false);
      await open({ platform: false });
      expect(JSON.stringify(await payload())).toBe(JSON.stringify(p));
    } finally {
      await q(sql`update lrn_courses set visibility = 'public' where id in (${courses.math}, ${courses.chem})`);
    }
  });
});

describe.skipIf(!env.up)('the data refresher', () => {
  it('rebuilds `learn` with the catalog (a course published since appears; closed → gone)', async () => {
    const [settings] = await c.db.select().from(siteSettings).where(eq(siteSettings.id, 1)).limit(1);
    const published = withLearn(await payload(), null);
    const data = await rebuildSnapshotData(c.db, published, settings!, env.platform);
    expect(data.learn?.courses.map((x) => x.slug)).toEqual(['chem-online', 'math-online']);
    expect(learnWhitelistIssues(data.learn)).toEqual([]);
    await open({ learning: false });
    expect('learn' in (await rebuildSnapshotData(c.db, published, settings!, env.platform))).toBe(false);
  });
});

describe.skipIf(!env.up)('what the catalog holds (the whitelist)', () => {
  it('the walkers find nothing; only the public published courses, newest first', async () => {
    const p = await payload();
    const learn = p.learn!;
    expect(learnWhitelistIssues(learn)).toEqual([]);
    expect(forbiddenPublicKeys(p)).toEqual([]);
    expect(learn.courses.map((x) => x.slug)).toEqual(['chem-online', 'math-online']);
    expect(learn.more).toBe(0);
    expect(learn.math).toBe(true);
    // the walker does catch a stray key, a bad document, a bad path
    const bad = structuredClone(learn) as unknown as { courses: Record<string, unknown>[]; docMedia: Record<string, { path: string }[]> };
    bad.courses[0]!['learners'] = 3;
    bad.courses[1]!['description'] = { type: 'doc', schemaVersion: 1, content: [{ type: 'iframe' }] };
    bad.docMedia[String(img.cover)]![0]!.path = '/files/t1/site/x.webp';
    expect(learnWhitelistIssues(bad)).toEqual(['learn.courses.0.learners', 'learn.courses.1.description: not a strict LrnDoc', `learn.docMedia.${img.cover}.0.path`]);
  });

  it('a course: published lessons only, the outline, the previews; never a non-preview lesson\'s content, a PDF, a draft, a teacher\'s private data', async () => {
    const learn = (await payload()).learn!;
    const math = learn.courses.find((x) => x.slug === 'math-online')!;
    expect(math.lessonCount).toBe(5);
    expect(math.durationSec).toBe(600 + 900 + 300);
    expect(math.outline.map((u) => [u.title.ar, u.lessons.map((l) => [l.title.ar, l.kind, l.durationSec, l.preview]), u.more])).toEqual([
      ['الوحدة الأولى', [['معاينة نصية', 'text', 600, 0], ['معاينة يوتيوب', 'youtube', 900, 1], ['يوتيوب للطلاب فقط', 'youtube', 300, null]], 0],
      ['الوحدة الثانية', [['ملزمة', 'pdf', null, null], ['درس نصي للطلاب', 'text', null, null]], 0],
    ]);
    expect(math.previews).toEqual([
      { kind: 'text', title: L('معاينة نصية'), body: PREVIEW },
      { kind: 'youtube', title: L('معاينة يوتيوب'), youtubeId: 'AAAAAAAAAAA' },
    ]);
    expect(math.priceText).toEqual(L('300 ج.م شهريًا', 'EGP 300 a month'));
    expect(math.teacher).toEqual({ displayName: L('أ. أحمد سمير', 'Mr Ahmed Samir'), slug: 'ahmed-samir' });
    expect(math.grade?.id).toBe(c.gradeIds[1]);
    expect(math.subject?.name).toEqual(L('الرياضيات', 'Mathematics'));
    const text = JSON.stringify(learn);
    for (const secret of ['SECRETVIDEO', 'secret-handout', 'lrn-src', 'درس مسودة سري', 'نص مسودة سري', 'نص الدرس الكامل السري', '01099998888', 'ملاحظة داخلية سرية', 'portal-only', 'hidden-course', 'draft-course', 'archived-course']) {
      expect(text, secret).not.toContain(secret);
    }
  });

  it('a free preview whose lesson or unit is not released yet stays off the site (p9-int, the security review); released, it shows', async () => {
    const math = courses.math;
    const u1 = Number(((await q(sql`select unit_id as u from lrn_lessons where course_id = ${math} and title->>'ar' = 'معاينة نصية'`)).rows[0] as { u: number }).u);
    const previews = async () => (await payload()).learn!.courses.find((x) => x.slug === 'math-online')!.previews.map((p) => p.kind);
    expect(await previews()).toEqual(['text', 'youtube']);
    await q(sql`update lrn_units set release = '{"type":"date","at":"2099-01-01"}'::jsonb where id = ${u1}`);
    expect(await previews()).toEqual([]);
    expect(JSON.stringify((await payload()).learn)).not.toContain('AAAAAAAAAAA');
    await q(sql`update lrn_units set release = '{"type":"now"}'::jsonb where id = ${u1}`);
    await q(sql`update lrn_lessons set release = '{"type":"drip","days":3}'::jsonb where course_id = ${math} and title->>'ar' = 'معاينة يوتيوب'`);
    expect(await previews()).toEqual(['text']);
    await q(sql`update lrn_lessons set release = '{"type":"date","at":"2020-01-01"}'::jsonb where course_id = ${math} and title->>'ar' = 'معاينة يوتيوب'`);
    expect(await previews()).toEqual(['text', 'youtube']);
    await q(sql`update lrn_lessons set release = '{"type":"now"}'::jsonb where course_id = ${math} and title->>'ar' = 'معاينة يوتيوب'`);
  });

  it('docMedia: the live images shown (the cover, the description\'s), of this center; a deleted one is left out, a dead cover is none', async () => {
    const learn = (await payload()).learn!;
    expect(Object.keys(learn.docMedia).map(Number).sort((a, b) => a - b)).toEqual([img.cover, img.inDoc].sort((a, b) => a - b));
    expect(learn.docMedia[img.cover]).toEqual(variants(1).map((v) => ({ w: v.w, path: v.path })));
    const chem = learn.courses.find((x) => x.slug === 'chem-online')!;
    expect(chem.coverMediaId).toBeNull();
    expect(chem.teacher).toBeNull();
    expect(learn.courses.find((x) => x.slug === 'math-online')!.coverMediaId).toBe(img.cover);
  });

  it('the teacher without a visible profile: «أ. <name>» / «Mr. <name>», no slug', async () => {
    await q(sql`update teacher_profiles set visible = false`);
    try {
      const math = (await payload()).learn!.courses.find((x) => x.slug === 'math-online')!;
      expect(math.teacher).toEqual({ displayName: L('أ. أحمد سمير', 'Mr. Ahmed Samir'), slug: null });
    } finally {
      await q(sql`update teacher_profiles set visible = true`);
    }
  });
});

describe.skipIf(!env.up)('the budget', () => {
  it('outlines: at most 120 lessons a course, each unit counting what it leaves out; previews: 2 at most, ≤ 8 KB each', async () => {
    const big = await course('big-outline', { publishedAt: '2026-09-01T10:00:00Z' });
    try {
      const a = await unit(big, 'أ', 1);
      const b = await unit(big, 'ب', 2);
      const values = (u: number, from: number, n: number, free = false) => Array.from({ length: n }, (_, i) => sql`(${big}, ${u}, 'text', ${json(L(`درس ${from + i}`))}, ${free ? json(doc(para(`معاينة ${from + i}`))) : null}, ${free}, 'published', ${from + i})`);
      // 3 free text previews first (only 2 kept), one of them over 8 KB (dropped: then the third is kept)
      await q(sql`insert into lrn_lessons (course_id, unit_id, kind, title, body, free_preview, status, sort) values (${big}, ${a}, 'text', ${json(L('معاينة كبيرة'))}, ${json(doc(para('أ'.repeat(5000))))}, true, 'published', 0)`);
      await q(sql`insert into lrn_lessons (course_id, unit_id, kind, title, body, free_preview, status, sort) values ${sql.join(values(a, 1, 2, true), sql`, `)}`);
      await q(sql`insert into lrn_lessons (course_id, unit_id, kind, title, body, free_preview, status, sort) values ${sql.join(values(a, 3, 98), sql`, `)}`);
      await q(sql`insert into lrn_lessons (course_id, unit_id, kind, title, body, free_preview, status, sort) values ${sql.join(values(b, 101, 30), sql`, `)}`);
      const trims: CenterLearnTrim[] = [];
      const learn = (await buildPublicLearn(c.db, LEARN_CATALOG_LIMITS.bytes, trims))!;
      // item 20: reporting changes no byte; what was left out, in the builder's order
      expect(JSON.stringify(await buildPublicLearn(c.db))).toBe(JSON.stringify(learn));
      const named = { slug: 'big-outline', title: L('مقرر big-outline', 'Course big-outline') };
      expect(trims).toEqual([
        { reason: 'preview_bytes', course: named, lesson: L('معاينة كبيرة'), count: 1 },
        { reason: 'lessons_cap', course: named, lesson: null, count: 11 },
      ]);
      expect(learnTrimIssues(trims)).toEqual(trims.map((t) => ({ sectionId: null, path: 'learn', lang: null, code: 'learn_trimmed', learn: t })));
      const x = learn.courses.find((y) => y.slug === 'big-outline')!;
      expect(x.lessonCount).toBe(131);
      expect(x.outline.map((u) => [u.lessons.length, u.more])).toEqual([[101, 0], [19, 11]]);
      expect(x.outline.flatMap((u) => u.lessons).length).toBe(LEARN_CATALOG_LIMITS.lessonsPerCourse);
      expect(x.previews.map((p) => p.title.ar)).toEqual(['درس 1', 'درس 2']);
      expect(x.outline[0]!.lessons[0]).toEqual({ title: L('معاينة كبيرة'), kind: 'text', durationSec: null, preview: null });
      for (const p of x.previews) expect(Buffer.byteLength(JSON.stringify(p))).toBeLessThanOrEqual(LEARN_CATALOG_LIMITS.previewBytes);
      expect(learnWhitelistIssues(learn)).toEqual([]);
      // a third free preview past the first two: previews_cap
      await q(sql`insert into lrn_lessons (course_id, unit_id, kind, title, body, free_preview, status, sort) values (${big}, ${a}, 'text', ${json(L('معاينة ثالثة'))}, ${json(doc(para('ثالثة')))}, true, 'published', 3)`);
      const more: CenterLearnTrim[] = [];
      await buildPublicLearn(c.db, LEARN_CATALOG_LIMITS.bytes, more);
      expect(more.filter((t) => t.reason === 'previews_cap')).toEqual([{ reason: 'previews_cap', course: named, lesson: L('معاينة ثالثة'), count: 1 }]);
    } finally {
      await q(sql`delete from lrn_courses where id = ${big}`);
    }
  });

  it('courses: the 60 newest, the rest counted in `more`', async () => {
    const ids: number[] = [];
    try {
      for (let i = 0; i < 60; i++) ids.push(await course(`bulk-${i}`, { publishedAt: new Date(Date.parse('2026-08-01T00:00:00Z') + i * 3600_000).toISOString() }));
      const trims: CenterLearnTrim[] = [];
      const learn = (await buildPublicLearn(c.db, LEARN_CATALOG_LIMITS.bytes, trims))!;
      expect(learn.courses).toHaveLength(LEARN_CATALOG_LIMITS.courses);
      expect(learn.more).toBe(2);
      // item 20: the two left out, by name, newest first (the order `more` counts them in)
      expect(trims).toEqual([
        { reason: 'courses_cap', course: { slug: 'bulk-1', title: L('مقرر bulk-1', 'Course bulk-1') }, lesson: null, count: 1 },
        { reason: 'courses_cap', course: { slug: 'bulk-0', title: L('مقرر bulk-0', 'Course bulk-0') }, lesson: null, count: 1 },
      ]);
      expect(learn.courses.slice(0, 2).map((x) => x.slug)).toEqual(['chem-online', 'math-online']);
      // the two oldest bulk courses are the ones left out
      expect(learn.courses.map((x) => x.slug)).not.toContain('bulk-0');
      expect(learn.courses.map((x) => x.slug)).not.toContain('bulk-1');
      // past CENTER_LEARN_TRIM_NAMED of them, the rest is one entry with their count
      for (let i = 60; i < 60 + CENTER_LEARN_TRIM_NAMED + 3; i++) ids.push(await course(`bulk-${i}`, { publishedAt: new Date(Date.parse('2026-07-01T00:00:00Z') + i * 60_000).toISOString() }));
      const many: CenterLearnTrim[] = [];
      expect((await buildPublicLearn(c.db, LEARN_CATALOG_LIMITS.bytes, many))!.more).toBe(2 + CENTER_LEARN_TRIM_NAMED + 3);
      expect(many.filter((t) => t.course).length).toBe(CENTER_LEARN_TRIM_NAMED);
      expect(many.at(-1)).toEqual({ reason: 'courses_cap', course: null, lesson: null, count: 5 });
    } finally {
      if (ids.length) await q(sql`delete from lrn_courses where id in ${sql`(${sql.join(ids.map((n) => sql`${n}`), sql`, `)})`}`);
    }
  });

  it('bytes: the oldest courses go until `learn` fits its share; the share is what the rest of the payload leaves', async () => {
    const full = (await buildPublicLearn(c.db))!;
    const size = Buffer.byteLength(JSON.stringify(full));
    const trims: CenterLearnTrim[] = [];
    const cut = (await buildPublicLearn(c.db, size - 1, trims))!;
    expect(cut.courses.map((x) => x.slug)).toEqual(['chem-online']);
    expect(cut.more).toBe(1);
    expect(trims).toEqual([{ reason: 'bytes', course: { slug: 'math-online', title: L('مقرر math-online', 'Course math-online') }, lesson: null, count: 1 }]);
    const none: CenterLearnTrim[] = [];
    expect(await buildPublicLearn(c.db, 10, none)).toBeNull();
    expect(none.map((t) => [t.reason, t.course?.slug])).toEqual([['bytes', 'chem-online'], ['bytes', 'math-online']]);
    const fits: CenterLearnTrim[] = [];
    await buildPublicLearn(c.db, LEARN_CATALOG_LIMITS.bytes, fits);
    expect(fits).toEqual([]);
    // docMedia follows the courses kept (chem has no image)
    expect(cut.docMedia).toEqual({});
    expect(cut.math).toBe(false);
    expect(await buildPublicLearn(c.db, 10)).toBeNull();
    // fitLearn alone
    expect(fitLearn(full.courses as PublicLearnCourse[], 0, full.docMedia, size)).toEqual(full);
    // the share: 160 KB at most, and never more than the payload's rest leaves under the cap
    expect(learnBudget({ a: 1 }, CENTER_SITE_LIMITS.payloadMaxBytes)).toBe(LEARN_CATALOG_LIMITS.bytes);
    const rest = { pad: 'x'.repeat(CENTER_SITE_LIMITS.payloadMaxBytes - 50_000) };
    expect(learnBudget(rest, CENTER_SITE_LIMITS.payloadMaxBytes)).toBe(CENTER_SITE_LIMITS.payloadMaxBytes - Buffer.byteLength(JSON.stringify(rest)) - 16);
    expect(learnBudget({ pad: 'x'.repeat(CENTER_SITE_LIMITS.payloadMaxBytes) }, CENTER_SITE_LIMITS.payloadMaxBytes)).toBe(0);
  });

  it('the payload with `learn` stays under the 512 KB cap and its `learn` under 160 KB', async () => {
    const p = await payload();
    expect(Buffer.byteLength(JSON.stringify(p))).toBeLessThanOrEqual(CENTER_SITE_LIMITS.payloadMaxBytes);
    expect(Buffer.byteLength(JSON.stringify(p.learn as PublicLearnCatalog))).toBeLessThanOrEqual(LEARN_CATALOG_LIMITS.bytes);
    // `learn` is the payload's last key (added after the rest is measured)
    expect(Object.keys(p).at(-1)).toBe('learn');
  });
});

describe.skipIf(!env.up)('Phase 9b: previews from other platforms', () => {
  const embed = (input: string): LrnEmbed => {
    const r = parseLrnEmbed(input);
    if (!r.ok) throw new Error(`fixture ${input}: ${r.error}`);
    return r.embed;
  };
  const VIMEO = { ...embed('https://vimeo.com/76979871'), title: 'عنوان المدرس للإطار' };
  const DRIVE = embed('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view');
  const YT_START = embed('https://www.youtube.com/watch?v=BBBBBBBBBBB&t=90');
  const YT_PLAIN = embed('https://youtu.be/CCCCCCCCCCC');
  async function embedLesson(courseId: number, unitId: number, o: { kind: 'embed' | 'youtube'; title: string; embed: unknown; free?: boolean; youtube?: string; sort: number }) {
    return id(sql`
      insert into lrn_lessons (course_id, unit_id, kind, title, embed, youtube_id, duration_sec, free_preview, status, sort)
      values (${courseId}, ${unitId}, ${o.kind}, ${json(L(o.title))}, ${json(o.embed)}, ${o.youtube ?? null}, 300, ${o.free ?? false}, 'published', ${o.sort})
      returning id`);
  }

  it('an embed preview is its canonical frame; a YouTube preview\'s start; a non-preview embed lesson shows its title and kind only; the walkers find nothing', async () => {
    const cid = await course('embeds-online', { publishedAt: '2026-10-15T10:00:00Z' });
    try {
      const u = await unit(cid, 'منصات أخرى');
      await embedLesson(cid, u, { kind: 'embed', title: 'معاينة Vimeo', embed: VIMEO, free: true, sort: 1 });
      await embedLesson(cid, u, { kind: 'youtube', title: 'يوتيوب من الدقيقة 1:30', embed: YT_START, youtube: 'BBBBBBBBBBB', free: true, sort: 2 });
      await embedLesson(cid, u, { kind: 'embed', title: 'درس Drive للطلاب', embed: DRIVE, sort: 3 });
      const learn = (await payload()).learn!;
      expect(learnWhitelistIssues(learn)).toEqual([]);
      expect(forbiddenPublicKeys(learn)).toEqual([]);
      const x = learn.courses.find((y) => y.slug === 'embeds-online')!;
      expect(x.outline[0]!.lessons.map((l) => [l.title.ar, l.kind, l.preview])).toEqual([['معاينة Vimeo', 'embed', 0], ['يوتيوب من الدقيقة 1:30', 'youtube', 1], ['درس Drive للطلاب', 'embed', null]]);
      expect(x.previews).toEqual([
        { kind: 'embed', title: L('معاينة Vimeo'), embed: { v: 1, provider: 'vimeo', src: 'https://player.vimeo.com/video/76979871?dnt=1', title: 'عنوان المدرس للإطار', aspect: '16:9' } },
        { kind: 'youtube', title: L('يوتيوب من الدقيقة 1:30'), youtubeId: 'BBBBBBBBBBB', start: 90 },
      ]);
      // a lesson that is not a free preview: never its frame
      expect(JSON.stringify(learn)).not.toContain('1AbCdEfGhIjKlMnOpQrStUvWxYz012345');
      // the math course's YouTube preview (no stored embed) keeps its bytes: no `start`
      expect(learn.courses.find((y) => y.slug === 'math-online')!.previews[1]).toEqual({ kind: 'youtube', title: L('معاينة يوتيوب'), youtubeId: 'AAAAAAAAAAA' });

      // a YouTube preview whose stored embed has no start: no `start`
      await q(sql`update lrn_lessons set embed = ${json(YT_PLAIN)}, youtube_id = 'CCCCCCCCCCC' where course_id = ${cid} and kind = 'youtube'`);
      const plain = (await payload()).learn!.courses.find((y) => y.slug === 'embeds-online')!.previews[1];
      expect(plain).toEqual({ kind: 'youtube', title: L('يوتيوب من الدقيقة 1:30'), youtubeId: 'CCCCCCCCCCC' });

      // a stored embed that is not canonical (the database lets it through; the parser does not): no preview, never framed
      for (const bad of [
        { ...VIMEO, src: 'https://vimeo.com/76979871' },
        { ...VIMEO, provider: 'generic' },
        { ...VIMEO, src: 'https://player.vimeo.com/video/76979871?dnt=1&autoplay=1' },
        { ...VIMEO, aspect: 'wide' },
      ]) {
        await q(sql`update lrn_lessons set embed = ${json(bad)} where course_id = ${cid} and kind = 'embed' and free_preview`);
        const y = (await payload()).learn!.courses.find((z) => z.slug === 'embeds-online')!;
        expect(y.previews.map((p) => p.kind), JSON.stringify(bad)).toEqual(['youtube']);
        expect(y.outline[0]!.lessons[0], JSON.stringify(bad)).toEqual({ title: L('معاينة Vimeo'), kind: 'embed', durationSec: 300, preview: null });
      }
    } finally {
      await q(sql`delete from lrn_courses where id = ${cid}`);
    }
  });

  it('security review #13: a preview never frames the center\'s own domains (tenant_domains, read at the build)', async () => {
    const cid = await course('embeds-own', { publishedAt: '2026-10-16T10:00:00Z' });
    const own = 'www.own-center.com';
    await env.platform.insert(tenantDomains).values({ tenantId: c.tenant.id, domain: own, kind: 'custom', isPrimary: false });
    try {
      const u = await unit(cid, 'إطارات');
      const cases = [embed(`https://${own}/lesson/1`), embed(`https://academy.${own}/lesson/2`), embed('https://lessons.example.org/player/42')];
      for (const [i, e] of cases.entries()) await embedLesson(cid, u, { kind: 'embed', title: `معاينة ${i + 1}`, embed: e, free: true, sort: i + 1 });
      const x = (await payload()).learn!.courses.find((y) => y.slug === 'embeds-own')!;
      // only the other website's frame (the free-preview cap is 2: the blocked ones never take a place)
      expect(x.previews).toEqual([{ kind: 'embed', title: L('معاينة 3'), embed: cases[2] }]);
      expect(x.outline[0]!.lessons.map((l) => l.preview)).toEqual([null, null, 0]);
      // the same rows without the hosts (what buildPublicLearn alone would do): the center's own domain was a preview
      const loose = (await buildPublicLearn(c.db))!.courses.find((y) => y.slug === 'embeds-own')!;
      expect(loose.previews.map((p) => (p.kind === 'embed' ? p.embed.src : p.kind))).toEqual([cases[0]!.src, cases[1]!.src]);
    } finally {
      await env.platform.delete(tenantDomains).where(eq(tenantDomains.domain, own));
      await q(sql`delete from lrn_courses where id = ${cid}`);
    }
  });

  it('the walker catches an embed preview that is not a canonical frame of another platform, a stray key, a bad start', () => {
    const base = (pv: unknown) => ({ courses: [{ slug: 'x', title: L('x'), summary: L(''), description: null, teacher: null, grade: null, subject: null, coverMediaId: null, lessonCount: 1, durationSec: 0, priceText: null, outline: [], previews: [pv] }], more: 0, math: false, docMedia: {} });
    const good = { v: 1, provider: 'vimeo', src: 'https://player.vimeo.com/video/76979871?dnt=1', title: null, aspect: '16:9' };
    expect(learnWhitelistIssues(base({ kind: 'embed', title: L('t'), embed: good }))).toEqual([]);
    expect(learnWhitelistIssues(base({ kind: 'youtube', title: L('t'), youtubeId: 'AAAAAAAAAAA', start: 90 }))).toEqual([]);
    expect(learnWhitelistIssues(base({ kind: 'embed', title: L('t'), embed: { ...good, src: 'https://vimeo.com/76979871' } }))).toEqual(['learn.courses.0.previews.0.embed: not a canonical frame of another platform']);
    expect(learnWhitelistIssues(base({ kind: 'embed', title: L('t'), embed: { ...embed('https://youtu.be/AAAAAAAAAAA') } }))).toEqual(['learn.courses.0.previews.0.embed: not a canonical frame of another platform']);
    expect(learnWhitelistIssues(base({ kind: 'embed', title: L('t'), embed: { ...good, studentId: 1 }, html: '<iframe>' }))).toEqual([
      'learn.courses.0.previews.0.html', 'learn.courses.0.previews.0.embed.studentId',
    ]);
    expect(learnWhitelistIssues(base({ kind: 'youtube', title: L('t'), youtubeId: 'AAAAAAAAAAA', start: -3 }))).toEqual(['learn.courses.0.previews.0.start']);
  });
});
