/**
 * L-A4 — the learner API over HTTP on the learning world (real app, real resolver; docs/PHASE9-LMS-PLAN.md §3.4, §4.4,
 * §12.2): OFF everywhere while learning is closed; the learning addendum (me / notice before it, 403 after); the scopes
 * (a student outside learnerIds 404 on every route, the summary is the FOLLOW scope); the catalog (mine / locked /
 * hidden, progress, resume, the cover); the outline's states and the gates of §3.4 (published, access, a free preview,
 * release dates, drip, sequential, unit-level access → 404 / 403 / 423 with their details); the lesson view (body,
 * YouTube, PDF availability, prev / next) and `docMedia` (live images of the center only); the PDF link through
 * L-A3's LEARNING_STORE (p9-int: the real store — a ready PDF's link opens its bytes; a file not ready → 409); the progress buffer (204 with nothing written, coalesced, ONE statement per center at the
 * flush, the multirange union, completion by `completed` or the watched share, a failed flush keeps its entries, drain);
 * the access-log rows (`learn`; never one per progress report); read_only keeps learners writing. BOTH walkers —
 * forbiddenPortalKeys and forbiddenLearnKeys — run over every answer.
 */
import { addCourse, addRule, addStudent, codeIdentity, enroll, listLearning, openLearningWorld, phoneIdentity, platformDb, setLearningEnabled, sql, type CourseSeed } from './access-world.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  LEARNING_PRIVACY_NOTICE, LEARN_PATHS, forbiddenLearnKeys, forbiddenPortalKeys, type LearnCourseView, type LearnCoursesResponse, type LearnLessonView, type LearnMe,
  type LearnSummary,
} from '@ecms/shared';
import { TenantResolver } from '../../src/core/tenancy/tenant-resolver.service.js';
import { CourseAccessService } from '../../src/learning/access/course-access.service.js';
import { learnPdf } from '../../src/learning/learner/learner.service.js';
import { contentDisposition } from '../../src/learning/media/media.service.js';
import { LocalLearnStore, setLearnStoreForTests } from '../../src/core/storage/learn-store.js';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { flushStatement, mergeRanges, multirangeLiteral, progressBuffer } from '../../src/learning/learner/progress-buffer.js';

const w = await openLearningWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const GUARDIAN = '+201000000601';
let sid = 0;
let other = 0;
let codeTok = '';
let guardianTok = '';
let main: CourseSeed;
let lockedCourse: CourseSeed;
let hidden: CourseSeed;
let imageId = 0;
const tomorrow = () => new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);

/** Both walkers over an answer: [] each. */
function clean(body: unknown, phase: 'learn' | 'result' = 'learn'): void {
  expect(forbiddenPortalKeys(body)).toEqual([]);
  expect(forbiddenLearnKeys(body, phase)).toEqual([]);
}

const doc = (content: unknown[]) => ({ type: 'doc', schemaVersion: 1, content });
const L = (ar: string) => ({ ar, en: ar });

beforeAll(async () => {
  if (!w.up) return;
  const c = w.c1;
  sid = await addStudent(c, { name: 'ليلى مراد', guardianPhone: GUARDIAN });
  await enroll(c, sid, c.seeds.groups.a1);
  other = await addStudent(c, { name: 'طالب آخر' });
  // an image of the center for the description and a cover
  imageId = ((await c.db.execute(sql`insert into lrn_media (kind, status, title, sha256, variants)
    values ('image', 'ready', 'شكل', 'aa11', ${JSON.stringify([{ w: 640, path: '/files/t1/lrn/aa/aa11-640.webp', bytes: 10, sha256: 'x' }, { w: 1280, path: '/files/t1/lrn/aa/aa11-1280.webp', bytes: 20, sha256: 'y' }])}::jsonb)
    returning id`)).rows[0] as { id: number }).id;
  const deletedImage = ((await c.db.execute(sql`insert into lrn_media (kind, status, title, sha256, variants, deleted_at)
    values ('image', 'deleted', 'محذوف', 'bb22', '[{"w":640,"path":"/files/t1/lrn/bb/bb22-640.webp"}]'::jsonb, now()) returning id`)).rows[0] as { id: number }).id;
  main = await addCourse(c, { units: 2, lessonsPerUnit: 3 });
  await c.db.execute(sql`update lrn_courses set cover_media_id = ${imageId},
    description = ${JSON.stringify(doc([{ type: 'paragraph', content: [{ type: 'text', text: 'وصف' }] },
      { type: 'image', attrs: { mediaId: imageId, alt: 'شكل', width: 'auto' } }, { type: 'image', attrs: { mediaId: deletedImage, alt: 'محذوف', width: 'auto' } },
      { type: 'image', attrs: { mediaId: 999_999, alt: 'غير موجود', width: 'auto' } }]))}::jsonb where id = ${main.id}`);
  await addRule(c, main.id, { kind: 'group', group_id: c.seeds.groups.a1 });
  lockedCourse = await addCourse(c, { units: 1, lessonsPerUnit: 2, visibility: 'public' });
  hidden = await addCourse(c, { visibility: 'hidden' });
  const code = await codeIdentity(c, sid);
  codeTok = await w.portal(code);
  guardianTok = await w.portal(await phoneIdentity(c, GUARDIAN));
});

const get = <T>(path: string, token = codeTok) => w.call<T & { code?: string; details?: Record<string, unknown> }>('GET', path, { token });
const post = <T>(path: string, body: unknown, token = codeTok) => w.call<T & { code?: string }>('POST', path, { token, body });
const S = () => LEARN_PATHS.student(sid);

describe.skipIf(!w.up)('OFF, the addendum and the scopes', () => {
  it('learning closed: every learner route 404 learn_disabled (the other center never had it)', async () => {
    await setLearningEnabled(w.c1, false);
    // the guardian still follows (the portal answers), «التعلّم» does not; the code identity studies nobody now: the portal's 401
    for (const p of [LEARN_PATHS.me, S().courses, S().course(main.id), S().lesson(main.lessons[0]![0]!), S().pdf(main.lessons[0]![0]!), S().summary]) {
      expect((await get(p, guardianTok)).body, p).toMatchObject({ code: 'learn_disabled' });
      expect((await get(p)).body, p).toMatchObject({ code: 'portal_no_access' });
    }
    expect((await post(S().progress(main.lessons[0]![0]!), { position: 0, watched: [] }, guardianTok)).body).toMatchObject({ code: 'learn_disabled' });
    expect((await post(LEARN_PATHS.notice, { version: 1 }, guardianTok)).body).toMatchObject({ code: 'learn_disabled' });
    await setLearningEnabled(w.c1, true);
    await listLearning([]);
    expect((await get(LEARN_PATHS.me, guardianTok)).body).toMatchObject({ code: 'learn_disabled' });
    await listLearning([w.c1.tenant.id]);
  });

  it('me and notice before the addendum; everything else 403 learn_notice_required until it is accepted', async () => {
    const fresh = await addStudent(w.c1);
    const id = await codeIdentity(w.c1, fresh, { learningNotice: false });
    const tok = await w.portal(id);
    const me = await get<LearnMe>(LEARN_PATHS.me, tok);
    expect(me.status).toBe(200);
    expect(me.body).toEqual({ learners: [{ id: fresh, code: expect.any(String), name: expect.any(String), grade: 'الصف الأول الثانوي' }], followed: 0, notice: { required: LEARNING_PRIVACY_NOTICE.version, accepted: null }, codeIdentity: true });
    clean(me.body);
    expect((await get(LEARN_PATHS.student(fresh).courses, tok)).body).toMatchObject({ code: 'learn_notice_required' });
    expect((await post(LEARN_PATHS.notice, { version: LEARNING_PRIVACY_NOTICE.version + 1 }, tok)).body).toMatchObject({ code: 'learn_notice_outdated', details: { current: LEARNING_PRIVACY_NOTICE.version } });
    expect((await post(LEARN_PATHS.notice, { version: 'x' }, tok)).body).toMatchObject({ code: 'validation' });
    const ok = await post<LearnMe>(LEARN_PATHS.notice, { version: LEARNING_PRIVACY_NOTICE.version }, tok);
    expect(ok.status).toBe(200);
    expect(ok.body.notice).toEqual({ required: LEARNING_PRIVACY_NOTICE.version, accepted: LEARNING_PRIVACY_NOTICE.version });
    const at = ((await w.c1.db.execute(sql`select learning_notice_at as at from portal_identities where id = ${id}`)).rows[0] as { at: unknown }).at;
    expect(at).not.toBeNull();
    expect((await get(LEARN_PATHS.student(fresh).courses, tok)).status).toBe(200);
  });

  it('the scopes: a student outside learnerIds is 404 everywhere; the summary is the FOLLOW scope', async () => {
    for (const p of [LEARN_PATHS.student(other).courses, LEARN_PATHS.student(other).course(main.id), LEARN_PATHS.student(other).lesson(main.lessons[0]![0]!),
      LEARN_PATHS.student(other).pdf(main.lessons[0]![0]!), LEARN_PATHS.student(999_999).courses]) {
      expect((await get(p)).body, p).toMatchObject({ code: 'portal_student_not_found' });
    }
    expect((await post(LEARN_PATHS.student(other).progress(main.lessons[0]![0]!), { position: 0, watched: [] })).body).toMatchObject({ code: 'portal_student_not_found' });
    // the code identity studies, it does not follow: no summary; the guardian follows, it does not study
    expect((await get(S().summary)).body).toMatchObject({ code: 'portal_student_not_found' });
    expect((await get(S().courses, guardianTok)).body).toMatchObject({ code: 'portal_student_not_found' });
    expect((await get(S().summary, guardianTok)).status).toBe(200);
    // guardians_can_study: the guardian studies too
    await w.c1.db.execute(sql`update lrn_settings set guardians_can_study = true where id = 1`);
    expect((await get(S().courses, guardianTok)).status).toBe(200);
    await w.c1.db.execute(sql`update lrn_settings set guardians_can_study = false where id = 1`);
    const me = await get<LearnMe>(LEARN_PATHS.me, guardianTok);
    expect(me.body).toMatchObject({ learners: [], followed: 1, codeIdentity: false });
  });
});

describe.skipIf(!w.up)('the catalog, the outline and the gates', () => {
  it('courses: mine (access), locked (visible), never a hidden one without access; the cover, the teacher, progress', async () => {
    const r = await get<LearnCoursesResponse>(S().courses);
    expect(r.status).toBe(200);
    clean(r.body);
    expect(r.body.mine.map((c) => c.id)).toEqual([main.id]);
    expect(r.body.mine[0]).toMatchObject({ access: 'open', lessons: 6, progressPct: 0, coverUrl: '/files/t1/lrn/aa/aa11-640.webp', teacherName: { ar: 'أحمد سالم', en: 'Ahmed Salem' } });
    expect(r.body.locked.map((c) => c.id)).toContain(lockedCourse.id);
    expect(r.body.locked.every((c) => c.access === 'locked' && c.progressPct === 0)).toBe(true);
    expect([...r.body.mine, ...r.body.locked].map((c) => c.id)).not.toContain(hidden.id);
    expect(r.body.resume).toBeNull();
    expect(r.body.upcomingQuizzes).toEqual([]);
  });

  it('the course view: the outline, its states and docMedia (live images only); a hidden course without access 404; a draft 404', async () => {
    const r = await get<LearnCourseView>(S().course(main.id));
    expect(r.status).toBe(200);
    clean(r.body);
    expect(r.body.course).toMatchObject({ id: main.id, teacherName: { ar: 'أحمد سالم', en: 'Ahmed Salem' }, coverUrl: '/files/t1/lrn/aa/aa11-640.webp' });
    expect(r.body.docMedia).toEqual({ [imageId]: [{ w: 640, path: '/files/t1/lrn/aa/aa11-640.webp' }, { w: 1280, path: '/files/t1/lrn/aa/aa11-1280.webp' }] });
    expect(r.body.units.map((u) => u.lessons.map((l) => l.state))).toEqual([['open', 'open', 'open'], ['open', 'open', 'open']]);
    expect(r.body.nextLessonId).toBe(main.lessons[0]![0]);
    // a locked (visible) course shows its outline: every lesson locked
    const locked = await get<LearnCourseView>(S().course(lockedCourse.id));
    expect(locked.body.units.flatMap((u) => u.lessons.map((l) => l.state))).toEqual(['locked', 'locked']);
    expect(locked.body.nextLessonId).toBeNull();
    expect((await get(S().course(hidden.id))).body).toMatchObject({ code: 'learn_not_found' });
    const draft = await addCourse(w.c1, { status: 'draft' });
    await addRule(w.c1, draft.id, { kind: 'all_students' });
    expect((await get(S().course(draft.id))).body).toMatchObject({ code: 'learn_not_found' });
    expect((await get(S().course(999_999))).body).toMatchObject({ code: 'learn_not_found' });
  });

  it('«الصورة الشخصية»: the course card and header carry the teacher\'s photo only with the portal consent', async () => {
    const photo = `/files/t1/u/ef/${'ef'.repeat(32)}-256.webp`;
    const teacherId = ((await w.c1.db.execute(sql`select teacher_id as id from lrn_courses where id = ${main.id}`)).rows[0] as { id: number }).id;
    const uid = ((await w.c1.db.execute(sql`insert into users (name, login, password_hash, teacher_id, avatar_path)
      values ('أحمد سالم', ${`lrn-teacher-${Date.now()}`}, 'x', ${teacherId}, ${photo}) returning id`)).rows[0] as { id: number }).id;
    try {
      const avatars = async () => [
        (await get<LearnCoursesResponse>(S().courses)).body.mine.find((c) => c.id === main.id)!.teacherAvatar,
        (await get<LearnCourseView>(S().course(main.id))).body.course.teacherAvatar,
      ];
      expect(await avatars()).toEqual([null, null]);
      await w.c1.db.execute(sql`update users set avatar_portal_consent_at = now(), avatar_portal_consent_by = ${uid} where id = ${uid}`);
      expect(await avatars()).toEqual([photo, photo]);
      clean((await get<LearnCourseView>(S().course(main.id))).body);
    } finally {
      await w.c1.db.execute(sql`delete from users where id = ${uid}`);
    }
  });

  it('the gates of §3.4: published, access, a free preview, release dates, drip, sequential, unit-level access', async () => {
    const [u1, u2] = main.lessons as [number[], number[]];
    // an unpublished lesson is not there
    await w.c1.db.execute(sql`update lrn_lessons set status = 'draft' where id = ${u2[2]}`);
    expect((await get(S().lesson(u2[2]!))).body).toMatchObject({ code: 'learn_not_found' });
    await w.c1.db.execute(sql`update lrn_lessons set status = 'published' where id = ${u2[2]}`);
    // no access: 403, but a free preview opens (YouTube / text only)
    const [lk] = lockedCourse.lessons[0]!;
    expect((await get(S().lesson(lk!))).body).toMatchObject({ code: 'learn_no_access' });
    await w.c1.db.execute(sql`update lrn_lessons set free_preview = true where id = ${lk}`);
    const preview = await get<LearnLessonView>(S().lesson(lk!));
    expect(preview.status).toBe(200);
    expect((await get<LearnCourseView>(S().course(lockedCourse.id))).body.units[0]!.lessons.map((l) => [l.state, l.freePreview])).toEqual([['open', true], ['locked', false]]);
    // a hidden course says nothing about its lessons
    expect((await get(S().lesson(hidden.lessons[0]![0]!))).body).toMatchObject({ code: 'learn_not_found' });
    // the unit released tomorrow: 423 {opensAt}; the lesson's own release likewise
    await w.c1.db.execute(sql`update lrn_units set release = ${JSON.stringify({ type: 'date', at: tomorrow() })}::jsonb where id = ${main.units[1]}`);
    const locked = await get(S().lesson(u2[0]!));
    expect(locked).toMatchObject({ status: 423, body: { code: 'learn_lesson_locked', details: { opensAt: tomorrow() } } });
    expect((await get<LearnCourseView>(S().course(main.id))).body.units[1]!.lessons.map((l) => [l.state, l.lock, l.opensAt])).toEqual([
      ['locked', 'date', tomorrow()], ['locked', 'date', tomorrow()], ['locked', 'date', tomorrow()],
    ]);
    await w.c1.db.execute(sql`update lrn_units set release = '{"type":"date","at":"2026-01-01"}'::jsonb where id = ${main.units[1]}`);
    await w.c1.db.execute(sql`update lrn_lessons set release = ${JSON.stringify({ type: 'drip', days: 3 })}::jsonb where id = ${u2[1]}`);
    expect((await get(S().lesson(u2[1]!))).body).toMatchObject({ code: 'learn_lesson_locked', details: { opensAt: expect.any(String) } });
    await w.c1.db.execute(sql`update lrn_progress set first_at = now() - interval '4 days' where student_id = ${sid}`);
    await w.c1.db.execute(sql`insert into lrn_progress (student_id, lesson_id, course_id, first_at, last_at) values (${sid}, ${u1[1]}, ${main.id}, now() - interval '4 days', now() - interval '4 days') on conflict do nothing`);
    expect((await get(S().lesson(u2[1]!))).status).toBe(200);
    await w.c1.db.execute(sql`update lrn_lessons set release = '{"type":"session","lessonNo":3}'::jsonb where id = ${u2[1]}`);
    expect((await get(S().lesson(u2[1]!))).body).toMatchObject({ code: 'learn_lesson_locked', details: { lock: 'session' } });
    await w.c1.db.execute(sql`update lrn_lessons set release = '{"type":"now"}'::jsonb where id = ${u2[1]}`);
    // sequential: the previous published lesson first (423 {after}); done ones stay open
    await w.c1.db.execute(sql`update lrn_courses set settings = '{"sequential": true}'::jsonb where id = ${main.id}`);
    expect((await get(S().lesson(u1[1]!))).body).toMatchObject({ code: 'learn_lesson_locked', details: { after: u1[0] } });
    await w.c1.db.execute(sql`insert into lrn_progress (student_id, lesson_id, course_id, status, completed_at) values (${sid}, ${u1[0]}, ${main.id}, 'completed', now())`);
    expect((await get(S().lesson(u1[0]!))).status).toBe(200);
    expect((await get(S().lesson(u1[1]!))).status).toBe(200);
    expect((await get(S().lesson(u1[2]!))).body).toMatchObject({ code: 'learn_lesson_locked', details: { after: u1[1] } });
    const states = (await get<LearnCourseView>(S().course(main.id))).body.units.flatMap((u) => u.lessons.map((l) => `${l.state}:${l.lock ?? ''}`));
    expect(states).toEqual(['done:', 'open:', 'locked:sequential', 'locked:sequential', 'locked:sequential', 'locked:sequential']);
    await w.c1.db.execute(sql`update lrn_courses set settings = '{}'::jsonb where id = ${main.id}`);
    await w.c1.db.execute(sql`delete from lrn_progress where student_id = ${sid}`);
    // unit-level access only: the other unit's lessons are locked (403)
    const unitCourse = await addCourse(w.c1, { units: 2 });
    await addRule(w.c1, unitCourse.id, { kind: 'all_students', unit_id: unitCourse.units[0] });
    expect((await get(S().lesson(unitCourse.lessons[0]![0]!))).status).toBe(200);
    expect((await get(S().lesson(unitCourse.lessons[1]![0]!))).body).toMatchObject({ code: 'learn_no_access' });
    expect((await get<LearnCourseView>(S().course(unitCourse.id))).body.units.map((u) => u.lessons[0]!.state)).toEqual(['open', 'locked']);
  });

  it('the lesson view: body (or notes) with docMedia, YouTube, PDF availability, quiz id, prev / next; the walkers', async () => {
    const [u1] = main.lessons as [number[]];
    await w.c1.db.execute(sql`update lrn_lessons set body = ${JSON.stringify(doc([{ type: 'image', attrs: { mediaId: imageId, alt: 'شكل', width: 'auto' } }]))}::jsonb where id = ${u1[0]}`);
    const text = await get<LearnLessonView>(S().lesson(u1[0]!));
    expect(text.status).toBe(200);
    clean(text.body);
    expect(text.body).toMatchObject({ kind: 'text', youtubeId: null, pdf: null, quizId: null, video: null, prevLessonId: null, nextLessonId: u1[1], progress: { status: 'none', positionSec: 0, completedAt: null } });
    expect(Object.keys(text.body.docMedia)).toEqual([String(imageId)]);
    await w.c1.db.execute(sql`update lrn_lessons set kind = 'youtube', youtube_id = 'dQw4w9WgXcQ', duration_sec = 100 where id = ${u1[1]}`);
    const yt = await get<LearnLessonView>(S().lesson(u1[1]!));
    expect(yt.body).toMatchObject({ kind: 'youtube', youtubeId: 'dQw4w9WgXcQ', prevLessonId: u1[0], nextLessonId: u1[2], docMedia: {} });
    clean(yt.body);
    const pdfMedia = ((await w.c1.db.execute(sql`insert into lrn_media (kind, status, title, src_key, stored_bytes) values ('pdf', 'ready', 'مذكرة', ${`doc/t${w.c1.tenant.id}/1/x.pdf`}, 100) returning id`)).rows[0] as { id: number }).id;
    await w.c1.db.execute(sql`update lrn_lessons set kind = 'pdf', media_id = ${pdfMedia}, allow_download = true where id = ${u1[2]}`);
    const pdf = await get<LearnLessonView>(S().lesson(u1[2]!));
    expect(pdf.body).toMatchObject({ kind: 'pdf', pdf: { download: true } });
    clean(pdf.body);
    expect(JSON.stringify(pdf.body)).not.toContain('doc/t');
    // p9-int: L-A3's LEARNING_STORE is injected — through the API a READY PDF's link works (here the local store: its
    // HMAC'd URL, which A3's /api/public/learn-files route serves with the lesson's disposition), never learn_media_not_ready
    const dir = await mkdtemp(join(tmpdir(), 'lrn-a4-pdf-'));
    setLearnStoreForTests(new LocalLearnStore(() => dir));
    try {
      const key = `doc/t${w.c1.tenant.id}/1/x.pdf`;
      await mkdir(join(dir, `doc/t${w.c1.tenant.id}/1`), { recursive: true });
      await writeFile(join(dir, key), '%PDF-1.7 a4');
      const api = await get<{ url: string; expiresAt: string; disposition: string }>(S().pdf(u1[2]!));
      expect(api.status).toBe(200);
      clean(api.body);
      expect(api.body.url).toMatch(/^\/api\/public\/learn-files\/[\w.-]+$/);
      expect(api.body.disposition).toBe('attachment');
      expect(JSON.stringify(api.body)).not.toContain('doc/t');
      const file = await w.call('GET', api.body.url, { ecms: false });
      expect(file.status).toBe(200);
      expect(file.text).toBe('%PDF-1.7 a4');
      expect(file.headers['content-type']).toBe('application/pdf');
      expect(file.headers['content-disposition']).toBe(contentDisposition('attachment', 'مذكرة'));
      // a file that is not ready (an upload in progress) is still 409 learn_media_not_ready
      await w.c1.db.execute(sql`update lrn_media set status = 'uploading' where id = ${pdfMedia}`);
      expect((await get(S().pdf(u1[2]!))).body).toMatchObject({ code: 'learn_media_not_ready' });
      await w.c1.db.execute(sql`update lrn_media set status = 'ready' where id = ${pdfMedia}`);
    } finally {
      setLearnStoreForTests(null);
      await rm(dir, { recursive: true, force: true });
    }
    // the link's builder is L-A3's pdfLink (one Content-Disposition rule), on the store it is given: a 5-minute GET
    const calls: unknown[] = [];
    const store = { presignGet: async (key: string, ttl: number, o?: unknown) => { calls.push([key, ttl, o]); return `https://bucket.example/${key}?sig=1`; } } as never;
    const link = await learnPdf(w.c1.db, w.c1.tenant.dbName, sid, u1[2]!, new CourseAccessService(), store);
    expect(link).toMatchObject({ url: `https://bucket.example/doc/t${w.c1.tenant.id}/1/x.pdf?sig=1`, disposition: 'attachment' });
    expect(new Date(link.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(300_000);
    expect(calls).toEqual([[`doc/t${w.c1.tenant.id}/1/x.pdf`, 300, { disposition: contentDisposition('attachment', 'مذكرة'), contentType: 'application/pdf' }]]);
    clean(link);
    await expect(learnPdf(w.c1.db, w.c1.tenant.dbName, sid, u1[0]!, new CourseAccessService(), store)).rejects.toMatchObject({ response: { code: 'learn_not_found' } });
    // a PDF lesson's link through the API is gated like the lesson (another student 404)
    expect((await get(LEARN_PATHS.student(other).pdf(u1[2]!))).body).toMatchObject({ code: 'portal_student_not_found' });
  });
});

describe.skipIf(!w.up)('progress: the coalesced buffer', () => {
  it('204 with nothing written; coalesced; ONE statement per center at the flush; the multirange union; completion', async () => {
    const [u1] = main.lessons as [number[]];
    const yt = u1[1]!;
    const text = u1[0]!;
    await w.c1.db.execute(sql`delete from lrn_progress where student_id = ${sid}`);
    const logBefore = Number(((await w.c1.db.execute(sql`select count(*)::int as n from portal_access_log where route_key = 'learn'`)).rows[0] as { n: number }).n);
    for (const body of [{ position: 10, watched: [[0, 10]] }, { position: 30, watched: [[5, 30]] }, { position: 70, watched: [[50, 70]] }]) {
      expect((await post(S().progress(yt), body)).status).toBe(204);
    }
    expect((await post(S().progress(text), { position: 0, watched: [], completed: true })).status).toBe(204);
    expect(Number(((await w.c1.db.execute(sql`select count(*)::int as n from lrn_progress where student_id = ${sid}`)).rows[0] as { n: number }).n)).toBe(0);
    expect(progressBuffer.pendingFor(w.c1.tenant.dbName, sid, yt)).toMatchObject({ position: 70, watched: [[0, 30], [50, 70]], completed: false });
    // the reads show what is pending
    expect((await get<LearnLessonView>(S().lesson(yt))).body.progress).toEqual({ status: 'started', positionSec: 70, completedAt: null });
    expect((await get<LearnCourseView>(S().course(main.id))).body.units[0]!.lessons[0]!.state).toBe('done');
    // no access-log row per progress report (the two reads above wrote two)
    expect(Number(((await w.c1.db.execute(sql`select count(*)::int as n from portal_access_log where route_key = 'learn'`)).rows[0] as { n: number }).n)).toBe(logBefore + 2);
    expect(await progressBuffer.flushCenter(w.c1.tenant.dbName)).toBe(2);
    expect(progressBuffer.pendingFor(w.c1.tenant.dbName, sid, yt)).toBeNull();
    const row = async (lesson: number) => (await w.c1.db.execute(sql`select status, position_sec as pos, watched::text as watched, watched_sec as sec, completed_at is not null as done from lrn_progress where student_id = ${sid} and lesson_id = ${lesson}`)).rows[0];
    expect(await row(yt)).toEqual({ status: 'started', pos: 70, watched: '{[0,30),[50,70)}', sec: 50, done: false });
    expect(await row(text)).toMatchObject({ status: 'completed', done: true });
    // the next flush merges with the stored row (multirange union) and completes past the share (90 % of 100 s)
    await post(S().progress(yt), { position: 95, watched: [[25, 95]] });
    await progressBuffer.flushAll();
    expect(await row(yt)).toEqual({ status: 'completed', pos: 95, watched: '{[0,95)}', sec: 95, done: true });
    // the course's own share wins over the center's
    await w.c1.db.execute(sql`update lrn_courses set settings = '{"completionPct": 50}'::jsonb where id = ${main.id}`);
    await w.c1.db.execute(sql`delete from lrn_progress where student_id = ${sid} and lesson_id = ${yt}`);
    await post(S().progress(yt), { position: 60, watched: [[0, 55]] });
    await progressBuffer.flushAll();
    expect(await row(yt)).toMatchObject({ status: 'completed', sec: 55 });
    await w.c1.db.execute(sql`update lrn_courses set settings = '{}'::jsonb where id = ${main.id}`);
    // a completed lesson stays completed (completed_at kept)
    const doneAt = (await w.c1.db.execute(sql`select completed_at as at from lrn_progress where student_id = ${sid} and lesson_id = ${text}`)).rows[0];
    await post(S().progress(text), { position: 0, watched: [] });
    await progressBuffer.flushAll();
    expect((await w.c1.db.execute(sql`select status, completed_at as at from lrn_progress where student_id = ${sid} and lesson_id = ${text}`)).rows[0]).toEqual({ status: 'completed', ...(doneAt as object) });
    const resume = await get<LearnCoursesResponse>(S().courses);
    expect(resume.body.mine[0]!.progressPct).toBeGreaterThan(0);
  });

  it('checked: the body (422), a quiz / video lesson (404), a locked lesson (423); read_only keeps learners writing', async () => {
    const [u1, u2] = main.lessons as [number[], number[]];
    for (const bad of [{ position: -1, watched: [] }, { position: 0, watched: [[10, 5]] }, { position: 90_000, watched: [] }, { position: 0, watched: [], x: 1 }, { watched: [] }]) {
      expect((await post(S().progress(u1[0]!), bad)).body, JSON.stringify(bad)).toMatchObject({ code: 'validation' });
    }
    await w.c1.db.execute(sql`update lrn_lessons set kind = 'video', media_id = null, status = 'draft' where id = ${u2[0]}`);
    await w.c1.db.execute(sql`update lrn_units set release = ${JSON.stringify({ type: 'date', at: tomorrow() })}::jsonb where id = ${main.units[1]}`);
    expect((await post(S().progress(u2[1]!), { position: 1, watched: [] })).body).toMatchObject({ code: 'learn_lesson_locked' });
    await w.c1.db.execute(sql`update lrn_units set release = '{"type":"now"}'::jsonb where id = ${main.units[1]}`);
    const quizCourse = await addCourse(w.c1);
    await addRule(w.c1, quizCourse.id, { kind: 'all_students' });
    const quiz = ((await w.c1.db.execute(sql`insert into lrn_quizzes (course_id, title, status) values (${quizCourse.id}, '{"ar":"اختبار","en":"Quiz"}'::jsonb, 'published') returning id`)).rows[0] as { id: number }).id;
    await w.c1.db.execute(sql`update lrn_lessons set kind = 'quiz', quiz_id = ${quiz}, body = null where id = ${quizCourse.lessons[0]![0]}`);
    expect((await get<LearnLessonView>(S().lesson(quizCourse.lessons[0]![0]!))).body).toMatchObject({ kind: 'quiz', quizId: quiz });
    expect((await post(S().progress(quizCourse.lessons[0]![0]!), { position: 0, watched: [] })).body).toMatchObject({ code: 'learn_not_found' });
    // read_only: learners keep writing (D17)
    const resolver = w.app.get(TenantResolver);
    await platformDb().execute(sql`update tenants set access = 'read_only' where id = ${w.c1.tenant.id}`);
    resolver.invalidateTenant(w.c1.tenant.id);
    try {
      expect((await post(S().progress(u1[0]!), { position: 0, watched: [], completed: true })).status).toBe(204);
      expect((await post(LEARN_PATHS.notice, { version: LEARNING_PRIVACY_NOTICE.version })).status).toBe(200);
    } finally {
      await platformDb().execute(sql`update tenants set access = 'full' where id = ${w.c1.tenant.id}`);
      resolver.invalidateTenant(w.c1.tenant.id);
    }
    await progressBuffer.flushAll();
  });

  it('a failed flush keeps its entries (merged with newer reports); drain writes everything; the statement is one per batch', async () => {
    const [u1] = main.lessons as [number[]];
    await w.c1.db.execute(sql`delete from lrn_progress where student_id = ${sid}`);
    progressBuffer.add(w.c1.tenant.dbName, sid, u1[0]!, main.id, { position: 5, watched: [[0, 5]], completed: false });
    const broken = { execute: async () => { throw new Error('db down'); } } as never;
    await expect(progressBuffer.flushCenter(w.c1.tenant.dbName, broken)).rejects.toThrow('db down');
    progressBuffer.add(w.c1.tenant.dbName, sid, u1[0]!, main.id, { position: 9, watched: [[7, 9]], completed: false });
    expect(progressBuffer.pendingFor(w.c1.tenant.dbName, sid, u1[0]!)).toMatchObject({ position: 9, watched: [[0, 5], [7, 9]] });
    // one statement per batch, whatever the number of entries
    let statements = 0;
    const counting = { execute: async (q: unknown) => { statements++; return w.c1.db.execute(q as never); } } as never;
    progressBuffer.add(w.c1.tenant.dbName, other, u1[0]!, main.id, { position: 1, watched: [[0, 1]], completed: false });
    expect(await progressBuffer.flushCenter(w.c1.tenant.dbName, counting)).toBe(2);
    expect(statements).toBe(1);
    expect((await w.c1.db.execute(sql`select watched::text as w from lrn_progress where student_id = ${sid} and lesson_id = ${u1[0]}`)).rows[0]).toEqual({ w: '{[0,5),[7,9)}' });
    progressBuffer.add(w.c1.tenant.dbName, sid, u1[1]!, main.id, { position: 3, watched: [[0, 3]], completed: false });
    expect(progressBuffer.size()).toBe(1);
    await progressBuffer.drain();
    expect(progressBuffer.size()).toBe(0);
    expect(Number(((await w.c1.db.execute(sql`select count(*)::int as n from lrn_progress where student_id = ${sid}`)).rows[0] as { n: number }).n)).toBe(2);
    // the helpers
    expect(mergeRanges([[5, 9], [0, 3], [3, 4], [8, 12], [20, 20]])).toEqual([[0, 4], [5, 12]]);
    expect(multirangeLiteral([[0, 3], [2, 5]])).toBe('{[0,5)}');
    expect(multirangeLiteral([])).toBe('{}');
    expect(flushStatement([{ studentId: 1, lessonId: 2, courseId: 3, position: 4, watched: [[0, 1]], completed: false, firstAt: new Date(), lastAt: new Date() }]).queryChunks.length).toBeGreaterThan(0);
  });
});

describe.skipIf(!w.up)('the guardian\'s summary (follow scope)', () => {
  it('courses with progress and last activity, quiz results as the review mode shows them; an access-log row', async () => {
    const quiz = ((await w.c1.db.execute(sql`insert into lrn_quizzes (course_id, title, status) values (${main.id}, '{"ar":"اختبار الوحدة","en":"Unit quiz"}'::jsonb, 'published') returning id`)).rows[0] as { id: number }).id;
    const pubScore = ((await w.c1.db.execute(sql`insert into lrn_quiz_publications (quiz_id, version_no, items, total_points, settings) values (${quiz}, 1, '[]'::jsonb, 10, '{"review":"score"}'::jsonb) returning id`)).rows[0] as { id: number }).id;
    const pubNone = ((await w.c1.db.execute(sql`insert into lrn_quiz_publications (quiz_id, version_no, items, total_points, settings) values (${quiz}, 2, '[]'::jsonb, 10, '{"review":"none"}'::jsonb) returning id`)).rows[0] as { id: number }).id;
    await w.c1.db.execute(sql`insert into lrn_attempts (quiz_id, publication_id, student_id, attempt_no, seed, layout, status, submitted_at, score, max_score) values
      (${quiz}, ${pubScore}, ${sid}, 1, 1, '[]'::jsonb, 'submitted', now() - interval '1 hour', 7, 10),
      (${quiz}, ${pubNone}, ${sid}, 2, 1, '[]'::jsonb, 'graded', now(), 9, 10),
      (${quiz}, ${pubScore}, ${sid}, 3, 1, '[]'::jsonb, 'in_progress', null, null, null)`);
    await w.c1.db.execute(sql`update lrn_progress set status = 'completed', completed_at = now() where student_id = ${sid} and lesson_id = ${main.lessons[0]![0]}`);
    const published = Number(((await w.c1.db.execute(sql`select count(*)::int as n from lrn_lessons where course_id = ${main.id} and status = 'published'`)).rows[0] as { n: number }).n);
    const before = Number(((await w.c1.db.execute(sql`select count(*)::int as n from portal_access_log where route_key = 'learn' and student_id = ${sid}`)).rows[0] as { n: number }).n);
    const r = await get<LearnSummary>(S().summary, guardianTok);
    expect(r.status).toBe(200);
    clean(r.body, 'result');
    expect(r.body.courses.find((c) => c.courseId === main.id)).toMatchObject({ lessons: published, completedLessons: 1, progressPct: Math.round(100 / published) });
    expect(r.body.quizzes).toEqual([
      { quizId: quiz, title: { ar: 'اختبار الوحدة', en: 'Unit quiz' }, submittedAt: expect.any(String) },
      { quizId: quiz, title: { ar: 'اختبار الوحدة', en: 'Unit quiz' }, submittedAt: expect.any(String), score: 7, maxScore: 10 },
    ]);
    expect(Number(((await w.c1.db.execute(sql`select count(*)::int as n from portal_access_log where route_key = 'learn' and student_id = ${sid}`)).rows[0] as { n: number }).n)).toBe(before + 1);
    // p9-int (item 21): the student's catalog lists a quiz only through a published quiz lesson it reaches (the attempt
    // routes' own rule) — a course-bound quiz alone is not listed
    const courses = await get<LearnCoursesResponse>(S().courses);
    expect(courses.body.upcomingQuizzes.map((q) => q.quizId)).not.toContain(quiz);
    clean(courses.body);
    await w.c1.db.execute(sql`update lrn_quizzes set publication_id = ${pubScore} where id = ${quiz}`);
    const lesson = ((await w.c1.db.execute(sql`insert into lrn_lessons (course_id, unit_id, kind, title, status, sort, quiz_id)
      values (${main.id}, ${main.units[0]}, 'quiz', '{"ar":"الاختبار","en":"Quiz"}'::jsonb, 'published', 99, ${quiz}) returning id`)).rows[0] as { id: number }).id;
    try {
      const listed = await get<LearnCoursesResponse>(S().courses);
      expect(listed.body.upcomingQuizzes).toContainEqual({ quizId: quiz, courseId: main.id, title: { ar: 'اختبار الوحدة', en: 'Unit quiz' }, availableUntil: null });
      clean(listed.body);
    } finally {
      await w.c1.db.execute(sql`delete from lrn_lessons where id = ${lesson}`);
    }
  });
});
