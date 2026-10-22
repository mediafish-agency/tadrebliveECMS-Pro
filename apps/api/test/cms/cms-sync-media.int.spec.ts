/**
 * cli/cms-sync.ts's media step (Phase 7 P7-C, docs/PHASE7-PLAN.md §C.5) on a throw-away platform database seeded as
 * `migrate` seeds an empty CMS, with a fixture manifest (two screenshots, a tiny silent loop clip, a spare picture) whose
 * files sit in a temporary media directory, and the real seed changed to use them: the about page gains a feature-rows
 * section (a framed screenshot; a phone shot looping the clip) through `SeedPage.media` (`m.ref(key)`), and a help
 * article a Markdown figure `![…](media:<key> "browser: …")`.
 *  - the dry run predicts exactly what --apply does: the same action for every item, the ids it will create, nothing
 *    written (row counts and hashes), the server's checks run on the files;
 *  - --apply writes the files (content-addressed, before its transaction), the rows (source `cms_sync`, the video's
 *    poster), then the documents with the library ids and the Markdown with the deterministic file paths; a rerun is
 *    every item `unchanged`;
 *  - an alt text an admin edited in the console is `skipped` (who), an untouched one `update`d; a deleted item `revive`d
 *    with its files;
 *  - a missing file (or a changed one) is `missing`: exit 1, --apply refuses and writes nothing — unless
 *    --allow-missing-media; a key the manifest does not have: a warning, --apply refuses unless --allow-missing-media;
 *  - --only media; the CLI's --media-dir / --allow-missing-media.
 * Skipped when the local Postgres is not reachable.
 */
import { TEST_FILES_DIR } from './cms-test-env.js';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { L, SitePageDoc } from '@ecms/shared';
import { cmsSync, defaultSyncSeed, runCmsSync, type CmsSyncOptions, type CmsSyncOutcome, type CmsSyncSeed } from '../../src/cli/cms-sync.js';
import { registerCmsHooks } from '../../src/cms/hooks.js';
import { section } from '../../src/cms/seed/kit.js';
import { NO_MEDIA_CONTEXT, seedCms, seedMarkdown, type SeedMedia, type SeedMediaItem, type SeedPage, type SeedPost } from '../../src/cms/seed/index.js';
import { MediaService } from '../../src/core/media/media.service.js';
import type { AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { cmsMedia, cmsPageVersions, cmsPages, cmsPosts, cmsSyncState } from '../../src/db/platform.schema.js';
import { removeTestFilesDir } from './cms-test-env.js';
import { asAdmin, fakeSite, mkAdmin, openCmsDb, type FakeSite } from './fixtures.js';
import { mediaFixture, type MediaFixture } from './seed-media-fixture.js';

const cms = await openCmsDb();
const { db } = cms;
const media = new MediaService();
const L2 = (ar: string, en: string): L => ({ ar, en });
const SHEET = 'feat.attendance.sheet.desk.ar';
const SCAN = 'feat.attendance.scan.phone.ar';
const CLIP = 'feat.attendance.scan.clip';
const SPARE = 'spare.picture';
const ARTICLE = 'take-attendance';

/** The about page with a section of real screenshots, through the library (SeedPage.media). */
function withShots(p: SeedPage, extraKey?: string): SeedPage {
  const build = (m: SeedMedia): SitePageDoc => ({
    ...p.doc,
    sections: [...p.doc.sections, section('aboutshots', 'feature-rows', 'alternate', {
      title: L2('من داخل النظام', 'Inside the system'), subtitle: L2('', ''),
      items: [
        { title: L2('كشف الحضور', 'The attendance sheet'), text: L2('', ''), bullets: [], media: m.ref(SHEET), mock: null, link: null, before: L2('', ''), frame: 'browser', framePath: '/attendance', clip: null },
        { title: L2('مسح البطاقة', 'The card scan'), text: L2('', ''), bullets: [], media: m.ref(SCAN), mock: null, link: null, before: L2('', ''), frame: 'phone', framePath: null, clip: m.ref(CLIP) },
        ...(extraKey ? [{ title: L2('صورة', 'A picture'), text: L2('', ''), bullets: [], media: m.ref(extraKey), mock: null, link: null, before: L2('', ''), frame: 'none' as const, framePath: null, clip: null }] : []),
      ],
    }, { band: 'white' })],
  });
  return { ...p, media: build };
}

/**
 * The real seed + the fixture manifest; `items` changes the manifest, `extraKey` names one more key on the about page.
 * Phase 7 (P7-E): the real seed's own pictures (the pages' media builders, the posts' figures) are not in the fixture
 * manifest, so they are left out exactly as a run without the media writes them (a page's `doc`, the Markdown
 * resolved with no library); the about page and the article then carry the fixture's.
 */
function seedWith(fx: MediaFixture, o: { items?: (l: SeedMediaItem[]) => SeedMediaItem[]; extraKey?: string } = {}): CmsSyncSeed {
  const base = defaultSyncSeed();
  const plain = (b: L): L => L2(seedMarkdown(b.ar, NO_MEDIA_CONTEXT), seedMarkdown(b.en, NO_MEDIA_CONTEXT));
  const pagesList = base.pages.map((p): SeedPage => (p.slug === 'about' ? withShots(p, o.extraKey) : { ...p, media: undefined }));
  const postsList: SeedPost[] = base.posts.map((p) => {
    const body = plain(p.body);
    return p.kind === 'help' && p.slug === ARTICLE
      ? { ...p, body: L2(`${body.ar}\n\n![كشف الحضور بعد الحفظ](media:${SHEET} "browser: الكشف بعد الحفظ")`, `${body.en}\n\n![The sheet after saving](media:${SHEET} "browser: The sheet")`) }
      : { ...p, body };
  });
  const items = structuredClone(fx.items);
  return { ...base, pages: pagesList, posts: postsList, media: o.items ? o.items(items) : items };
}

describe.skipIf(!cms.up)('cms-sync media step (integration, throw-away platform DB)', () => {
  let fx: MediaFixture;
  let site: FakeSite;
  let admin: AuthUser;
  const lines: string[] = [];

  beforeAll(async () => {
    await seedCms({ db, mediaDir: null }); // seed v1, no media
    fx = mediaFixture();
    site = await fakeSite(cms.observer);
    admin = await mkAdmin(db, 'سارة المحررة');
    registerCmsHooks();
  });

  afterAll(async () => {
    await site?.close();
    fx?.remove();
    await cms.end();
    removeTestFilesDir();
  }, 60_000);

  const sync = (opts: Partial<CmsSyncOptions> = {}): Promise<CmsSyncOutcome> => {
    lines.length = 0;
    return runCmsSync({ db, out: (l) => lines.push(l), mediaDir: fx.dir, ...opts });
  };
  // Phase 9b (item 7): help/kiosk-tablet is `held` in every plan here (no center in the setting `apps`): cms-sync-held.int.spec.ts
  const plan = (r: CmsSyncOutcome) => Object.fromEntries(r.items.filter((i) => i.action !== 'unchanged' && i.action !== 'held').map((i) => [`${i.type}:${i.key}`, i.action]));
  const mediaPlan = (r: CmsSyncOutcome) => Object.fromEntries(r.items.filter((i) => i.type === 'media').map((i) => [i.key, `${i.action}${i.media?.id ? `#${i.media.id}` : ''}`]));
  const TABLES = ['cms_media', 'cms_pages', 'cms_page_versions', 'cms_globals', 'cms_posts', 'cms_sync_state', 'site_state'];
  const snapshot = async () => {
    const out: Record<string, unknown> = {};
    for (const t of TABLES) out[t] = (await cms.observer.query(`select count(*)::int as n, coalesce(md5(string_agg(x::text, '|' order by x::text)), '') as h from ${t} x`)).rows[0];
    return out;
  };
  const row = async (sha: string) => (await db.select().from(cmsMedia).where(eq(cmsMedia.sha256, sha)))[0];
  const item = (key: string) => fx.items.find((i) => i.key === key)!;
  const filePath = (publicPath: string) => join(TEST_FILES_DIR, publicPath.replace(/^\/files\//, ''));
  const liveAbout = async () => {
    const [p] = await db.select().from(cmsPages).where(eq(cmsPages.slug, 'about'));
    const [v] = await db.select({ doc: cmsPageVersions.doc }).from(cmsPageVersions).where(eq(cmsPageVersions.id, p!.publishedVersionId!));
    return v!.doc as SitePageDoc;
  };

  it('a dry run predicts the media and the documents that use them, and writes nothing', async () => {
    const before = await snapshot();
    const r = await sync({ seed: seedWith(fx) });
    expect(r.code, lines.join('\n')).toBe(0);
    expect(plan(r)).toEqual({ [`media:${SHEET}`]: 'create', [`media:${SCAN}`]: 'create', [`media:${CLIP}`]: 'create', [`media:${SPARE}`]: 'create', 'page:about': 'update', [`post:help/${ARTICLE}`]: 'update' });
    expect(r.items.every((i) => !i.issues.length)).toBe(true);
    expect(lines.some((l) => /create +feat\.attendance\.scan\.clip: video 64×36 1000 ms — #\d+ predicted/.test(l)), lines.join('\n')).toBe(true);
    expect(await snapshot()).toEqual(before);
    // nothing stored either
    expect(existsSync(join(TEST_FILES_DIR, 'p'))).toBe(false);
  });

  it('a refused --apply (one item\'s file is not the manifest\'s) writes NO file and nothing in the database (P7-Q)', async () => {
    const before = await snapshot();
    // one byte of the spare picture's file flipped in the directory (its size kept): its sha256 is no longer the manifest's
    const file = join(fx.dir, item(SPARE).files[0]!.file);
    const good = readFileSync(file);
    const flipped = Buffer.from(good);
    flipped[flipped.length >> 1] ^= 0xff;
    writeFileSync(file, flipped);
    const r = await sync({ seed: seedWith(fx), apply: true }).finally(() => writeFileSync(file, good));
    expect(r.code).toBe(1);
    expect(lines.some((l) => l.startsWith('refused:') && l.includes(SPARE) && l.endsWith('nothing was written')), lines.join('\n')).toBe(true);
    expect(await snapshot()).toEqual(before);
    // the three good items' files were checked, never stored: an incomplete media-ship leaves no orphans
    expect(existsSync(join(TEST_FILES_DIR, 'p'))).toBe(false);
  });

  it('--apply does exactly what the dry run said: the files, the rows (cms_sync), the documents with the ids, the Markdown paths', async () => {
    const dry = await sync({ seed: seedWith(fx) });
    const r = await sync({ seed: seedWith(fx), apply: true });
    expect(r.code, lines.join('\n')).toBe(0);
    expect(plan(r)).toEqual(plan(dry));
    expect(mediaPlan(r)).toEqual(mediaPlan(dry)); // the predicted ids were the real ones
    const sheet = (await row(item(SHEET).sha256))!;
    const scan = (await row(item(SCAN).sha256))!;
    const clip = (await row(item(CLIP).sha256))!;
    expect(sheet).toMatchObject({ kind: 'image', source: 'cms_sync', alt: item(SHEET).alt, createdBy: null, deletedAt: null });
    expect(clip).toMatchObject({ kind: 'video', mime: 'video/mp4', durationMs: 1000, posterMediaId: scan.id, source: 'cms_sync' });
    for (const v of [...sheet.variants, ...clip.variants]) expect(existsSync(filePath(v.path)), v.path).toBe(true);
    // the stored video is the checked one (its address)
    expect(createHash('sha256').update(readFileSync(filePath(clip.variants[0]!.path))).digest('hex')).toBe(clip.sha256);
    const shots = (await liveAbout()).sections.find((s) => s.id === 'aboutshots')!.data as { items: { media: { mediaId: number } | null; clip: { mediaId: number } | null }[] };
    expect(shots.items.map((i) => [i.media?.mediaId, i.clip?.mediaId ?? null])).toEqual([[sheet.id, null], [scan.id, clip.id]]);
    const [post] = await db.select().from(cmsPosts).where(and(eq(cmsPosts.kind, 'help'), eq(cmsPosts.slug, ARTICLE)));
    expect(post!.bodyPublished!.ar).toContain(`![كشف الحضور بعد الحفظ](/files/p/${sheet.sha256.slice(0, 2)}/${sheet.sha256}-640.webp "browser: الكشف بعد الحفظ")`);
    // fingerprints of the media it wrote
    const fps = await db.select().from(cmsSyncState).where(eq(cmsSyncState.kind, 'media'));
    expect(fps.map((f) => f.key).sort()).toEqual([CLIP, SCAN, SHEET, SPARE].sort());
    expect(lines).toContain('audit: cms.sync');
  });

  it('a rerun: every item unchanged, nothing written', async () => {
    const before = await snapshot();
    const r = await sync({ seed: seedWith(fx) });
    expect(r.code).toBe(0);
    expect(plan(r)).toEqual({});
    const a = await sync({ seed: seedWith(fx), apply: true });
    expect(plan(a)).toEqual({});
    expect(lines.some((l) => l.startsWith('nothing to apply'))).toBe(true);
    expect(await snapshot()).toEqual(before);
  });

  it('an alt text an admin edited in the console is skipped (who); an untouched one is updated', async () => {
    const sheet = (await row(item(SHEET).sha256))!;
    await asAdmin(db, admin, () => media.update(sheet.id, { alt: L2('كشف الحضور كما كتبته المحررة', 'The editor’s own alt') }));
    const changed = (l: SeedMediaItem[]) => l.map((i) => (i.key === SHEET || i.key === SCAN ? { ...i, alt: { ar: `${i.alt.ar} الجديد`, en: `${i.alt.en}, new` } } : i));
    const r = await sync({ seed: seedWith(fx, { items: changed }) });
    expect(plan(r)).toEqual({ [`media:${SHEET}`]: 'skipped', [`media:${SCAN}`]: 'update' });
    expect(lines.find((l) => l.includes(`skipped`) && l.includes(SHEET))).toMatch(/edited by an admin: سارة المحررة/);
    const a = await sync({ seed: seedWith(fx, { items: changed }), apply: true });
    expect(a.code, lines.join('\n')).toBe(0);
    expect((await row(item(SHEET).sha256))!.alt).toEqual(L2('كشف الحضور كما كتبته المحررة', 'The editor’s own alt'));
    expect((await row(item(SCAN).sha256))!.alt.ar).toBe(`${item(SCAN).alt.ar} الجديد`);
  });

  it('a deleted item is revived with its files', async () => {
    const spare = (await row(item(SPARE).sha256))!;
    await asAdmin(db, admin, () => media.remove(spare.id));
    expect(existsSync(filePath(spare.variants[0]!.path))).toBe(false);
    const seed = () => seedWith(fx, { items: (l) => l.map((i) => (i.key === SHEET || i.key === SCAN ? { ...i, alt: { ar: `${i.alt.ar} الجديد`, en: `${i.alt.en}, new` } } : i)) });
    const dry = await sync({ seed: seed() });
    expect(plan(dry), lines.join('\n')).toEqual({ [`media:${SHEET}`]: 'skipped', [`media:${SPARE}`]: 'revive' });
    const r = await sync({ seed: seed(), apply: true });
    expect(r.code).toBe(0);
    expect((await row(item(SPARE).sha256))!).toMatchObject({ id: spare.id, deletedAt: null, source: 'cms_sync' });
    expect(existsSync(filePath(spare.variants[0]!.path))).toBe(true);
  });

  it('a missing or changed file: missing, exit 1, --apply refuses and writes nothing — unless --allow-missing-media', async () => {
    const extra: SeedMediaItem = { ...structuredClone(item(SPARE)), key: 'feat.new.picture', sha256: 'f'.repeat(64), files: [{ field: 'original', file: `${'e'.repeat(64)}.png`, sha256: 'e'.repeat(64), bytes: 10 }] };
    const seed = (allowAbout = true) => seedWith(fx, { items: (l) => [...l, extra], extraKey: allowAbout ? extra.key : undefined });
    const dry = await sync({ seed: seed() });
    expect(dry.code).toBe(1);
    expect(plan(dry)[`media:${extra.key}`]).toBe('missing');
    expect(lines.find((l) => l.includes(extra.key))).toMatch(/is not in /);
    const before = await snapshot();
    const r = await sync({ seed: seed(), apply: true });
    expect(r.code).toBe(1);
    expect(lines.some((l) => l.startsWith('refused:') && l.includes('missing'))).toBe(true);
    expect(await snapshot()).toEqual(before);
    // a file whose bytes changed since the manifest was written
    const changed = { ...structuredClone(item(SPARE)), key: 'feat.changed', sha256: 'd'.repeat(64) };
    const c = await sync({ seed: seedWith(fx, { items: (l) => [...l, { ...changed, files: [{ ...changed.files[0]!, bytes: changed.files[0]!.bytes + 1 }] }] }) });
    expect(plan(c)['media:feat.changed']).toBe('missing');
    // allowed: the item stays missing and the page's picture resolves to nothing
    const ok = await sync({ seed: seed(), apply: true, allowMissingMedia: true });
    expect(ok.code, lines.join('\n')).toBe(0);
    const shots = (await liveAbout()).sections.find((s) => s.id === 'aboutshots')!.data as { items: { media: unknown }[] };
    expect(shots.items[2]!.media).toBeNull();
  });

  it('a key the manifest does not have: a warning; --apply refuses unless --allow-missing-media; --only media', async () => {
    const seed = () => seedWith(fx, { extraKey: 'feat.not.in.manifest' });
    const dry = await sync({ seed: seed() });
    expect(dry.code).toBe(1);
    expect(lines.some((l) => l.startsWith('warning:') && l.includes('feat.not.in.manifest'))).toBe(true);
    expect((await sync({ seed: seed(), apply: true })).code).toBe(1);
    expect((await sync({ seed: seed(), allowMissingMedia: true })).code).toBe(0);
    const only = await sync({ seed: seedWith(fx), only: ['media'] });
    expect(new Set(only.items.map((i) => i.type))).toEqual(new Set(['media']));
  });

  it('the CLI takes --media-dir and --allow-missing-media; --only media', async () => {
    rmSync(join(fx.dir, 'nothing'), { force: true });
    await expect(cmsSync(['--media-dir', ''])).rejects.toThrow(/--media-dir needs a directory/);
    await expect(cmsSync(['--only', 'media,films'])).rejects.toThrow(/--only takes media, pages/);
    // the real (empty) manifest: the media step has nothing to do
    const ids = (await db.select({ id: cmsMedia.id }).from(cmsMedia).where(inArray(cmsMedia.sha256, fx.items.map((i) => i.sha256)))).length;
    expect(ids).toBe(4);
    expect(await cmsSync(['--only', 'media', '--media-dir', fx.dir, '--allow-missing-media'], { out: () => undefined })).toBe(0);
  });
});
