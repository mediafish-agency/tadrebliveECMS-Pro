/**
 * L-A3 over HTTP with the real global guards (authoring-harness.ts): courses, units, lessons, the outline, publishing,
 * the content check — and the gate «teacher scoping»: teacher A never reads or writes teacher B's course (404, no
 * oracle), a teacher-limited user never creates a center-wide course, a manager reaches everything; the front desk never
 * reaches authoring (403); a center off the platform setting answers 404 learn_disabled; the read_only access mode
 * keeps the content check open and refuses writes (402). Documents are checked on write (learn_latex_invalid with the
 * formula's path, media_unknown for an image that is not a live image of this center) and their DTOs carry `docMedia`.
 */
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { asStaff, doc, openLearnWorld, setLearning, startLearnApp, type LearnApp } from './authoring-harness.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { LRN_DEFAULT_VISIBILITY } from '@ecms/shared';
import { setLocalMediaRootsForTests } from '../../src/core/storage/object-store.js';
import { LearningAuthoringModule } from '../../src/learning/authoring/learning-authoring.module.js';
import { LearningMediaService } from '../../src/learning/media/media.service.js';
import { LearningStorageQuota } from '../../src/learning/media/storage-quota.js';
import { webpVp8 } from '../helpers/images.js';

void _adminDb;
const world = await openLearnWorld();
let h: LearnApp | undefined;
let filesDir = '';
const need = (t: TestContext) => { if (!h) t.skip(); };

beforeAll(async () => {
  if (!world.up) return;
  filesDir = await mkdtemp(join(tmpdir(), 'lrn-files-'));
  setLocalMediaRootsForTests({ public: filesDir, private: join(filesDir, 'private') });
  h = await startLearnApp(world, { imports: [LearningAuthoringModule] });
  await setLearning(world, { listed: true });
});

afterAll(async () => {
  await h?.close();
  setLocalMediaRootsForTests({ public: null, private: null });
  if (filesDir) await rm(filesDir, { recursive: true, force: true });
  if (world.up) await world.end();
}, 120_000);

const as = (user: number) => h!.staff(user);
const T = { ar: 'مقرر الفيزياء', en: 'Physics' };

/** A live image of center 1 (service-level, as the owner). */
async function image(w = 300, hgt = 200): Promise<number> {
  const svc = new LearningMediaService(new LearningStorageQuota());
  const dto = await asStaff(world, { id: world.users.owner, isOwner: true }, () => svc.uploadImage({ v640: [{ buffer: webpVp8(w, hgt), size: 0 }] }, JSON.stringify({ sha256: 'a'.repeat(64), width: w, height: hgt, name: 'شكل' })));
  return dto.id;
}

describe.skipIf(!world.up)('authoring: the gates', () => {
  it('a center off the platform setting: 404 learn_disabled for everyone; on: the front desk 403, teachers and managers in', async (t) => {
    need(t);
    await setLearning(world, { listed: false });
    expect(await h!.call('GET', '/api/learning/courses', { token: as(world.users.admin) })).toMatchObject({ status: 404, code: 'learn_disabled' });
    await setLearning(world, { listed: true });
    expect(await h!.call('GET', '/api/learning/courses', { token: as(world.users.secretary) })).toMatchObject({ status: 403 });
    expect(await h!.call('GET', '/api/learning/courses', { token: as(world.users.accountant) })).toMatchObject({ status: 403 });
    expect(await h!.call('GET', '/api/learning/courses', { token: as(world.assistant) })).toMatchObject({ status: 403 });
    expect(await h!.call('GET', '/api/learning/courses')).toMatchObject({ status: 401 });
    expect((await h!.call('GET', '/api/learning/courses', { token: as(world.users.teacher) })).status).toBe(200);
    expect((await h!.call('GET', '/api/learning/courses', { token: as(world.users.admin) })).status).toBe(200);
  });
});

describe.skipIf(!world.up)('authoring: teacher scoping (gate)', () => {
  let courseA = 0;
  let courseB = 0;
  let wide = 0;
  it('a teacher\'s course is theirs whatever they ask; a center-wide course needs learning:manage', async (t) => {
    need(t);
    const a = await h!.call('POST', '/api/learning/courses', { token: as(world.users.teacher), body: { title: T, teacherId: world.teacherB } });
    expect(a.status).toBe(201);
    expect(a.body.teacher).toEqual({ id: world.teacherA, name: 'أحمد سمير' });
    expect(a.body.slug).toMatch(/^draft-[0-9a-f]{8}$/);
    // a new course is `portal` unless asked (p9-int: listing on the public site is an explicit choice)
    expect(a.body).toMatchObject({ status: 'draft', visibility: 'portal', rowVersion: 1, units: [], docMedia: {}, settings: { sequential: false, completionPct: null, priceText: null } });
    courseA = a.body.id;
    const b = await h!.call('POST', '/api/learning/courses', { token: as(world.teacherB_user), body: { title: { ar: 'مقرر الكيمياء', en: '' }, teacherId: null } });
    expect(b.body.teacher.id).toBe(world.teacherB);
    courseB = b.body.id;
    const w = await h!.call('POST', '/api/learning/courses', { token: as(world.users.admin), body: { title: { ar: 'مقرر عام', en: '' }, teacherId: null } });
    expect(w.status).toBe(201);
    expect(w.body.teacher).toBeNull();
    wide = w.body.id;
  });

  it('teacher A never reads or writes teacher B\'s course or the center-wide one: 404, exactly like a missing course', async (t) => {
    need(t);
    const missing = await h!.call('GET', '/api/learning/courses/999999', { token: as(world.users.teacher) });
    expect(missing).toMatchObject({ status: 404, code: 'learn_item_not_found' });
    for (const id of [courseB, wide]) {
      const r = await h!.call('GET', `/api/learning/courses/${id}`, { token: as(world.users.teacher) });
      expect(r.status).toBe(missing.status);
      expect(r.text).toBe(missing.text);
      expect(await h!.call('PATCH', `/api/learning/courses/${id}`, { token: as(world.users.teacher), body: { rowVersion: 1, title: { ar: 'x', en: '' } } })).toMatchObject({ status: 404 });
      expect(await h!.call('POST', `/api/learning/courses/${id}/units`, { token: as(world.users.teacher), body: { title: { ar: 'وحدة', en: '' } } })).toMatchObject({ status: 404 });
      expect(await h!.call('DELETE', `/api/learning/courses/${id}`, { token: as(world.users.teacher) })).toMatchObject({ status: 404 });
      expect(await h!.call('POST', `/api/learning/courses/${id}/publish`, { token: as(world.users.teacher) })).toMatchObject({ status: 404 });
    }
    const list = await h!.call('GET', '/api/learning/courses', { token: as(world.users.teacher) });
    expect((list.body as { id: number }[]).map((c) => c.id)).toEqual([courseA]);
    const all = await h!.call('GET', '/api/learning/courses', { token: as(world.users.admin) });
    expect((all.body as { id: number }[]).map((c) => c.id).sort()).toEqual([courseA, courseB, wide].sort());
    expect((await h!.call('GET', `/api/learning/courses?teacherId=${world.teacherB}`, { token: as(world.users.admin) })).body.map((c: { id: number }) => c.id)).toEqual([courseB]);
  });

  it('units and lessons follow their course: teacher B cannot reach A\'s; a teacher cannot move a course to another teacher', async (t) => {
    need(t);
    const u = await h!.call('POST', `/api/learning/courses/${courseA}/units`, { token: as(world.users.teacher), body: { title: { ar: 'الوحدة الأولى', en: '' } } });
    expect(u.status).toBe(201);
    const l = await h!.call('POST', `/api/learning/units/${u.body.id}/lessons`, { token: as(world.users.teacher), body: { kind: 'text', title: { ar: 'الدرس الأول', en: '' } } });
    expect(l.status).toBe(201);
    for (const [m, p, body] of [
      ['PATCH', `/api/learning/units/${u.body.id}`, { title: { ar: 'x', en: '' } }],
      ['DELETE', `/api/learning/units/${u.body.id}`, undefined],
      ['POST', `/api/learning/units/${u.body.id}/lessons`, { kind: 'text', title: { ar: 'x', en: '' } }],
      ['GET', `/api/learning/lessons/${l.body.id}`, undefined],
      ['PATCH', `/api/learning/lessons/${l.body.id}`, { rowVersion: 1, title: { ar: 'x', en: '' } }],
      ['DELETE', `/api/learning/lessons/${l.body.id}`, undefined],
      ['POST', `/api/learning/lessons/${l.body.id}/publish`, undefined],
    ] as const) {
      expect(await h!.call(m, p, { token: as(world.teacherB_user), body }), `${m} ${p}`).toMatchObject({ status: 404, code: 'learn_item_not_found' });
    }
    expect(await h!.call('PATCH', `/api/learning/courses/${courseA}`, { token: as(world.users.teacher), body: { rowVersion: 1, teacherId: world.teacherB } }))
      .toMatchObject({ status: 403, code: 'learn_manage_only' });
    // the manager edits anyone's course (and may hand it over)
    const moved = await h!.call('PATCH', `/api/learning/courses/${courseB}`, { token: as(world.users.admin), body: { rowVersion: 1, summary: { ar: 'ملخص', en: '' } } });
    expect(moved).toMatchObject({ status: 200, body: { rowVersion: 2, summary: { ar: 'ملخص', en: '' } } });
  });

  it('a teacher\'s files are theirs: a lesson cannot use another teacher\'s PDF (404)', async (t) => {
    need(t);
    const [m] = (await world.db.execute(sql`insert into lrn_media (kind, status, title, owner_teacher_id, src_key, src_bytes, stored_bytes)
      values ('pdf', 'ready', 'b.pdf', ${world.teacherB}, 'doc/t1/1/x.pdf', 10, 10) returning id`)).rows as { id: number }[];
    const c = (await h!.call('GET', `/api/learning/courses/${courseA}`, { token: as(world.users.teacher) })).body;
    const r = await h!.call('POST', `/api/learning/units/${c.units[0].id}/lessons`, { token: as(world.users.teacher), body: { kind: 'pdf', title: { ar: 'ملف', en: '' }, mediaId: m!.id } });
    expect(r).toMatchObject({ status: 404, code: 'learn_item_not_found' });
    expect(await h!.call('GET', `/api/learning/media/${m!.id}`, { token: as(world.users.teacher) })).toMatchObject({ status: 404 });
    expect((await h!.call('GET', `/api/learning/media/${m!.id}`, { token: as(world.teacherB_user) })).status).toBe(200);
    await world.db.execute(sql`delete from lrn_media where id = ${m!.id}`);
  });
});

describe.skipIf(!world.up)('authoring: a new course\'s visibility (p9-int)', () => {
  it('a new course is `portal` unless asked: never on the center\'s public site by default; the column\'s default too', async (t) => {
    need(t);
    const d = await h!.call('POST', '/api/learning/courses', { token: as(world.users.teacher), body: { title: { ar: 'مقرر بلا اختيار', en: '' } } });
    expect(d).toMatchObject({ status: 201, body: { visibility: 'portal' } });
    expect(LRN_DEFAULT_VISIBILITY).toBe('portal');
    const p = await h!.call('POST', '/api/learning/courses', { token: as(world.users.teacher), body: { title: { ar: 'مقرر على الموقع', en: '' }, visibility: 'public' } });
    expect(p).toMatchObject({ status: 201, body: { visibility: 'public' } });
    // a portal course's publish asks for none of the public site's checks (slug, summary)
    const blocked = await h!.call('POST', `/api/learning/courses/${d.body.id}/publish`, { token: as(world.users.teacher) });
    expect(blocked.body.details.checks.map((x: { code: string }) => x.code)).toEqual(['no_published_lesson']);
    // a row written without a visibility (any other writer): `portal`
    const col = (await world.db.execute(sql`select column_default as d from information_schema.columns where table_name = 'lrn_courses' and column_name = 'visibility'`)).rows[0] as { d: string };
    expect(col.d).toBe("'portal'::text");
    for (const id of [d.body.id, p.body.id]) await h!.call('DELETE', `/api/learning/courses/${id}`, { token: as(world.users.teacher) });
  });
});

describe.skipIf(!world.up)('authoring: courses, the outline, documents, publishing', () => {
  let course = 0;
  let unit1 = 0;
  let textLesson = 0;
  let pdfLesson = 0;

  it('create → units → lessons; the course DTO lists them in order with their chips', async (t) => {
    need(t);
    const c = await h!.call('POST', '/api/learning/courses', { token: as(world.users.teacher), body: { title: { ar: 'الكهربية', en: 'Electricity' }, subjectId: world.subjectId, gradeId: world.gradeId, visibility: 'public' } });
    course = c.body.id;
    expect(c.body.subject).toEqual({ id: world.subjectId, name: 'الفيزياء' });
    expect(c.body.grade).toEqual({ id: world.gradeId, name: 'الصف الثالث الثانوي' });
    unit1 = (await h!.call('POST', `/api/learning/courses/${course}/units`, { token: as(world.users.teacher), body: { title: { ar: 'التيار الكهربي', en: '' }, release: { type: 'date', at: '2026-11-01' } } })).body.id;
    textLesson = (await h!.call('POST', `/api/learning/units/${unit1}/lessons`, { token: as(world.users.teacher), body: { kind: 'text', title: { ar: 'قانون أوم', en: '' } } })).body.id;
    pdfLesson = (await h!.call('POST', `/api/learning/units/${unit1}/lessons`, { token: as(world.users.teacher), body: { kind: 'pdf', title: { ar: 'ملخص الوحدة', en: '' } } })).body.id;
    const yt = await h!.call('POST', `/api/learning/units/${unit1}/lessons`, { token: as(world.users.teacher), body: { kind: 'youtube', title: { ar: 'شرح', en: '' }, youtubeId: 'dQw4w9WgXcQ' } });
    expect(yt.body).toMatchObject({ kind: 'youtube', youtubeId: 'dQw4w9WgXcQ', status: 'draft', sort: 2 });
    expect((await h!.call('POST', `/api/learning/units/${unit1}/lessons`, { token: as(world.users.teacher), body: { kind: 'text', title: { ar: 'x', en: '' }, youtubeId: 'dQw4w9WgXcQ' } })).status).toBe(422);
    expect((await h!.call('POST', `/api/learning/units/${unit1}/lessons`, { token: as(world.users.teacher), body: { kind: 'youtube', title: { ar: 'x', en: '' }, youtubeId: 'bad id' } })).status).toBe(422);
    const dto = (await h!.call('GET', `/api/learning/courses/${course}`, { token: as(world.users.teacher) })).body;
    expect(dto.units).toHaveLength(1);
    expect(dto.units[0]).toMatchObject({ title: { ar: 'التيار الكهربي', en: '' }, release: { type: 'date', at: '2026-11-01' } });
    expect(dto.units[0].lessons.map((l: { id: number }) => l.id)).toEqual([textLesson, pdfLesson, yt.body.id]);
    expect(dto).toMatchObject({ lessons: 3, publishedLessons: 0, learners: 0 });
    // a unit with lessons is not deleted
    expect(await h!.call('DELETE', `/api/learning/units/${unit1}`, { token: as(world.users.teacher) })).toMatchObject({ status: 409, code: 'learn_unit_not_empty' });
  });

  it('the outline moves and orders in one write; it must list every lesson once; units left out go; a stale version is refused', async (t) => {
    need(t);
    const dto = (await h!.call('GET', `/api/learning/courses/${course}`, { token: as(world.users.teacher) })).body;
    const [l1, l2, l3] = dto.units[0].lessons.map((l: { id: number }) => l.id) as number[];
    expect(await h!.call('PUT', `/api/learning/courses/${course}/outline`, { token: as(world.users.teacher), body: { rowVersion: dto.rowVersion, units: [{ id: unit1, title: dto.units[0].title, lessons: [l1, l2] }] } }))
      .toMatchObject({ status: 422, body: { code: 'validation', issues: [{ code: 'outline_lessons' }] } });
    expect(await h!.call('PUT', `/api/learning/courses/${course}/outline`, { token: as(world.users.teacher), body: { rowVersion: dto.rowVersion, units: [{ id: unit1, title: dto.units[0].title, lessons: [l1, l1, l2, l3] }] } }))
      .toMatchObject({ status: 422 });
    const out = await h!.call('PUT', `/api/learning/courses/${course}/outline`, {
      token: as(world.users.teacher),
      body: { rowVersion: dto.rowVersion, units: [{ title: { ar: 'مقدمة', en: 'Intro' }, lessons: [l3] }, { id: unit1, title: { ar: 'التيار', en: '' }, lessons: [l2, l1] }] },
    });
    expect(out.status).toBe(200);
    expect(out.body.rowVersion).toBe(dto.rowVersion + 1);
    expect(out.body.units.map((u: { title: { ar: string }; lessons: { id: number; sort: number }[] }) => [u.title.ar, u.lessons.map((l) => [l.id, l.sort])]))
      .toEqual([['مقدمة', [[l3, 0]]], ['التيار', [[l2, 0], [l1, 1]]]]);
    expect(await h!.call('PUT', `/api/learning/courses/${course}/outline`, { token: as(world.users.teacher), body: { rowVersion: dto.rowVersion, units: [] } }))
      .toMatchObject({ status: 409, code: 'learn_stale', body: { details: { current: dto.rowVersion + 1 } } });
    // back to one unit: the emptied one is deleted
    const back = await h!.call('PUT', `/api/learning/courses/${course}/outline`, {
      token: as(world.users.teacher), body: { rowVersion: out.body.rowVersion, units: [{ id: unit1, title: { ar: 'التيار الكهربي', en: '' }, lessons: [l1, l2, l3] }] },
    });
    expect(back.body.units).toHaveLength(1);
    const n = await world.db.execute(sql`select count(*)::int as n from lrn_units where course_id = ${course}`);
    expect((n.rows[0] as { n: number }).n).toBe(1);
  });

  it('documents are checked on write: a bad formula → learn_latex_invalid with its path; a foreign image → media_unknown; docMedia fills', async (t) => {
    need(t);
    const lesson = (await h!.call('GET', `/api/learning/lessons/${textLesson}`, { token: as(world.users.teacher) })).body;
    const bad = await h!.call('PATCH', `/api/learning/lessons/${textLesson}`, { token: as(world.users.teacher), body: { rowVersion: lesson.rowVersion, body: doc('قانون أوم ', { latex: '\\frac{V}{' }) } });
    expect(bad).toMatchObject({ status: 422, code: 'learn_latex_invalid', body: { details: { path: 'body.content.0.content.1.attrs.latex' } } });
    expect(String(bad.body.details.message)).toContain('KaTeX parse error');
    const unknown = await h!.call('PATCH', `/api/learning/lessons/${textLesson}`, { token: as(world.users.teacher), body: { rowVersion: lesson.rowVersion, body: doc('شكل', { imageId: 987654 }) } });
    expect(unknown).toMatchObject({ status: 422, code: 'learn_content_invalid', body: { details: { issues: [{ path: 'body.content.1', code: 'media_unknown' }] } } });
    const hostile = await h!.call('PATCH', `/api/learning/lessons/${textLesson}`, {
      token: as(world.users.teacher), body: { rowVersion: lesson.rowVersion, body: { type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', attrs: { onclick: 'x' } }] } },
    });
    expect(hostile).toMatchObject({ status: 422, code: 'learn_content_invalid' });
    const img = await image(320, 240);
    const ok = await h!.call('PATCH', `/api/learning/lessons/${textLesson}`, {
      token: as(world.users.teacher), body: { rowVersion: lesson.rowVersion, body: doc('قانون أوم ', { latex: 'V = IR', ce: '2H2 + O2 -> 2H2O', imageId: img }), durationSec: 300 },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.rowVersion).toBe(lesson.rowVersion + 1);
    expect(ok.body.docMedia).toEqual({ [img]: [{ w: 320, path: expect.stringMatching(new RegExp(`^/files/t1/lrn/[0-9a-f]{2}/[0-9a-f]{64}-320\\.webp$`)) }] });
    // the stale version again
    expect(await h!.call('PATCH', `/api/learning/lessons/${textLesson}`, { token: as(world.users.teacher), body: { rowVersion: lesson.rowVersion, durationSec: 1 } }))
      .toMatchObject({ status: 409, code: 'learn_stale' });
    // the course description too, and its DTO's docMedia
    const c = (await h!.call('GET', `/api/learning/courses/${course}`, { token: as(world.users.teacher) })).body;
    const d = await h!.call('PATCH', `/api/learning/courses/${course}`, { token: as(world.users.teacher), body: { rowVersion: c.rowVersion, description: doc('وصف', { imageId: img }), coverMediaId: img } });
    expect(d.status).toBe(200);
    expect(Object.keys(d.body.docMedia)).toEqual([String(img)]);
    expect(d.body.coverUrl).toMatch(/-320\.webp$/);
    expect(await h!.call('PATCH', `/api/learning/courses/${course}`, { token: as(world.users.teacher), body: { rowVersion: d.body.rowVersion, coverMediaId: 987654 } }))
      .toMatchObject({ status: 422, body: { code: 'validation', issues: [{ path: 'coverMediaId', code: 'media_unknown' }] } });
  });

  it('POST content/check answers the issues (and stays open in read_only, where writes answer 402)', async (t) => {
    need(t);
    const r = await h!.call('POST', '/api/learning/content/check', { token: as(world.users.teacher), body: { kind: 'stem', doc: doc('س', { latex: '\\href{javascript:x}{y}' }) } });
    expect(r).toMatchObject({ status: 200, body: { ok: false, issues: [{ path: 'content.0.content.1.attrs.latex', code: 'latex_invalid' }] } });
    expect((await h!.call('POST', '/api/learning/content/check', { token: as(world.users.teacher), body: { kind: 'stem', doc: doc('س', { latex: 'x^2' }) } })).body).toEqual({ ok: true, issues: [] });
    world.tenant.access = 'read_only' as never;
    try {
      expect((await h!.call('POST', '/api/learning/content/check', { token: as(world.users.teacher), body: { kind: 'stem', doc: doc('س') } })).status).toBe(200);
      expect(await h!.call('POST', '/api/learning/courses', { token: as(world.users.teacher), body: { title: T } })).toMatchObject({ status: 402, code: 'subscription_read_only' });
      expect((await h!.call('GET', `/api/learning/courses/${course}`, { token: as(world.users.teacher) })).status).toBe(200);
    } finally {
      world.tenant.access = 'full' as never;
    }
  });

  it('publish checks: what is missing is listed; a lesson publishes on its own; then the course', async (t) => {
    need(t);
    const c0 = (await h!.call('GET', `/api/learning/courses/${course}`, { token: as(world.users.teacher) })).body;
    const blocked = await h!.call('POST', `/api/learning/courses/${course}/publish`, { token: as(world.users.teacher) });
    expect(blocked).toMatchObject({ status: 422, code: 'learn_publish_blocked' });
    expect(blocked.body.details.checks.map((x: { code: string }) => x.code).sort()).toEqual(['no_published_lesson', 'public_needs_slug', 'public_needs_summary']);
    expect(await h!.call('POST', `/api/learning/lessons/${pdfLesson}/publish`, { token: as(world.users.teacher) }))
      .toMatchObject({ status: 422, body: { details: { checks: [{ code: 'media_not_ready', target: { kind: 'lesson', id: pdfLesson } }] } } });
    // a free preview is for YouTube / text lessons only
    const pdf = (await h!.call('GET', `/api/learning/lessons/${pdfLesson}`, { token: as(world.users.teacher) })).body;
    expect(await h!.call('PATCH', `/api/learning/lessons/${pdfLesson}`, { token: as(world.users.teacher), body: { rowVersion: pdf.rowVersion, freePreview: true } }))
      .toMatchObject({ status: 422, body: { issues: [{ path: 'freePreview' }] } });
    expect((await h!.call('POST', `/api/learning/lessons/${textLesson}/publish`, { token: as(world.users.teacher) })).body.status).toBe('published');
    expect(await h!.call('PATCH', `/api/learning/courses/${course}`, { token: as(world.users.teacher), body: { rowVersion: c0.rowVersion, slug: 'electricity' } }))
      .toMatchObject({ status: 200, body: { slug: 'electricity' } });
    const other = await h!.call('POST', '/api/learning/courses', { token: as(world.users.teacher), body: { title: T } });
    expect(await h!.call('PATCH', `/api/learning/courses/${other.body.id}`, { token: as(world.users.teacher), body: { rowVersion: 1, slug: 'electricity' } }))
      .toMatchObject({ status: 409, code: 'learn_slug_taken' });
    const c1 = (await h!.call('GET', `/api/learning/courses/${course}`, { token: as(world.users.teacher) })).body;
    await h!.call('PATCH', `/api/learning/courses/${course}`, { token: as(world.users.teacher), body: { rowVersion: c1.rowVersion, summary: { ar: 'مقرر الكهربية للصف الثالث', en: '' } } });
    const pub = await h!.call('POST', `/api/learning/courses/${course}/publish`, { token: as(world.users.teacher) });
    expect(pub).toMatchObject({ status: 200, body: { status: 'published', publishedLessons: 1 } });
    expect(pub.body.publishedAt).toBeTruthy();
    // a published lesson stays publishable: removing what it needs is refused
    const yt = pub.body.units[0].lessons.find((l: { kind: string }) => l.kind === 'youtube');
    await h!.call('POST', `/api/learning/lessons/${yt.id}/publish`, { token: as(world.users.teacher) });
    const ytDto = (await h!.call('GET', `/api/learning/lessons/${yt.id}`, { token: as(world.users.teacher) })).body;
    expect(await h!.call('PATCH', `/api/learning/lessons/${yt.id}`, { token: as(world.users.teacher), body: { rowVersion: ytDto.rowVersion, youtubeId: null } }))
      .toMatchObject({ status: 422, code: 'learn_publish_blocked' });
    // an image deleted since the save makes the course's content invalid for the next publish (the file is in use: refused)
    const used = Object.keys((await h!.call('GET', `/api/learning/lessons/${textLesson}`, { token: as(world.users.teacher) })).body.docMedia)[0];
    expect(await h!.call('DELETE', `/api/learning/media/${used}`, { token: as(world.users.owner) })).toMatchObject({ status: 409, code: 'learn_media_in_use' });
    // unpublish, archive
    expect((await h!.call('POST', `/api/learning/courses/${course}/unpublish`, { token: as(world.users.teacher) })).body.status).toBe('draft');
    expect((await h!.call('DELETE', `/api/learning/courses/${other.body.id}`, { token: as(world.users.teacher) })).status).toBe(204);
    expect((await h!.call('GET', '/api/learning/courses', { token: as(world.users.teacher) })).body.some((x: { id: number }) => x.id === other.body.id)).toBe(false);
    expect((await h!.call('GET', '/api/learning/courses?status=archived', { token: as(world.users.teacher) })).body.map((x: { id: number }) => x.id)).toContain(other.body.id);
  });
});
