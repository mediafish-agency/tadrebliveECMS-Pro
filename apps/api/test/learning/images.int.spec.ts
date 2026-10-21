/**
 * L-A3 learning images (POST LEARNING_PATHS.images) and the `docMedia` fill (p9-0 b6cb0d8): the center-media pipeline
 * (WebP variants sniffed and stripped by checkMediaImage, ≤ 2 MB, `v640` [+ `v1280` for an image wider than 640, same
 * aspect]), stored content-addressed in the PUBLIC media store as `t<id>/lrn/<aa>/<sha>-<w>.webp` under the address the
 * SERVER computes (the client's sha256 is never trusted), counted in learningStorageBytes; the same image twice is one
 * row; the DTOs that carry documents map each image id to its variants (live images of this center only: a deleted one
 * drops out, an unknown one never appears).
 */
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { doc, openLearnWorld, setLearning, startLearnApp, type LearnApp } from './authoring-harness.js';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, type TestContext } from 'vitest';
import { setLocalMediaRootsForTests } from '../../src/core/storage/object-store.js';
import { runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../src/db/platform-db.js';
import { LearningAuthoringModule } from '../../src/learning/authoring/learning-authoring.module.js';
import { docMediaFor } from '../../src/learning/media/doc-media.js';
import { checkMediaImage } from '../../src/core/media/image.js';
import { png, webpVp8 } from '../helpers/images.js';

void _adminDb;
const world = await openLearnWorld();
let h: LearnApp | undefined;
let filesDir = '';
const need = (t: TestContext) => { if (!h) t.skip(); };

beforeAll(async () => {
  if (!world.up) return;
  filesDir = await mkdtemp(join(tmpdir(), 'lrn-img-'));
  setLocalMediaRootsForTests({ public: filesDir, private: join(filesDir, '..', `${filesDir.split('/').at(-1)}-private`) });
  h = await startLearnApp(world, { imports: [LearningAuthoringModule] });
  await setLearning(world, { listed: true });
});
afterAll(async () => {
  await h?.close();
  setLocalMediaRootsForTests({ public: null, private: null });
  if (filesDir) await rm(filesDir, { recursive: true, force: true });
  if (world.up) await world.end();
}, 120_000);
beforeEach(() => {
  if (world.up) world.tenant.limits = {} as never;
});

const as = (user: number) => h!.staff(user);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
function upload(files: Record<string, Buffer>, meta: Record<string, unknown> = { sha256: 'f'.repeat(64), width: 1000, height: 750, name: 'دائرة كهربية' }, user = world.users.teacher) {
  const form = new FormData();
  form.set('meta', JSON.stringify(meta));
  for (const [k, v] of Object.entries(files)) form.set(k, new Blob([new Uint8Array(v)], { type: 'image/webp' }), `${k}.webp`);
  return h!.call('POST', '/api/learning/images', { token: as(user), form });
}

describe.skipIf(!world.up)('learning images', () => {
  it('v640 + v1280: stored under the server\'s address (the larger variant\'s sha256), public paths, counted; the same image again is the same row', async (t) => {
    need(t);
    const v640 = webpVp8(640, 480);
    const v1280 = webpVp8(1280, 960);
    // what is stored is checkMediaImage's stripped bytes (the helper's padding goes)
    const stripped = (b: Buffer) => { const c = checkMediaImage(b); if (!c.ok) throw new Error('fixture'); return c.bytes; };
    const s640 = stripped(v640);
    const s1280 = stripped(v1280);
    const r = await upload({ v640, v1280 });
    expect(r.status).toBe(200);
    const addr = sha(s1280);
    expect(r.body).toMatchObject({
      kind: 'image', status: 'ready', mime: 'image/webp', title: 'دائرة كهربية', width: 1280, height: 960, bytes: s640.length + s1280.length,
      quotaBytes: s640.length + s1280.length, ownerTeacher: { id: world.teacherA },
      variants: [{ w: 640, path: `/files/t1/lrn/${addr.slice(0, 2)}/${addr}-640.webp` }, { w: 1280, path: `/files/t1/lrn/${addr.slice(0, 2)}/${addr}-1280.webp` }],
      thumbUrl: `/files/t1/lrn/${addr.slice(0, 2)}/${addr}-640.webp`,
    });
    expect(r.text).not.toContain('f'.repeat(64)); // the client's claimed sha256 is not the address
    expect(await readFile(join(filesDir, `t1/lrn/${addr.slice(0, 2)}/${addr}-1280.webp`))).toEqual(s1280);
    expect((await stat(join(filesDir, `t1/lrn/${addr.slice(0, 2)}/${addr}-640.webp`))).size).toBe(s640.length);
    const again = await upload({ v640, v1280 }, { sha256: '0'.repeat(64), width: 1, height: 1, name: 'نسخة' }, world.teacherB_user);
    expect(again.body.id).toBe(r.body.id);
    expect((await world.db.execute(sql`select count(*)::int as n from lrn_media where kind = 'image'`)).rows).toEqual([{ n: 1 }]);
  });

  it('a small image (≤ 640 px) is its own v640; a v1280 needs an exact 640 and the same aspect; not WebP or too large → refused', async (t) => {
    need(t);
    const small = await upload({ v640: webpVp8(300, 200) });
    expect(small.body).toMatchObject({ status: 'ready', width: 300, height: 200, variants: [{ w: 300 }] });
    expect(await upload({ v640: webpVp8(640, 480), v1280: webpVp8(1280, 400) })).toMatchObject({ status: 422, code: 'learn_file_invalid' });
    expect(await upload({ v640: webpVp8(600, 450), v1280: webpVp8(1200, 900) })).toMatchObject({ status: 422, code: 'learn_file_invalid' });
    expect(await upload({ v640: webpVp8(700, 500) })).toMatchObject({ status: 422, code: 'learn_file_invalid' });
    expect(await upload({ v1280: webpVp8(1280, 960) })).toMatchObject({ status: 422, code: 'learn_file_invalid' });
    expect(await upload({ v640: png(64, 64) })).toMatchObject({ status: 422, code: 'learn_file_invalid' });
    expect(await upload({ v640: Buffer.from('<svg onload=alert(1)>') })).toMatchObject({ status: 422, code: 'learn_file_invalid' });
    expect(await upload({ v640: webpVp8(320, 240) }, { sha256: 'x', width: 1, height: 1 })).toMatchObject({ status: 422, code: 'learn_file_invalid' });
    expect(await upload({ v640: Buffer.concat([webpVp8(320, 240), Buffer.alloc(2_100_000)]) })).toMatchObject({ status: 413, code: 'learn_upload_too_large' });
  });

  it('images count in learningStorageBytes (409 learn_quota_exceeded)', async (t) => {
    need(t);
    const used = Number(((await world.db.execute(sql`select coalesce(sum(stored_bytes),0)::bigint as n from lrn_media where deleted_at is null`)).rows[0] as { n: string }).n);
    world.tenant.limits = { learningStorageBytes: used + 10 } as never;
    expect(await upload({ v640: webpVp8(500, 300) })).toMatchObject({ status: 409, code: 'learn_quota_exceeded', body: { details: { used, limit: used + 10 } } });
  });

  it('docMedia: one query per DTO — live images of this center only; a deleted image drops out; an unknown id never appears', async (t) => {
    need(t);
    const a = (await upload({ v640: webpVp8(400, 300) })).body;
    const b = (await upload({ v640: webpVp8(410, 300) })).body;
    const c: ReqCtx = { kind: 'tenant', tenant: world.tenant, db: world.db, platformDb: platformDb(), lang: 'ar', host: '' };
    const docs = [doc('أ', { imageId: a.id }) as never, null, doc('ب', { imageId: b.id }) as never, doc('ج', { imageId: 999999 }) as never, doc('د', { imageId: a.id }) as never];
    const m = await runWithContext(c, () => docMediaFor(world.db, docs));
    expect(m).toEqual({ [a.id]: [{ w: 400, path: a.variants[0].path }], [b.id]: [{ w: 410, path: b.variants[0].path }] });
    expect(await docMediaFor(world.db, [null, undefined])).toEqual({});
    await world.db.execute(sql`update lrn_media set status = 'deleted', deleted_at = now() where id = ${b.id}`);
    expect(Object.keys(await docMediaFor(world.db, docs))).toEqual([String(a.id)]);
    // through a DTO: the lesson's body
    const course = await h!.call('POST', '/api/learning/courses', { token: as(world.users.teacher), body: { title: { ar: 'مقرر الصور', en: '' } } });
    const unit = await h!.call('POST', `/api/learning/courses/${course.body.id}/units`, { token: as(world.users.teacher), body: { title: { ar: 'وحدة', en: '' } } });
    const lesson = await h!.call('POST', `/api/learning/units/${unit.body.id}/lessons`, { token: as(world.users.teacher), body: { kind: 'text', title: { ar: 'درس', en: '' } } });
    expect(lesson.body.docMedia).toEqual({});
    const patched = await h!.call('PATCH', `/api/learning/lessons/${lesson.body.id}`, { token: as(world.users.teacher), body: { rowVersion: lesson.body.rowVersion, body: doc('نص', { imageId: a.id }) } });
    expect(patched.body.docMedia).toEqual({ [a.id]: [{ w: 400, path: a.variants[0].path }] });
    // the deleted image cannot be put in a document any more
    expect(await h!.call('PATCH', `/api/learning/lessons/${lesson.body.id}`, { token: as(world.users.teacher), body: { rowVersion: patched.body.rowVersion, body: doc('نص', { imageId: b.id }) } }))
      .toMatchObject({ status: 422, body: { details: { issues: [{ code: 'media_unknown' }] } } });
    // and an image in use (a document) is never deleted
    expect(await h!.call('DELETE', `/api/learning/media/${a.id}`, { token: as(world.users.teacher) })).toMatchObject({ status: 409, code: 'learn_media_in_use' });
  });
});
