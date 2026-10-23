/**
 * Phase 9b (player-embeds) — lessons from other platforms over HTTP on the learning world (real app, real tenancy and
 * resolver; docs/CONTRACTS.md «Phase 9b — step 0», @ecms/shared learning/embed.ts):
 *  - OFF: `POST embeds/check` is 404 learn_disabled like every /api/learning/* route while the center is not listed;
 *  - the paste is parsed SERVER-side and only parseLrnEmbed()'s output is stored (an iframe code's other attributes and
 *    scripts never reach the row); refusals are 422 learn_embed_invalid {reason}; the platform's and the center's own
 *    hosts are refused (`blockedHosts`);
 *  - the kind: a YouTube video is kind `youtube` (corrected on create), any other platform `embed`; a patch of another
 *    platform's kind is refused (`unsupported`); P1's youtubeId patch resets the stored frame; null clears it;
 *  - publish: `embed_missing`, `embed_notice` → 409 learn_embed_notice_required until the owner accepts the processor
 *    addendum v2; a YouTube lesson publishes under v1; a course lists `embed_notice` among its checks;
 *  - the read side frames only canonical embeds (a tampered row reads `embed: null` and cannot be published);
 *  - the learner's lesson: `embed` for youtube (a P1 row → youtubeLrnEmbed) and embed lessons; both walkers clean;
 *  - the notices v2: an enabled center that accepted v1 stays enabled (settings: accepted 1 / current 2); a learner who
 *    accepted v1 gets 403 learn_notice_required until v2.
 */
import { addCourse, addRule, addStudent, codeIdentity, enroll, listLearning, openLearningWorld, platformDb, setLearningEnabled, sql, type CourseSeed } from './access-world.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  LEARNING_PATHS, LEARNING_PRIVACY_NOTICE, LEARNING_PROCESSOR_NOTICE, LEARNING_PROCESSOR_NOTICE_EMBEDS_VERSION, LEARN_PATHS, forbiddenLearnKeys, forbiddenPortalKeys,
  youtubeLrnEmbed, type LearnLessonView, type LearnMe, type LrnCourseDto, type LrnEmbed, type LrnEmbedCheckResponse, type LrnLessonDto, type LrnSettingsDto,
} from '@ecms/shared';
import { env } from '../../src/config/env.js';
import { tenantDomains } from '../../src/db/platform.schema.js';
import { ageEmbedHostsForTests, embedBlockedHosts, forgetEmbedHosts, parseEmbedInput, setEmbedDomainsReadForTests } from '../../src/learning/authoring/embeds.js';

const w = await openLearningWorld();
afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const CUSTOM = 'nour-academy.com';
const VIMEO = 'https://player.vimeo.com/video/123456789?dnt=1';
const YT = 'dQw4w9WgXcQ';
let course: CourseSeed;
let draftCourse: CourseSeed;
let sid = 0;
let learnerTok = '';

const L = (ar: string) => ({ ar, en: ar });
type Body = Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
const staff = async <T = Body>(method: string, path: string, body?: unknown, who: 'owner' | 'teacherA' | 'secretary' = 'owner') =>
  w.call<T & Body>(method, path, { token: await w.staff(who), body });
const lesson = async (id: number) => (await staff<LrnLessonDto>('GET', LEARNING_PATHS.lesson(id))).body;
const row = async (id: number) => (await w.c1.db.execute(sql`select kind, youtube_id as "youtubeId", embed, status from lrn_lessons where id = ${id}`)).rows[0] as {
  kind: string; youtubeId: string | null; embed: LrnEmbed | null; status: string;
};
const setProcessorNotice = (v: number) => w.c1.db.execute(sql`update lrn_settings set processor_notice_version = ${v}, processor_notice_accepted_at = now() where id = 1`);
const addLesson = (body: Record<string, unknown>, unitId = course.units[0]!) => staff<LrnLessonDto>('POST', LEARNING_PATHS.unitLessons(unitId), { title: L('درس من منصة أخرى'), ...body });

function clean(body: unknown): void {
  expect(forbiddenPortalKeys(body)).toEqual([]);
  expect(forbiddenLearnKeys(body, 'learn')).toEqual([]);
}

beforeAll(async () => {
  if (!w.up) return;
  const c = w.c1;
  // the center's own custom domain (a pending claim counts too)
  await platformDb().insert(tenantDomains).values({ tenantId: c.tenant.id, domain: CUSTOM, kind: 'custom', isPrimary: false });
  forgetEmbedHosts();
  course = await addCourse(c, { units: 1, lessonsPerUnit: 1 });
  draftCourse = await addCourse(c, { units: 1, lessonsPerUnit: 1, status: 'draft' });
  sid = await addStudent(c, { name: 'سارة يوسف' });
  await enroll(c, sid, c.seeds.groups.a1);
  await addRule(c, course.id, { kind: 'group', group_id: c.seeds.groups.a1 });
  learnerTok = await w.portal(await codeIdentity(c, sid));
});

describe.skipIf(!w.up)('OFF and the editor\'s check', () => {
  it('OFF: embeds/check answers 404 learn_disabled while the center is not listed (like every /api/learning/* route)', async () => {
    await listLearning([]);
    try {
      expect((await staff('POST', LEARNING_PATHS.embedCheck, { input: 'https://vimeo.com/123456789' })).body).toMatchObject({ code: 'learn_disabled' });
    } finally {
      await listLearning([w.c1.tenant.id]);
    }
  });

  it('embeds/check: the platform, the canonical frame and the kind — or why not (nothing saved)', async () => {
    const check = async (input: string, o: Record<string, unknown> = {}) => (await staff<LrnEmbedCheckResponse>('POST', LEARNING_PATHS.embedCheck, { input, ...o }, 'teacherA')).body;
    expect(await check('https://vimeo.com/123456789')).toEqual({ ok: true, kind: 'embed', reason: null, embed: { v: 1, provider: 'vimeo', src: VIMEO, title: null, aspect: '16:9' } });
    expect(await check(`https://youtu.be/${YT}?t=90`, { title: 'المحاضرة الأولى' })).toEqual({
      ok: true, kind: 'youtube', reason: null, embed: { v: 1, provider: 'youtube', src: `https://www.youtube-nocookie.com/embed/${YT}?start=90`, title: 'المحاضرة الأولى', aspect: '16:9' },
    });
    // an embed code: its iframe's src, title and size only — the handler, the script and every other attribute are dropped
    const code = '<iframe src="https://player.vimeo.com/video/76979871?h=8272103f6e" width="640" height="360" title="Lecture" onload="alert(1)" allow="camera"></iframe><script>alert(1)</script>';
    const fromCode = await check(code);
    expect(fromCode.embed).toEqual({ v: 1, provider: 'vimeo', src: 'https://player.vimeo.com/video/76979871?h=8272103f6e&dnt=1', title: 'Lecture', aspect: '16:9' });
    expect(JSON.stringify(fromCode)).not.toMatch(/onload|script|camera|</);
    // TikTok's embed code is a blockquote + a script: its video id only
    const tiktok = await check('<blockquote class="tiktok-embed" cite="https://www.tiktok.com/@user/video/7234567890123456789" data-video-id="7234567890123456789"><section></section></blockquote><script async src="https://www.tiktok.com/embed.js"></script>');
    expect(tiktok.embed).toEqual({ v: 1, provider: 'tiktok', src: 'https://www.tiktok.com/player/v1/7234567890123456789', title: null, aspect: '9:16' });
    expect((await check('https://media.school-videos.org/player?id=5')).embed).toMatchObject({ provider: 'generic', src: 'https://media.school-videos.org/player?id=5' });
    const refused: [string, string][] = [
      ['javascript:alert(1)', 'bad_scheme'], ['http://media.school-videos.org/v.html', 'not_https'], [`https://${CUSTOM}/lecture`, 'blocked_host'],
      [`https://www.${CUSTOM}/lecture`, 'blocked_host'], [`https://${w.c1.host}/portal`, 'blocked_host'], ['x'.repeat(4001), 'too_long'],
      ['https://www.youtube.com/playlist?list=PL123', 'unsupported'], ['<div>no frame</div>', 'no_frame'], ['', 'empty'],
    ];
    for (const [input, reason] of refused) expect(await check(input), input.slice(0, 40)).toEqual({ ok: false, embed: null, kind: null, reason });
    // learning:teach only; a strict body
    expect((await staff('POST', LEARNING_PATHS.embedCheck, { input: 'https://vimeo.com/123456789' }, 'secretary')).status).toBe(403);
    expect((await staff('POST', LEARNING_PATHS.embedCheck, { input: 'https://vimeo.com/123456789', html: '<b>' })).body).toMatchObject({ code: 'validation' });
  });

  it('the blocked hosts: the platform\'s own hosts and every domain of the center', async () => {
    const hosts = await embedBlockedHosts(w.c1.tenant.id);
    expect(hosts).toEqual(expect.arrayContaining([env().TENANT_BASE_DOMAIN.toLowerCase(), env().PLATFORM_HOST.toLowerCase(), w.c1.host, CUSTOM]));
    expect(await embedBlockedHosts(w.c2.tenant.id)).not.toContain(CUSTOM);
    // production's platform domain: any center's subdomain is refused
    expect(() => parseEmbedInput({ input: 'https://demo.ecms.tadreb.live/portal/learn' }, ['ecms.tadreb.live'])).toThrow();
    try {
      parseEmbedInput({ input: 'https://ecms.tadreb.live/' }, ['ecms.tadreb.live']);
    } catch (e) {
      expect((e as { getResponse(): unknown }).getResponse()).toMatchObject({ code: 'learn_embed_invalid', details: { reason: 'blocked_host' } });
    }
  });
});

describe.skipIf(!w.up)('security review #13: the blocked hosts fail closed on writes', () => {
  it('the center\'s domains unreadable: a paste, its check and a publish answer 503 learn_embed_unavailable; reads keep the last domains known', async () => {
    const id = w.c1.tenant.id;
    forgetEmbedHosts();
    const known = await embedBlockedHosts(id);
    expect(known).toContain(CUSTOM);
    const vimeoLesson = (await addLesson({ kind: 'embed', embed: { input: 'https://vimeo.com/123456789' } })).body as LrnLessonDto;
    setEmbedDomainsReadForTests(async () => {
      throw new Error('platform database unreachable');
    });
    try {
      // a read past the minute: the last domains known (stale), never fewer
      ageEmbedHostsForTests(id);
      expect(await embedBlockedHosts(id)).toEqual(known);
      // nothing known at all: a read gets the platform's hosts; a write is refused
      forgetEmbedHosts();
      expect(await embedBlockedHosts(id)).toEqual(expect.arrayContaining([env().TENANT_BASE_DOMAIN.toLowerCase(), env().PLATFORM_HOST.toLowerCase()]));
      await expect(embedBlockedHosts(id, { strict: true })).rejects.toMatchObject({ response: { code: 'learn_embed_unavailable' } });
      expect(await staff('POST', LEARNING_PATHS.embedCheck, { input: 'https://vimeo.com/123456789' })).toMatchObject({ status: 503, body: { code: 'learn_embed_unavailable' } });
      expect(await addLesson({ kind: 'embed', embed: { input: 'https://vimeo.com/987654321' } })).toMatchObject({ status: 503, body: { code: 'learn_embed_unavailable' } });
      const l = await lesson(vimeoLesson.id);
      expect(await staff('PATCH', LEARNING_PATHS.lesson(vimeoLesson.id), { rowVersion: l.rowVersion, embed: { input: 'https://vimeo.com/111111111' } })).toMatchObject({ status: 503, body: { code: 'learn_embed_unavailable' } });
      expect(await staff('POST', LEARNING_PATHS.lessonPublish(vimeoLesson.id))).toMatchObject({ status: 503, body: { code: 'learn_embed_unavailable' } });
      // the staff's read of the lesson still answers (its frame checked against the platform's hosts)
      expect((await staff('GET', LEARNING_PATHS.lesson(vimeoLesson.id))).status).toBe(200);
    } finally {
      setEmbedDomainsReadForTests(null);
      forgetEmbedHosts();
    }
    expect((await staff('POST', LEARNING_PATHS.embedCheck, { input: 'https://vimeo.com/123456789' })).status).toBe(200);
  });
});

describe.skipIf(!w.up)('authoring: the paste decides the kind; only the parser\'s output is stored', () => {
  let embedLesson = 0;
  let ytLesson = 0;

  it('create: another platform → kind embed, a YouTube video → kind youtube (corrected both ways); refusals', async () => {
    const vimeo = await addLesson({ kind: 'youtube', embed: { input: 'https://vimeo.com/123456789', title: 'شرح الدرس' } });
    expect(vimeo.status).toBe(201);
    expect(vimeo.body).toMatchObject({ kind: 'embed', youtubeId: null, embedProvider: 'vimeo', embed: { v: 1, provider: 'vimeo', src: VIMEO, title: 'شرح الدرس', aspect: '16:9' } });
    embedLesson = vimeo.body.id;
    expect(await row(embedLesson)).toEqual({ kind: 'embed', youtubeId: null, status: 'draft', embed: { v: 1, provider: 'vimeo', src: VIMEO, title: 'شرح الدرس', aspect: '16:9' } });

    const yt = await addLesson({ kind: 'embed', embed: { input: `https://www.youtube.com/watch?v=${YT}&t=1m30s` } });
    expect(yt.body).toMatchObject({ kind: 'youtube', youtubeId: YT, embedProvider: 'youtube', embed: { provider: 'youtube', src: `https://www.youtube-nocookie.com/embed/${YT}?start=90` } });
    ytLesson = yt.body.id;
    expect((await row(ytLesson)).embed).toEqual({ v: 1, provider: 'youtube', src: `https://www.youtube-nocookie.com/embed/${YT}?start=90`, title: null, aspect: '16:9' });

    // an embed code: nothing but the frame reaches the row
    const code = await addLesson({ kind: 'embed', embed: { input: '<iframe src="https://www.loom.com/embed/0123456789abcdef0123456789abcdef" width="400" height="300" onload="steal()"></iframe><style>*{}</style>' } });
    expect(code.body).toMatchObject({ kind: 'embed', embed: { provider: 'loom', src: 'https://www.loom.com/embed/0123456789abcdef0123456789abcdef', aspect: '4:3' } });
    expect(JSON.stringify(await row(code.body.id))).not.toMatch(/onload|steal|style|</);

    // a draft embed lesson without its frame yet
    const empty = await addLesson({ kind: 'embed' });
    expect(empty.body).toMatchObject({ kind: 'embed', embed: null, embedProvider: null });

    expect((await addLesson({ kind: 'text', embed: { input: 'https://vimeo.com/123456789' } })).body).toMatchObject({ code: 'validation' });
    expect((await addLesson({ kind: 'embed', embed: { input: 'javascript:alert(1)' } })).body).toMatchObject({ code: 'learn_embed_invalid', details: { reason: 'bad_scheme' } });
    expect((await addLesson({ kind: 'embed', embed: { input: `https://${CUSTOM}/x` } })).body).toMatchObject({ code: 'learn_embed_invalid', details: { reason: 'blocked_host' } });
    expect((await addLesson({ kind: 'embed', embed: { input: 'http://media.school-videos.org/v' } })).body).toMatchObject({ code: 'learn_embed_invalid', details: { reason: 'not_https' } });
    expect((await addLesson({ kind: 'embed', youtubeId: YT })).body).toMatchObject({ code: 'validation' });

    // the course's outline carries the platform chip
    const c = (await staff<LrnCourseDto>('GET', LEARNING_PATHS.course(course.id))).body;
    const rows = c.units.flatMap((u) => u.lessons);
    expect(rows.find((l) => l.id === embedLesson)?.embedProvider).toBe('vimeo');
    expect(rows.find((l) => l.id === ytLesson)?.embedProvider).toBe('youtube');
    expect(rows.find((l) => l.id === course.lessons[0]![0])?.embedProvider).toBeNull();
  });

  it('patch: a new paste of the same kind; another kind is refused; P1\'s youtubeId resets the frame; null clears; free previews', async () => {
    const v = (await lesson(embedLesson)).rowVersion;
    const loom = await staff<LrnLessonDto>('PATCH', LEARNING_PATHS.lesson(embedLesson), { rowVersion: v, embed: { input: 'https://www.loom.com/share/0123456789ABCDEF0123456789abcdef', aspect: '4:3' } });
    expect(loom.body).toMatchObject({ kind: 'embed', embed: { provider: 'loom', src: 'https://www.loom.com/embed/0123456789abcdef0123456789abcdef', aspect: '4:3' } });
    const r1 = loom.body.rowVersion;
    expect((await staff('PATCH', LEARNING_PATHS.lesson(embedLesson), { rowVersion: r1, embed: { input: `https://youtu.be/${YT}` } })).body)
      .toMatchObject({ code: 'learn_embed_invalid', details: { reason: 'unsupported' } });
    const yv = (await lesson(ytLesson)).rowVersion;
    expect((await staff('PATCH', LEARNING_PATHS.lesson(ytLesson), { rowVersion: yv, embed: { input: 'https://vimeo.com/123456789' } })).body)
      .toMatchObject({ code: 'learn_embed_invalid', details: { reason: 'unsupported' } });
    // P1's id field: the stored frame (start 90) was of the previous video
    const p1 = await staff<LrnLessonDto>('PATCH', LEARNING_PATHS.lesson(ytLesson), { rowVersion: yv, youtubeId: 'abcdefghijk' });
    expect(p1.body).toMatchObject({ youtubeId: 'abcdefghijk', embed: youtubeLrnEmbed('abcdefghijk') });
    expect((await row(ytLesson)).embed).toBeNull();
    // a YouTube paste of a youtube lesson: the id and the frame together
    const again = await staff<LrnLessonDto>('PATCH', LEARNING_PATHS.lesson(ytLesson), { rowVersion: p1.body.rowVersion, embed: { input: `https://www.youtube.com/shorts/${YT}` } });
    expect(again.body).toMatchObject({ youtubeId: YT, embed: { provider: 'youtube', src: `https://www.youtube-nocookie.com/embed/${YT}` } });
    // a free preview may be an embed lesson
    const fp = await staff<LrnLessonDto>('PATCH', LEARNING_PATHS.lesson(embedLesson), { rowVersion: r1, freePreview: true });
    expect(fp.body).toMatchObject({ freePreview: true });
    const cleared = await staff<LrnLessonDto>('PATCH', LEARNING_PATHS.lesson(embedLesson), { rowVersion: fp.body.rowVersion, embed: null });
    expect(cleared.body).toMatchObject({ kind: 'embed', embed: null });
    expect((await staff('PATCH', LEARNING_PATHS.lesson(course.lessons[0]![0]!), { rowVersion: 1, embed: { input: 'https://vimeo.com/123456789' } })).body).toMatchObject({ code: 'validation' });
  });

  it('publish: embed_missing; embed_notice → 409 until the owner accepts the processor addendum v2; YouTube never needs it', async () => {
    expect(LEARNING_PROCESSOR_NOTICE.version).toBe(LEARNING_PROCESSOR_NOTICE_EMBEDS_VERSION);
    await setProcessorNotice(1);
    // no frame
    expect((await staff('POST', LEARNING_PATHS.lessonPublish(embedLesson))).body).toMatchObject({
      code: 'learn_publish_blocked', details: { checks: [{ code: 'embed_missing', target: { kind: 'lesson', id: embedLesson } }] },
    });
    const v = (await lesson(embedLesson)).rowVersion;
    await staff('PATCH', LEARNING_PATHS.lesson(embedLesson), { rowVersion: v, embed: { input: 'https://vimeo.com/123456789' } });
    expect((await staff('POST', LEARNING_PATHS.lessonPublish(embedLesson))).body).toMatchObject({ code: 'learn_embed_notice_required' });
    expect((await staff('POST', LEARNING_PATHS.lessonPublish(embedLesson))).status).toBe(409);
    // a YouTube lesson: v1 is enough
    expect((await staff<LrnLessonDto>('POST', LEARNING_PATHS.lessonPublish(ytLesson))).body).toMatchObject({ status: 'published' });
    // the owner accepts v2 (the settings' «نسخة محدّثة»), then the lesson publishes
    const accepted = await staff<LrnSettingsDto>('POST', LEARNING_PATHS.acceptNotice, { version: LEARNING_PROCESSOR_NOTICE.version });
    expect(accepted.body.availability.processorAddendum).toMatchObject({ current: 2, accepted: 2 });
    expect((await staff<LrnLessonDto>('POST', LEARNING_PATHS.lessonPublish(embedLesson))).body).toMatchObject({ status: 'published', embed: { provider: 'vimeo' } });
  });

  it('a course\'s publish lists embed_notice (a rollback to v1 after an embed was published) and embed_missing', async () => {
    const unit = draftCourse.units[0]!;
    const l = (await addLesson({ kind: 'embed', embed: { input: 'https://www.dailymotion.com/video/x8abcd1' } }, unit)).body;
    expect((await staff<LrnLessonDto>('POST', LEARNING_PATHS.lessonPublish(l.id))).body).toMatchObject({ status: 'published' });
    await setProcessorNotice(1);
    try {
      expect((await staff('POST', LEARNING_PATHS.coursePublish(draftCourse.id))).body).toMatchObject({
        code: 'learn_publish_blocked', details: { checks: [{ code: 'embed_notice', target: { kind: 'lesson', id: l.id } }] },
      });
    } finally {
      await setProcessorNotice(LEARNING_PROCESSOR_NOTICE.version);
    }
    // a row changed behind the API's back (not what the parser makes of its src): framed nowhere, never publishable
    await w.c1.db.execute(sql`update lrn_lessons set embed = jsonb_set(embed, '{src}', to_jsonb('https://www.dailymotion.com/embed/video/x8abcd1?evil=1'::text)) where id = ${l.id}`);
    expect((await lesson(l.id)).embed).toBeNull();
    expect((await staff('POST', LEARNING_PATHS.coursePublish(draftCourse.id))).body).toMatchObject({
      code: 'learn_publish_blocked', details: { checks: [{ code: 'embed_missing', target: { kind: 'lesson', id: l.id } }] },
    });
  });
});

describe.skipIf(!w.up)('the learner\'s lesson', () => {
  it('youtube (a P1 row → youtubeLrnEmbed) and embed lessons carry their frame; other kinds and a tampered row none; both walkers clean', async () => {
    const c = w.c1;
    const unit = course.units[0]!;
    const ins = async (kind: string, youtubeId: string | null, embed: unknown) => ((await c.db.execute(sql`insert into lrn_lessons (course_id, unit_id, kind, title, status, sort, youtube_id, embed)
      values (${course.id}, ${unit}, ${kind}, ${JSON.stringify(L('درس'))}::jsonb, 'published', 50, ${youtubeId}, ${embed === null ? null : JSON.stringify(embed)}::jsonb) returning id`)).rows[0] as { id: number }).id;
    const p1 = await ins('youtube', YT, null);
    const vimeo: LrnEmbed = { v: 1, provider: 'vimeo', src: VIMEO, title: 'شرح', aspect: '16:9' };
    const ev = await ins('embed', null, vimeo);
    const tampered = await ins('embed', null, { ...vimeo, src: `${VIMEO}&x=1` });
    // a youtube lesson whose stored frame is another video's: its own id wins
    const otherVideo = await ins('youtube', YT, youtubeLrnEmbed('abcdefghijk', 30));
    const S = LEARN_PATHS.student(sid);
    const get = async (id: number) => {
      const r = await w.call<LearnLessonView & Body>('GET', S.lesson(id), { token: learnerTok });
      expect(r.status, String(id)).toBe(200);
      clean(r.body);
      return r.body;
    };
    expect((await get(p1)).embed).toEqual(youtubeLrnEmbed(YT));
    expect((await get(ev)).embed).toEqual(vimeo);
    expect((await get(tampered)).embed).toBeNull();
    expect((await get(otherVideo)).embed).toEqual(youtubeLrnEmbed(YT));
    expect((await get(course.lessons[0]![0]!)).embed).toBeNull();
    // the outline lists the embed lesson's kind
    const view = await w.call<{ units: { lessons: { id: number; kind: string }[] }[] }>('GET', S.course(course.id), { token: learnerTok });
    expect(view.body.units.flatMap((u) => u.lessons).find((l) => l.id === ev)?.kind).toBe('embed');
    // «تم» works for an embed lesson (the platform reports no time)
    expect((await w.call('POST', S.progress(ev), { token: learnerTok, body: { position: 0, watched: [], completed: true } })).status).toBe(204);
  });
});

describe.skipIf(!w.up)('the notices v2', () => {
  it('the processor addendum: an enabled center that accepted v1 stays enabled (the settings show accepted 1 / current 2)', async () => {
    await setProcessorNotice(1);
    try {
      const s = (await staff<LrnSettingsDto>('GET', LEARNING_PATHS.settings)).body;
      expect(s.enabled).toBe(true);
      expect(s.availability.processorAddendum).toMatchObject({ current: LEARNING_PROCESSOR_NOTICE.version, accepted: 1 });
      const saved = await staff<LrnSettingsDto>('PUT', LEARNING_PATHS.settings, { completionPct: 80 });
      expect(saved.status).toBe(200);
      expect(saved.body).toMatchObject({ enabled: true, completionPct: 80 });
      // the old version cannot be accepted again
      expect((await staff('POST', LEARNING_PATHS.acceptNotice, { version: 1 })).body).toMatchObject({ code: 'learn_processor_notice_required', details: { current: 2 } });
    } finally {
      await setLearningEnabled(w.c1, true);
    }
  });

  it('the privacy addendum: a learner who accepted v1 is asked again (403 learn_notice_required) until v2', async () => {
    expect(LEARNING_PRIVACY_NOTICE.version).toBe(2);
    const fresh = await addStudent(w.c1);
    await enroll(w.c1, fresh, w.c1.seeds.groups.a1);
    const id = await codeIdentity(w.c1, fresh);
    await w.c1.db.execute(sql`update portal_identities set learning_notice_version = 1 where id = ${id}`);
    const tok = await w.portal(id);
    expect((await w.call<Body>('GET', LEARN_PATHS.student(fresh).courses, { token: tok })).body).toMatchObject({ code: 'learn_notice_required' });
    expect((await w.call<LearnMe>('GET', LEARN_PATHS.me, { token: tok })).body.notice).toEqual({ required: 2, accepted: 1 });
    expect((await w.call<LearnMe>('POST', LEARN_PATHS.notice, { token: tok, body: { version: 2 } })).body.notice).toEqual({ required: 2, accepted: 2 });
    expect((await w.call('GET', LEARN_PATHS.student(fresh).courses, { token: tok })).status).toBe(200);
  });
});
