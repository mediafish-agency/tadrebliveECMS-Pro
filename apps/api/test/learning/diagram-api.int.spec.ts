/**
 * L-D — diagrams and molecules on the real API (learning/diagrams/**; docs/PHASE9-LMS-PLAN.md §7.7, §11.2):
 *  - OFF: while the platform does not list the center every route answers 404 learn_disabled (nothing is written);
 *  - a diagram: POST = version 1, PUT = the next (an unchanged spec: the same version), GET ?version = that version;
 *    the SVG is the server's (diagram-svg.ts) stored content-addressed as an image/svg+xml lrn_media row at
 *    `t<id>/lrn/<aa>/<sha>.svg`, counted in the quota; versions are IMMUTABLE (the 0019 trigger); a bad spec, a background
 *    or raster that is not a live picture of this center → 422 learn_diagram_invalid {issues};
 *  - the record rule: a teacher-limited user lists / reads / changes only their own (another's: 404, as a missing one);
 *  - a molecule: SMILES / molfile → the canonical SMILES + its stored SVG (the same structure twice = one row); an
 *    unreadable one → 422 learn_molecule_invalid {reason};
 *  - the content check accepts callout / diagram / molecule (not a callout in a choice; `blank` still refused): a
 *    diagram must be a version of this center, a molecule's mediaId a live SVG, an image's a live picture that is NOT an
 *    SVG → media_unknown with the node's path;
 *  - docMedia: a course whose description shows a diagram and a molecule carries `d<id>v<n>` = [its SVG, its background's
 *    variants] and the molecule's SVG under its id;
 *  - «ملفات التعلّم»: a diagram's SVG, raster and background are «in use» (409 learn_media_in_use).
 */
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { openLearnWorld, setLearning, startLearnApp, type LearnApp } from './authoring-harness.js';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, type TestContext } from 'vitest';
import { LEARNING_PATHS, LRN_DIAGRAM_LIMITS, jsonbTextBytes, type LrnDiagramDto, type LrnDiagramSpec, type LrnMediaDto, type LrnMoleculeDto } from '@ecms/shared';
import { setLocalMediaRootsForTests } from '../../src/core/storage/object-store.js';
import { LearningAuthoringModule } from '../../src/learning/authoring/learning-authoring.module.js';
import { renderLrnDiagramSvg } from '../../src/learning/diagrams/diagram-svg.js';
import { moleculeDaily } from '../../src/learning/diagrams/diagrams.service.js';
import { webpVp8 } from '../helpers/images.js';

void _adminDb;
const world = await openLearnWorld();
let h: LearnApp | undefined;
let filesDir = '';
const need = (t: TestContext) => { if (!h) t.skip(); };

beforeAll(async () => {
  if (!world.up) return;
  filesDir = await mkdtemp(join(tmpdir(), 'lrn-dg-'));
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
const owner = () => as(world.users.owner);
const teacherA = () => as(world.users.teacher);
const teacherB = () => as(world.teacherB_user);

const SPEC: LrnDiagramSpec = {
  v: 1, width: 640, height: 400, background: null,
  shapes: [
    { kind: 'arrow', from: [40, 40], to: [300, 200], color: 'red', stroke: 3 },
    { kind: 'label', at: [320, 220], text: 'القوة المحصلة', color: 'ink', size: 'md', anchor: 'start' },
    { kind: 'circuit', symbol: 'resistor', at: [200, 320], rotate: 0, color: 'blue', label: 'R1' },
  ],
};

async function picture(w = 640, hgt = 400, user = world.users.teacher): Promise<LrnMediaDto> {
  const form = new FormData();
  form.set('meta', JSON.stringify({ sha256: 'f'.repeat(64), width: w, height: hgt, name: 'خلفية' }));
  form.set('v640', new Blob([new Uint8Array(webpVp8(Math.min(640, w), Math.min(640, w) === w ? hgt : Math.round((640 * hgt) / w)))], { type: 'image/webp' }), 'v640.webp');
  const r = await h!.call('POST', LEARNING_PATHS.images, { token: as(user), form });
  expect(r.status, r.text).toBe(200);
  return r.body as LrnMediaDto;
}

const svgRel = (path: string) => path.replace(/^\/files\//, '');

describe.skipIf(!world.up)('L-D diagrams and molecules', () => {
  it('OFF: a center the platform does not list gets 404 learn_disabled on every route, and nothing is written', async (t) => {
    need(t);
    await setLearning(world, { listed: false });
    try {
      for (const [m, p, body] of [
        ['GET', LEARNING_PATHS.diagrams, undefined], ['POST', LEARNING_PATHS.diagrams, { spec: SPEC }], ['GET', LEARNING_PATHS.diagram(1), undefined],
        ['PUT', LEARNING_PATHS.diagram(1), { spec: SPEC }], ['POST', LEARNING_PATHS.molecules, { smiles: 'CCO' }],
      ] as const) {
        const r = await h!.call(m, p, { token: owner(), body });
        expect(r, `${m} ${p}`).toMatchObject({ status: 404, code: 'learn_disabled' });
      }
      expect((await world.db.execute(sql`select count(*)::int as n from lrn_diagrams`)).rows).toEqual([{ n: 0 }]);
    } finally {
      await setLearning(world, { listed: true });
    }
  });

  it('a diagram: version 1 with the server\'s SVG stored content-addressed; the next version; an unchanged spec keeps it; GET ?version', async (t) => {
    need(t);
    const r = await h!.call('POST', LEARNING_PATHS.diagrams, { token: teacherA(), body: { title: 'دائرة كهربية', spec: SPEC } });
    expect(r.status, r.text).toBe(200);
    const d = r.body as LrnDiagramDto;
    expect(d).toMatchObject({ title: 'دائرة كهربية', ownerTeacher: { id: world.teacherA }, currentVersion: 1, versions: [{ versionNo: 1 }], spec: SPEC, pngPath: null, usedBy: 0 });
    expect(d.svgPath).toMatch(/^\/files\/t1\/lrn\/[0-9a-f]{2}\/[0-9a-f]{64}\.svg$/);
    expect(await readFile(join(filesDir, svgRel(d.svgPath)), 'utf8')).toBe(renderLrnDiagramSvg(SPEC));
    const media = (await world.db.execute(sql`select kind, mime, status, stored_bytes, variants from lrn_media where variants->0->>'path' = ${d.svgPath}`)).rows;
    expect(media).toMatchObject([{ kind: 'image', mime: 'image/svg+xml', status: 'ready' }]);
    expect(Number((media[0] as { stored_bytes: number }).stored_bytes)).toBe(Buffer.byteLength(renderLrnDiagramSvg(SPEC)));

    const spec2: LrnDiagramSpec = { ...SPEC, shapes: [...SPEC.shapes, { kind: 'rect', at: [10, 10], size: [50, 30], color: 'green', stroke: 2, fill: null }] };
    const v2 = await h!.call('PUT', LEARNING_PATHS.diagram(d.id), { token: teacherA(), body: { spec: spec2 } });
    expect(v2.status, v2.text).toBe(200);
    expect(v2.body).toMatchObject({ currentVersion: 2, versions: [{ versionNo: 1 }, { versionNo: 2 }], spec: spec2, title: 'دائرة كهربية' });
    expect((v2.body as LrnDiagramDto).svgPath).not.toBe(d.svgPath);
    const same = await h!.call('PUT', LEARNING_PATHS.diagram(d.id), { token: teacherA(), body: { spec: spec2, title: 'دائرة' } });
    expect(same.body).toMatchObject({ currentVersion: 2, title: 'دائرة' });
    const old = await h!.call('GET', `${LEARNING_PATHS.diagram(d.id)}?version=1`, { token: teacherA() });
    expect(old.body).toMatchObject({ currentVersion: 2, spec: SPEC, svgPath: d.svgPath });
    expect(await h!.call('GET', `${LEARNING_PATHS.diagram(d.id)}?version=9`, { token: teacherA() })).toMatchObject({ status: 404, code: 'learn_item_not_found' });
    // versions are immutable (tenant 0019's trigger)
    await expect(world.db.execute(sql`update lrn_diagram_versions set spec = '{}'::jsonb where diagram_id = ${d.id}`)).rejects.toThrow();
  });

  it('a bad spec, a background or raster that is not a live picture → 422 learn_diagram_invalid {issues}; a picture background is fine', async (t) => {
    need(t);
    for (const spec of [{ ...SPEC, v: 2 }, { ...SPEC, shapes: [{ kind: 'image', href: 'https://evil.example/x.png' }] }, { ...SPEC, shapes: [{ ...SPEC.shapes[0], color: '#ff0000' }] }, 'not a spec']) {
      const r = await h!.call('POST', LEARNING_PATHS.diagrams, { token: teacherA(), body: { spec } });
      expect(r, JSON.stringify(spec).slice(0, 80)).toMatchObject({ status: 422, code: 'learn_diagram_invalid' });
      expect((r.json!['details'] as { issues: unknown[] }).issues.length).toBeGreaterThan(0);
    }
    const molecule = (await h!.call('POST', LEARNING_PATHS.molecules, { token: teacherA(), body: { smiles: 'CCO' } })).body as LrnMoleculeDto;
    for (const body of [{ spec: { ...SPEC, background: { mediaId: 999_999 } } }, { spec: { ...SPEC, background: { mediaId: molecule.mediaId } } }, { spec: SPEC, pngMediaId: molecule.mediaId }]) {
      expect(await h!.call('POST', LEARNING_PATHS.diagrams, { token: teacherA(), body })).toMatchObject({ status: 422, code: 'learn_diagram_invalid' });
    }
    const bg = await picture();
    const raster = await picture(320, 200);
    const ok = await h!.call('POST', LEARNING_PATHS.diagrams, { token: teacherA(), body: { spec: { ...SPEC, background: { mediaId: bg.id } }, pngMediaId: raster.id } });
    expect(ok.status, ok.text).toBe(200);
    expect((ok.body as LrnDiagramDto).pngPath).toBe(raster.variants![0]!.path);
    // the SVG of a background diagram is transparent (the renderers lay it over the picture)
    expect(await readFile(join(filesDir, svgRel((ok.body as LrnDiagramDto).svgPath)), 'utf8')).not.toContain('<rect width="640" height="400"');
  });

  it('the record rule: teacher B neither lists, reads nor changes teacher A\'s diagram; the owner sees every one', async (t) => {
    need(t);
    const a = (await h!.call('POST', LEARNING_PATHS.diagrams, { token: teacherA(), body: { title: 'رسم أ', spec: SPEC } })).body as LrnDiagramDto;
    const b = (await h!.call('POST', LEARNING_PATHS.diagrams, { token: teacherB(), body: { title: 'رسم ب', spec: SPEC } })).body as LrnDiagramDto;
    expect(b.ownerTeacher).toEqual({ id: world.teacherB, name: 'منى خالد' });
    const listB = (await h!.call('GET', LEARNING_PATHS.diagrams, { token: teacherB() })).body as LrnDiagramDto[];
    expect(listB.map((x) => x.id)).toEqual([b.id]);
    expect(await h!.call('GET', LEARNING_PATHS.diagram(a.id), { token: teacherB() })).toMatchObject({ status: 404, code: 'learn_item_not_found' });
    expect(await h!.call('PUT', LEARNING_PATHS.diagram(a.id), { token: teacherB(), body: { spec: { ...SPEC, width: 700 } } })).toMatchObject({ status: 404, code: 'learn_item_not_found' });
    const all = (await h!.call('GET', LEARNING_PATHS.diagrams, { token: owner() })).body as LrnDiagramDto[];
    expect(all.map((x) => x.id)).toEqual(expect.arrayContaining([a.id, b.id]));
    const q = (await h!.call('GET', `${LEARNING_PATHS.diagrams}?q=${encodeURIComponent('رسم ب')}`, { token: owner() })).body as LrnDiagramDto[];
    expect(q.map((x) => x.id)).toEqual([b.id]);
    // a user without learning:teach
    expect((await h!.call('GET', LEARNING_PATHS.diagrams, { token: as(world.assistant) })).status).toBe(403);
  });

  it('a molecule: the canonical SMILES and its stored SVG (the same structure twice = one row); unreadable → 422 {reason}', async (t) => {
    need(t);
    const r = await h!.call('POST', LEARNING_PATHS.molecules, { token: teacherA(), body: { smiles: 'OC(=O)c1ccccc1' } });
    expect(r.status, r.text).toBe(200);
    const m = r.body as LrnMoleculeDto;
    expect(m.svgPath).toMatch(/^\/files\/t1\/lrn\/[0-9a-f]{2}\/[0-9a-f]{64}\.svg$/);
    const svg = await readFile(join(filesDir, svgRel(m.svgPath)), 'utf8');
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(svg).not.toMatch(/style|class=|onload|<script/);
    const again = (await h!.call('POST', LEARNING_PATHS.molecules, { token: teacherB(), body: { smiles: 'c1ccccc1C(O)=O' } })).body as LrnMoleculeDto;
    expect(again).toEqual(m);
    expect(await h!.call('POST', LEARNING_PATHS.molecules, { token: teacherA(), body: { smiles: 'C1CC' } })).toMatchObject({ status: 422, code: 'learn_molecule_invalid', json: { details: { reason: 'unreadable' } } });
    expect(await h!.call('POST', LEARNING_PATHS.molecules, { token: teacherA(), body: { smiles: 'CCO', molfile: 'x' } })).toMatchObject({ status: 422, code: 'validation' });
  });

  it('security review #1: the star SMILES answers 422 at once; the center\'s day of drawings → 429 learn_molecule_limit', async (t) => {
    need(t);
    const tag = (i: number) => (i < 10 ? String(i) : `%${i}`);
    const star = (n: number) => `${Array.from({ length: n }, (_, i) => `C${tag(i + 1)}`).join('')}C${Array.from({ length: n }, (_, i) => tag(i + 1)).join('')}`;
    for (const [n, reason] of [[20, 'too_many_neighbours'], [36, 'too_many_rings'], [99, 'too_many_rings']] as const) {
      const t0 = performance.now();
      const r = await h!.call('POST', LEARNING_PATHS.molecules, { token: teacherA(), body: { smiles: star(n).slice(0, 1000) } });
      expect(r, `star ${n}`).toMatchObject({ status: 422, code: 'learn_molecule_invalid', json: { details: { reason } } });
      expect(performance.now() - t0, `star ${n}`).toBeLessThan(1500);
    }
    try {
      // the day's drawings used up: a drawing answers 429; a text refused on its own (no drawing) still answers 422
      for (;;) {
        try {
          moleculeDaily.take(1);
        } catch {
          break;
        }
      }
      expect(await h!.call('POST', LEARNING_PATHS.molecules, { token: teacherA(), body: { smiles: 'CCN' } })).toMatchObject({ status: 429, code: 'learn_molecule_limit', json: { details: { limit: 300 } } });
      expect(await h!.call('POST', LEARNING_PATHS.molecules, { token: teacherA(), body: { smiles: star(36) } })).toMatchObject({ status: 422, json: { details: { reason: 'too_many_rings' } } });
      moleculeDaily.clear();
      for (let i = 0; i < 10; i++) moleculeDaily.timedOut(1);
      expect(await h!.call('POST', LEARNING_PATHS.molecules, { token: teacherA(), body: { smiles: 'CCN' } })).toMatchObject({ status: 429, code: 'learn_molecule_limit' });
    } finally {
      moleculeDaily.clear();
    }
    expect((await h!.call('POST', LEARNING_PATHS.molecules, { token: teacherA(), body: { smiles: 'CCN' } })).status).toBe(200);
  });

  it('security review #14d: the size counted as PostgreSQL counts it; a refused spec and a failed write leave no SVG row counted', async (t) => {
    need(t);
    // jsonbTextBytes = octet_length(value::jsonb::text), on values the database stores
    const label = { kind: 'label', at: [100, 100], text: 'م'.repeat(130), color: 'ink', size: 'md', anchor: 'start' };
    const corpus: unknown[] = [
      SPEC, { ...SPEC, shapes: Array.from({ length: 40 }, () => label) },
      { ...SPEC, shapes: [{ kind: 'freehand', points: [[1e-7, 1.5e-7], [0.1, 4096], [5e-324, 3.25], [1e-6, 0.000123]], color: 'ink', stroke: 1 }] },
      { a: 'a"b\\\n\t\u0001\u001f\u007f😀/</script>', b: [true, false, null, -1.5, 0], c: {}, d: [], 'مفتاح': 'قيمة' },
    ];
    for (const v of corpus) {
      const db = Number(((await world.db.execute(sql`select octet_length(${JSON.stringify(v)}::jsonb::text) as n`)).rows[0] as { n: number }).n);
      expect(jsonbTextBytes(v), JSON.stringify(v).slice(0, 60)).toBe(db);
    }
    const media = async () => (await world.db.execute(sql`select count(*)::int as n, coalesce(sum(stored_bytes), 0)::bigint as b from lrn_media`)).rows[0];
    const diagrams = async () => (await world.db.execute(sql`select count(*)::int as n from lrn_diagram_versions`)).rows[0];
    // 300 Arabic labels: under 64 KB as JSON.stringify counts, over as the database does → 422 at once, nothing written
    const big = { ...SPEC, shapes: Array.from({ length: 300 }, () => label) };
    expect(JSON.stringify(big).length).toBeLessThan(LRN_DIAGRAM_LIMITS.specBytes);
    const [m0, d0] = [await media(), await diagrams()];
    expect(await h!.call('POST', LEARNING_PATHS.diagrams, { token: teacherA(), body: { spec: big } })).toMatchObject({ status: 422, code: 'learn_diagram_invalid' });
    expect([await media(), await diagrams()]).toEqual([m0, d0]);
    // a write that fails after the SVG's row (here: the version's insert refused by a trigger) rolls the row back too
    const d = (await h!.call('POST', LEARNING_PATHS.diagrams, { token: teacherA(), body: { spec: { ...SPEC, width: 671 } } })).body as LrnDiagramDto;
    await world.db.execute(sql.raw(`create or replace function ecms_test_refuse() returns trigger language plpgsql as $$ begin raise exception 'refused by the spec'; end $$;
      create trigger ecms_test_refuse before insert on lrn_diagram_versions for each row execute function ecms_test_refuse()`));
    try {
      const [m1, d1] = [await media(), await diagrams()];
      for (const [method, path, spec] of [['POST', LEARNING_PATHS.diagrams, { ...SPEC, width: 672 }], ['PUT', LEARNING_PATHS.diagram(d.id), { ...SPEC, width: 673 }]] as const) {
        const r = await h!.call(method, path, { token: teacherA(), body: { spec } });
        expect(r.status, `${method} ${r.text}`).toBe(500);
        expect([await media(), await diagrams()], method).toEqual([m1, d1]);
      }
    } finally {
      await world.db.execute(sql.raw('drop trigger if exists ecms_test_refuse on lrn_diagram_versions; drop function if exists ecms_test_refuse()'));
    }
    // and the same writes go through once nothing refuses them
    expect((await h!.call('PUT', LEARNING_PATHS.diagram(d.id), { token: teacherA(), body: { spec: { ...SPEC, width: 673 } } })).body).toMatchObject({ currentVersion: 2 });
  });

  it('the quota: a diagram past learningStorageBytes → 409 learn_quota_exceeded, nothing written', async (t) => {
    need(t);
    world.tenant.limits = { learningStorageBytes: 1 } as never;
    const before = (await world.db.execute(sql`select count(*)::int as n from lrn_diagrams`)).rows;
    const r = await h!.call('POST', LEARNING_PATHS.diagrams, { token: teacherA(), body: { spec: { ...SPEC, width: 641 } } });
    expect(r).toMatchObject({ status: 409, code: 'learn_quota_exceeded' });
    expect((await world.db.execute(sql`select count(*)::int as n from lrn_diagrams`)).rows).toEqual(before);
  });

  it('the content check: callout / diagram / molecule accepted where they belong, resolved against this center', async (t) => {
    need(t);
    const d = (await h!.call('POST', LEARNING_PATHS.diagrams, { token: teacherA(), body: { spec: { ...SPEC, width: 660 } } })).body as LrnDiagramDto;
    const m = (await h!.call('POST', LEARNING_PATHS.molecules, { token: teacherA(), body: { smiles: 'CC(=O)O' } })).body as LrnMoleculeDto;
    const pic = await picture(500, 300);
    const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
    const good = {
      type: 'doc', schemaVersion: 1, content: [
        { type: 'callout', attrs: { tone: 'warning' }, content: [para('انتبه لاتجاه التيار'), { type: 'blockMath', attrs: { latex: 'V = IR' } }] },
        { type: 'diagram', attrs: { diagramId: d.id, version: 1, alt: 'دائرة كهربية بسيطة', width: 75 } },
        { type: 'molecule', attrs: { smiles: m.smiles, mediaId: m.mediaId, alt: 'حمض الأسيتيك', width: 'auto' } },
        { type: 'image', attrs: { mediaId: pic.id, alt: 'صورة', width: 50 } },
      ],
    };
    const check = (doc: unknown, kind = 'lessonBody') => h!.call('POST', LEARNING_PATHS.contentCheck, { token: teacherA(), body: { doc, kind } });
    expect((await check(good)).body).toEqual({ ok: true, issues: [] });
    for (const kind of ['description', 'stem', 'explanation', 'instructions', 'preview']) expect((await check(good, kind)).body, kind).toEqual({ ok: true, issues: [] });
    // a choice: a diagram and a molecule, never a callout
    expect((await check({ ...good, content: good.content.slice(1) }, 'choice')).body).toEqual({ ok: true, issues: [] });
    expect((await check({ ...good, content: [good.content[0]] }, 'choice')).body).toMatchObject({ ok: false, issues: [{ code: 'schema' }] });
    // a callout inside a callout, and a cloze blank outside a stem: the schema refuses them (p9b-int: since quiz2's merge a
    // stem takes a blank — LRN_DOC_NODES_ON is quiz2's blank + depth's nodes; the question service keeps it to a cloze)
    const blankDoc = { type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', content: [{ type: 'blank', attrs: { id: 'b1' } }] }] };
    expect((await check({ type: 'doc', schemaVersion: 1, content: [{ type: 'callout', attrs: { tone: 'note' }, content: [good.content[0]] }] })).body).toMatchObject({ ok: false });
    for (const kind of ['lessonBody', 'choice', 'explanation']) expect((await check(blankDoc, kind)).body, kind).toMatchObject({ ok: false, issues: [{ code: 'schema' }] });
    expect((await check(blankDoc, 'stem')).body).toEqual({ ok: true, issues: [] });
    // resolution against this center
    const bad = {
      type: 'doc', schemaVersion: 1, content: [
        { type: 'diagram', attrs: { diagramId: d.id, version: 7, alt: 'نسخة غير موجودة', width: 50 } },
        { type: 'diagram', attrs: { diagramId: 999_999, version: 1, alt: 'رسم غير موجود', width: 50 } },
        { type: 'molecule', attrs: { smiles: 'CCO', mediaId: pic.id, alt: 'ليست صيغة', width: 50 } },
        { type: 'image', attrs: { mediaId: m.mediaId, alt: 'ليست صورة', width: 50 } },
      ],
    };
    const r = (await check(bad)).body as { ok: boolean; issues: { path: string; code: string }[] };
    expect(r.ok).toBe(false);
    expect(r.issues.map((i) => [i.path, i.code])).toEqual([['content.3', 'media_unknown'], ['content.2', 'media_unknown'], ['content.0', 'media_unknown'], ['content.1', 'media_unknown']]);
  });

  it('security review #10: a teacher-limited author references only their own teacher\'s or the center\'s pictures, drawings and diagrams; another\'s answers like a missing id', async (t) => {
    need(t);
    // teacher B's picture, diagram and molecule; a picture of the center (the owner's: no owner teacher)
    const bPic = await picture(410, 230, world.teacherB_user);
    const bDiagram = (await h!.call('POST', LEARNING_PATHS.diagrams, { token: teacherB(), body: { spec: { ...SPEC, width: 611 } } })).body as LrnDiagramDto;
    const bMol = (await h!.call('POST', LEARNING_PATHS.molecules, { token: teacherB(), body: { smiles: 'CC(C)O' } })).body as LrnMoleculeDto;
    const centerPic = await picture(420, 240, world.users.owner);
    const aPic = await picture(430, 250);
    const owners = async (ids: number[]) => Object.fromEntries(((await world.db.execute(sql`select id, owner_teacher_id as o from lrn_media where id = any(${`{${ids.join(',')}}`}::int[])`)).rows as { id: number; o: number | null }[]).map((r) => [Number(r.id), r.o === null ? null : Number(r.o)]));
    expect(await owners([bPic.id, bMol.mediaId, centerPic.id, aPic.id])).toEqual({ [bPic.id]: world.teacherB, [bMol.mediaId]: world.teacherB, [centerPic.id]: null, [aPic.id]: world.teacherA });

    const doc = (...content: unknown[]) => ({ type: 'doc', schemaVersion: 1, content });
    const img = (id: number) => ({ type: 'image', attrs: { mediaId: id, alt: 'صورة', width: 50 } });
    const check = (body: unknown, token = teacherA()) => h!.call('POST', LEARNING_PATHS.contentCheck, { token, body: { doc: body, kind: 'lessonBody' } });
    const missing = 2_000_000;
    // another teacher's picture / molecule drawing / diagram: the same answer as an id that does not exist
    const r = (await check(doc(img(bPic.id), img(missing), { type: 'molecule', attrs: { smiles: bMol.smiles, mediaId: bMol.mediaId, alt: 'م', width: 50 } },
      { type: 'molecule', attrs: { smiles: 'CCO', mediaId: missing, alt: 'م', width: 50 } },
      { type: 'diagram', attrs: { diagramId: bDiagram.id, version: 1, alt: 'ر', width: 50 } }, { type: 'diagram', attrs: { diagramId: missing, version: 1, alt: 'ر', width: 50 } }))).body as { ok: boolean; issues: { path: string; code: string; message: string }[] };
    expect(r.ok).toBe(false);
    const byPath = Object.fromEntries(r.issues.map((i) => [i.path, i]));
    for (const [theirs, unknown, id] of [['content.0', 'content.1', bPic.id], ['content.2', 'content.3', bMol.mediaId], ['content.4', 'content.5', bDiagram.id]] as const) {
      expect(byPath[theirs]?.code, theirs).toBe('media_unknown');
      expect(byPath[theirs]!.message.replace(String(id), '#'), theirs).toBe(byPath[unknown]!.message.replace(String(missing), '#'));
    }
    // their own, the center's: fine; B with its own: fine; the owner (not limited): anything of the center
    expect((await check(doc(img(aPic.id), img(centerPic.id)))).body).toEqual({ ok: true, issues: [] });
    expect((await check(doc(img(bPic.id), { type: 'diagram', attrs: { diagramId: bDiagram.id, version: 1, alt: 'ر', width: 50 } }), teacherB())).body).toEqual({ ok: true, issues: [] });
    expect((await check(doc(img(bPic.id), img(aPic.id), { type: 'diagram', attrs: { diagramId: bDiagram.id, version: 1, alt: 'ر', width: 50 } }), owner())).body).toEqual({ ok: true, issues: [] });
    // a real write: A's course description with B's picture → 422; the course cover → 422 media_unknown
    const c = await h!.call('POST', LEARNING_PATHS.courses, { token: teacherA(), body: { title: { ar: 'فيزياء أ', en: '' } } });
    expect(c.status, c.text).toBe(201);
    const course = c.body as { id: number; rowVersion: number };
    expect(await h!.call('PATCH', LEARNING_PATHS.course(course.id), { token: teacherA(), body: { rowVersion: course.rowVersion, description: doc(img(bPic.id)) } }))
      .toMatchObject({ status: 422, code: 'learn_content_invalid', json: { details: { issues: [{ path: 'description.content.0', code: 'media_unknown' }] } } });
    expect(await h!.call('PATCH', LEARNING_PATHS.course(course.id), { token: teacherA(), body: { rowVersion: course.rowVersion, coverMediaId: bPic.id } })).toMatchObject({ status: 422 });
    expect((await h!.call('PATCH', LEARNING_PATHS.course(course.id), { token: teacherA(), body: { rowVersion: course.rowVersion, coverMediaId: centerPic.id } })).status).toBe(200);
    // a diagram over B's picture (its background, its raster copy): refused like a missing picture
    for (const body of [{ spec: { ...SPEC, width: 612, background: { mediaId: bPic.id } } }, { spec: { ...SPEC, width: 613 }, pngMediaId: bPic.id }]) {
      expect(await h!.call('POST', LEARNING_PATHS.diagrams, { token: teacherA(), body }), JSON.stringify(body).slice(0, 60)).toMatchObject({ status: 422, code: 'learn_diagram_invalid' });
    }
    // the same bytes stored by both teachers (a molecule both draw, a picture both upload): the row becomes the
    // center's, and both may use it
    const aMol = (await h!.call('POST', LEARNING_PATHS.molecules, { token: teacherA(), body: { smiles: 'CC(C)O' } })).body as LrnMoleculeDto;
    expect(aMol.mediaId).toBe(bMol.mediaId);
    const aSame = await picture(410, 230);
    expect(aSame.id).toBe(bPic.id);
    expect(await owners([bPic.id, bMol.mediaId])).toEqual({ [bPic.id]: null, [bMol.mediaId]: null });
    expect((await check(doc(img(bPic.id), { type: 'molecule', attrs: { smiles: aMol.smiles, mediaId: aMol.mediaId, alt: 'م', width: 50 } }))).body).toEqual({ ok: true, issues: [] });
    expect((await check(doc(img(bPic.id)), teacherB())).body).toEqual({ ok: true, issues: [] });
  });

  it('docMedia: a course\'s description with a diagram (over a picture) and a molecule; usedBy; their files are «in use»', async (t) => {
    need(t);
    const bg = await picture(640, 400);
    const raster = await picture(320, 200);
    const d = (await h!.call('POST', LEARNING_PATHS.diagrams, { token: teacherA(), body: { spec: { ...SPEC, width: 642, background: { mediaId: bg.id } }, pngMediaId: raster.id } })).body as LrnDiagramDto;
    const m = (await h!.call('POST', LEARNING_PATHS.molecules, { token: teacherA(), body: { smiles: 'O=C=O' } })).body as LrnMoleculeDto;
    const description = {
      type: 'doc', schemaVersion: 1, content: [
        { type: 'callout', attrs: { tone: 'tip' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'نصيحة' }] }] },
        { type: 'diagram', attrs: { diagramId: d.id, version: 1, alt: 'دائرة', width: 100 } },
        { type: 'molecule', attrs: { smiles: m.smiles, mediaId: m.mediaId, alt: 'ثاني أكسيد الكربون', width: 25 } },
      ],
    };
    const c = await h!.call('POST', LEARNING_PATHS.courses, { token: owner(), body: { title: { ar: 'كيمياء', en: '' } } });
    expect(c.status, c.text).toBe(201);
    const id = (c.body as { id: number; rowVersion: number }).id;
    const p = await h!.call('PATCH', LEARNING_PATHS.course(id), { token: owner(), body: { rowVersion: (c.body as { rowVersion: number }).rowVersion, description } });
    expect(p.status, p.text).toBe(200);
    const course = await h!.call('GET', LEARNING_PATHS.course(id), { token: owner() });
    const media = (course.body as { docMedia: Record<string, { w: number; path: string }[]> }).docMedia;
    expect(media[`d${d.id}v1`]).toEqual([{ w: 642, path: d.svgPath }, ...bg.variants!.map((v) => ({ w: v.w, path: v.path }))]);
    expect(media[String(m.mediaId)]).toEqual([{ w: expect.any(Number), path: m.svgPath }]);
    expect((await h!.call('GET', LEARNING_PATHS.diagram(d.id), { token: teacherA() })).body).toMatchObject({ usedBy: 1 });
    // «ملفات التعلّم»: the diagram's SVG, its raster and its background, and the molecule's SVG are in use
    const svgId = Number(((await world.db.execute(sql`select id from lrn_media where variants->0->>'path' = ${d.svgPath}`)).rows[0] as { id: number }).id);
    for (const id of [svgId, raster.id, bg.id, m.mediaId]) {
      expect(await h!.call('DELETE', LEARNING_PATHS.mediaItem(id), { token: owner() }), String(id)).toMatchObject({ status: 409, code: 'learn_media_in_use' });
    }
  });
});
