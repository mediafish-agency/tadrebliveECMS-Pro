/**
 * R44 (learning/media/retention.ts): deleted learning files go 7 days after their delete — the object from the learning
 * store, an image's variants from the public store — EXCEPT an image whose sha256 a live row still holds (the files are
 * content-addressed and shared: the same picture uploaded again after the delete); uploads abandoned for 2 days are
 * aborted and removed; nothing younger is touched; the batch bound holds. Since p9-int: R44 is a step of L-A1's learning
 * retention pass (registerLearningRetentionStep), run ONCE a day per center by the daily center pass.
 * p9b-int: the learning SVGs (depth's diagram versions and molecules, one `<sha>.svg` file each) under the same rules —
 * and never while a diagram version still names the row.
 */
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { openLearnWorld } from './authoring-harness.js';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SpacesLearnStore, setLearnStoreForTests } from '../../src/core/storage/learn-store.js';
import { setLocalMediaRootsForTests } from '../../src/core/storage/object-store.js';
import { LRN_FILES_RETENTION, LRN_FILES_RETENTION_STEP, imageRel, purgeLearningFiles, purgeLearningFilesBatch } from '../../src/learning/media/retention.js';
import { cairoToday } from '@ecms/shared';
import { learnStore, type LearnObjectStore } from '../../src/core/storage/learn-store.js';
import type { TenantDb, TenantRecord } from '../../src/db/types.js';
import { LearningAuthoringModule } from '../../src/learning/authoring/learning-authoring.module.js';
import { purgeLearningData } from '../../src/learning/retention/retention.js';
import { LearningSettingsModule } from '../../src/learning/settings/learning-settings.module.js';
import { MonthlyBillingJob } from '../../src/modules/billing/monthly-billing.job.js';
import { startFakeS3, type FakeS3Servers } from '../fakes/fake-s3.js';

void _adminDb;
const world = await openLearnWorld();
let s3: FakeS3Servers;
let dir = '';

beforeAll(async () => {
  if (!world.up) return;
  dir = await mkdtemp(join(tmpdir(), 'lrn-r44-'));
  setLocalMediaRootsForTests({ public: join(dir, 'files'), private: join(dir, 'private') });
  s3 = await startFakeS3(0, 0);
  s3.fake.env.bucket = 'ecms-learn';
  setLearnStoreForTests(new SpacesLearnStore({ endpoint: s3.endpoint, region: s3.fake.env.region, bucket: 'ecms-learn', key: s3.fake.env.key, secret: s3.fake.env.secret }));
});
afterAll(async () => {
  setLearnStoreForTests(null);
  setLocalMediaRootsForTests({ public: null, private: null });
  await s3?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
  if (world.up) await world.end();
}, 120_000);
beforeEach(async () => {
  if (!world.up) return;
  s3.fake.reset();
  await world.db.execute(sql`delete from lrn_diagrams`); // their versions cascade (RESTRICT on the media they name)
  await world.db.execute(sql`delete from lrn_media`);
});

const SHA = (c: string) => c.repeat(64);
const paths = (sha: string) => [640, 1280].map((w) => `/files/t1/lrn/${sha.slice(0, 2)}/${sha}-${w}.webp`);
async function imageFiles(sha: string): Promise<void> {
  await mkdir(join(dir, 'files', `t1/lrn/${sha.slice(0, 2)}`), { recursive: true });
  for (const p of paths(sha)) await writeFile(join(dir, 'files', p.slice('/files/'.length)), 'webp');
}
const onDisk = async (sha: string) => (await readdir(join(dir, 'files', `t1/lrn/${sha.slice(0, 2)}`)).catch(() => [] as string[])).filter((f) => f.startsWith(sha)).length;
async function row(v: { kind: string; status: string; sha?: string; key?: string; deletedDaysAgo?: number; createdDaysAgo?: number; uploadId?: string }): Promise<number> {
  const r = await world.db.execute(sql`insert into lrn_media (kind, status, title, sha256, variants, src_key, upload_id, deleted_at, created_at)
    values (${v.kind}, ${v.status}, 'x', ${v.sha ?? null}, ${v.sha ? JSON.stringify(paths(v.sha).map((path, i) => ({ w: i ? 1280 : 640, path, bytes: 4 }))) : null}::jsonb,
      ${v.key ?? null}, ${v.uploadId ?? null},
      ${v.deletedDaysAgo === undefined ? null : sql`now() - make_interval(days => ${v.deletedDaysAgo})`},
      now() - make_interval(days => ${v.createdDaysAgo ?? 0}))
    returning id`);
  return (r.rows[0] as { id: number }).id;
}
const exists = async (id: number) => (await world.db.execute(sql`select 1 from lrn_media where id = ${id}`)).rows.length === 1;
const putObject = (key: string) => s3.fake.objects.set(key, { key, acl: 'private', bytes: Buffer.from('%PDF-'), md5: 'x', contentType: 'application/pdf', cacheControl: null, lastModified: new Date() });

describe.skipIf(!world.up)('R44: the learning files\' retention', () => {
  it('a PDF deleted 8 days ago: its object and row go; one deleted 6 days ago stays', async () => {
    putObject('doc/t1/1/old.pdf');
    putObject('doc/t1/2/new.pdf');
    const old = await row({ kind: 'pdf', status: 'deleted', key: 'doc/t1/1/old.pdf', deletedDaysAgo: 8, createdDaysAgo: 30 });
    const recent = await row({ kind: 'pdf', status: 'deleted', key: 'doc/t1/2/new.pdf', deletedDaysAgo: 6, createdDaysAgo: 30 });
    const live = await row({ kind: 'pdf', status: 'ready', key: 'doc/t1/3/live.pdf', createdDaysAgo: 400 });
    expect(await purgeLearningFiles(world.db, { id: 1 })).toBe(1);
    expect(await exists(old)).toBe(false);
    expect(s3.fake.objects.has('doc/t1/1/old.pdf')).toBe(false);
    expect(await exists(recent)).toBe(true);
    expect(s3.fake.objects.has('doc/t1/2/new.pdf')).toBe(true);
    expect(await exists(live)).toBe(true);
  });

  it('a deleted image whose sha256 a LIVE row still holds keeps its files (shared); without a live twin the files go', async () => {
    const shared = SHA('a');
    const alone = SHA('b');
    await imageFiles(shared);
    await imageFiles(alone);
    const gone = await row({ kind: 'image', status: 'deleted', sha: shared, deletedDaysAgo: 10 });
    const twin = await row({ kind: 'image', status: 'ready', sha: shared });
    const lone = await row({ kind: 'image', status: 'deleted', sha: alone, deletedDaysAgo: 10 });
    expect(await purgeLearningFiles(world.db, { id: 1 })).toBe(2);
    expect(await exists(gone)).toBe(false);
    expect(await exists(lone)).toBe(false);
    expect(await exists(twin)).toBe(true);
    expect(await onDisk(shared)).toBe(2);
    expect(await onDisk(alone)).toBe(0);
    // two deleted rows of one picture, none live: the files go with the older one's purge
    const both = SHA('c');
    await imageFiles(both);
    await row({ kind: 'image', status: 'deleted', sha: both, deletedDaysAgo: 9 });
    await row({ kind: 'image', status: 'deleted', sha: both, deletedDaysAgo: 8 });
    expect(await purgeLearningFiles(world.db, { id: 1 })).toBe(2);
    expect(await onDisk(both)).toBe(0);
  });

  it('p9b-int: a deleted learning SVG (a diagram\'s, a molecule\'s) goes like a picture — its one file too —, a live twin keeps it, a diagram version naming it keeps both', async () => {
    const svgPath = (sha: string) => `/files/t1/lrn/${sha.slice(0, 2)}/${sha}.svg`;
    const svgRow = async (sha: string, v: { deletedDaysAgo?: number } = {}) => {
      await mkdir(join(dir, 'files', `t1/lrn/${sha.slice(0, 2)}`), { recursive: true });
      await writeFile(join(dir, 'files', svgPath(sha).slice('/files/'.length)), '<svg/>');
      const r = await world.db.execute(sql`insert into lrn_media (kind, status, title, mime, sha256, variants, deleted_at)
        values ('image', ${v.deletedDaysAgo === undefined ? 'ready' : 'deleted'}, 'x', 'image/svg+xml', ${sha},
          ${JSON.stringify([{ w: 320, h: 200, path: svgPath(sha), bytes: 6, sha256: sha }])}::jsonb,
          ${v.deletedDaysAgo === undefined ? null : sql`now() - make_interval(days => ${v.deletedDaysAgo})`})
        returning id`);
      return (r.rows[0] as { id: number }).id;
    };
    expect(imageRel(1, svgPath(SHA('d')))).toBe(`t1/lrn/dd/${SHA('d')}.svg`);
    expect(imageRel(2, svgPath(SHA('d')))).toBeNull();
    expect(imageRel(1, `/files/t1/lrn/dd/${SHA('d')}.svg.webp`)).toBeNull();
    const lone = await svgRow(SHA('d'), { deletedDaysAgo: 8 });
    const young = await svgRow(SHA('e'), { deletedDaysAgo: 6 });
    const gone = await svgRow(SHA('f'), { deletedDaysAgo: 8 });
    const twin = await svgRow(SHA('f'));
    // a version that still names a deleted drawing (never through the API — a used file is not deleted — but the
    // foreign key is RESTRICT): the row and its file stay
    const named = await svgRow(SHA('1'), { deletedDaysAgo: 30 });
    const d = (await world.db.execute(sql`insert into lrn_diagrams (title) values ('d') returning id`)).rows[0] as { id: number };
    await world.db.execute(sql`insert into lrn_diagram_versions (diagram_id, version_no, spec, svg_media_id, hash) values (${d.id}, 1, '{}'::jsonb, ${named}, 'h')`);
    expect(await purgeLearningFiles(world.db, { id: 1 })).toBe(2);
    expect(await exists(lone)).toBe(false);
    expect(await onDisk(SHA('d'))).toBe(0);
    expect(await exists(young)).toBe(true);
    expect(await onDisk(SHA('e'))).toBe(1);
    expect(await exists(gone)).toBe(false);
    expect(await exists(twin)).toBe(true);
    expect(await onDisk(SHA('f'))).toBe(1);
    expect(await exists(named)).toBe(true);
    expect(await onDisk(SHA('1'))).toBe(1);
  });

  it('an upload abandoned 2 days: its multipart upload aborted, its row removed; a younger one stays', async () => {
    const key = 'src/t1/50/u';
    const uploadId = await (await import('../../src/core/storage/learn-store.js')).learnStore().createMultipart(key, 'video/mp4');
    const old = await row({ kind: 'video', status: 'uploading', key, uploadId, createdDaysAgo: 3 });
    const young = await row({ kind: 'pdf', status: 'uploading', key: 'doc/t1/51/y.pdf', createdDaysAgo: 1 });
    expect(await purgeLearningFiles(world.db, { id: 1 })).toBe(1);
    expect(await exists(old)).toBe(false);
    expect(s3.fake.uploads.size).toBe(0);
    expect(await exists(young)).toBe(true);
  });

  it('only this center\'s image keys are ever named; a store failure leaves the row for the next day; batches are bounded', async () => {
    expect(imageRel(1, `/files/t1/lrn/aa/${SHA('a')}-640.webp`)).toBe(`t1/lrn/aa/${SHA('a')}-640.webp`);
    expect(imageRel(1, `/files/t2/lrn/aa/${SHA('a')}-640.webp`)).toBeNull();
    expect(imageRel(1, `/files/t1/lrn/../../etc/passwd`)).toBeNull();
    putObject('doc/t1/60/a.pdf');
    const a = await row({ kind: 'pdf', status: 'deleted', key: 'doc/t1/60/a.pdf', deletedDaysAgo: 8 });
    s3.fake.faults.push({ op: 'delete', kind: 'http500', times: 2 });
    // the store's DELETE is best effort (a warning): the row goes, the object may stay for the bucket's own cleanup
    await purgeLearningFiles(world.db, { id: 1 });
    expect(await exists(a)).toBe(false);
    for (let i = 0; i < 5; i++) await row({ kind: 'pdf', status: 'deleted', key: `doc/t1/7${i}/x.pdf`, deletedDaysAgo: 8 });
    expect(await purgeLearningFilesBatch(world.db, { id: 1 }, new Date(), 3)).toBe(3);
    expect(await LRN_FILES_RETENTION_STEP.batch(world.db, { id: 1 }, new Date(), 3)).toBe(2);
    expect(LRN_FILES_RETENTION).toMatchObject({ deletedDays: 7, abandonedDays: 2 });
  });
});

describe.skipIf(!world.up)('R44 on the daily center pass (p9-int: one step of L-A1\'s retention pass)', () => {
  /** The daily center pass of one center, as MonthlyBillingJob runs it (its registered hooks, in order). */
  class Day extends MonthlyBillingJob {
    run(db: TenantDb, t: TenantRecord, asOf: string): Promise<void> {
      return this.runDailyHooks(db, t, asOf);
    }
  }

  it('runs ONCE a day per center, inside L-A1\'s pass (never also as a daily hook of its own); a failure waits for the next day', async () => {
    // the modules' registrations, as Nest runs them at start (a second init registers nothing more)
    new LearningSettingsModule().onModuleInit();
    new LearningAuthoringModule().onModuleInit();
    new LearningAuthoringModule().onModuleInit();
    const real = learnStore();
    let deletes = 0;
    const failing = new Proxy(real, {
      get(t, p) {
        if (p === 'delete') return async () => { deletes++; throw new Error('bucket down'); };
        const v = Reflect.get(t, p, t) as unknown;
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
      },
    }) as LearnObjectStore;
    setLearnStoreForTests(failing);
    const id = await row({ kind: 'pdf', status: 'deleted', key: 'doc/t1/80/r44.pdf', deletedDaysAgo: 8 });
    const day = new Day();
    try {
      await day.run(world.db, world.tenant, cairoToday());
      // one delete attempt for the one file: R44 ran once in this day's pass
      expect(deletes).toBe(1);
      expect(await exists(id)).toBe(true);
      await day.run(world.db, world.tenant, cairoToday(new Date(Date.now() + 86_400_000)));
      expect(deletes).toBe(2);
    } finally {
      setLearnStoreForTests(real);
    }
    putObject('doc/t1/80/r44.pdf');
    await day.run(world.db, world.tenant, cairoToday(new Date(Date.now() + 2 * 86_400_000)));
    expect(await exists(id)).toBe(false);
    expect(s3.fake.objects.has('doc/t1/80/r44.pdf')).toBe(false);
    // L-A1's result names the step; its batches are capped at R44's own size (one store call per row)
    const r = await purgeLearningData(world.db, world.tenant, new Date());
    expect(r.extra).toEqual({ lrnFiles: 0 });
    expect(LRN_FILES_RETENTION_STEP).toMatchObject({ name: 'lrnFiles', batchSize: LRN_FILES_RETENTION.batchSize });
  });
});
