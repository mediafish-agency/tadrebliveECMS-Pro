/**
 * R5 (2026-10-22; cms/seed/gates.ts, docs/OPS.md §14 «Content held until the app ships»): cli/cms-sync.ts on a throw-away
 * platform database seeded as `migrate` seeds an empty CMS (every gate closed), synced to the REAL seed (no media):
 *  - the help article about the mobile app (`help/kiosk-tablet`, `requires: 'apps'`) is planned `held` («app not
 *    offered»): never created, never fingerprinted, counted in the audit; the privacy policy is the version the lawyer
 *    approved (its apps section held, §12 numbered §11) and its line says so;
 *  - `--include-app-content` (the CLI) or the platform setting `apps.mobile` listing a center opens the gate: the article
 *    is created and the policy gains §11 «تطبيقات ECMS Pro» and §12;
 *  - closed again: the article is held — in the CMS already, left as it is (never archived, even with
 *    --archive-removed) — and the privacy policy goes back to the approved text.
 * p9b-int: the gate `video` the same way for help article 23 «دروس الفيديو المحمي» (`help/protected-video`, `requires:
 * 'video'`): held («video not offered») until the platform setting `learning.video` gives protected video to a center
 * that has «التعلّم» (a video listing of a center learning does not list opens nothing), or `--include-video-content`.
 * Skipped when the local Postgres is not reachable.
 */
import './cms-test-env.js';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, type L, type SiteSection } from '@ecms/shared';
import { cmsSync, defaultSyncSeed, runCmsSync, type CmsSyncOptions, type CmsSyncOutcome, type CmsSyncSeed, type SyncItem } from '../../src/cli/cms-sync.js';
import { registerCmsHooks } from '../../src/cms/hooks.js';
import { seedCms, type SeedPage } from '../../src/cms/seed/index.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { cmsPageVersions, cmsPages, cmsPosts, cmsSyncState, platformAudit } from '../../src/db/platform.schema.js';
import type { PlatformConn } from '../../src/db/types.js';
import { removeTestFilesDir } from './cms-test-env.js';
import { fakeSite, openCmsDb, type FakeSite } from './fixtures.js';

const cms = await openCmsDb();
const { db } = cms;

/** The real seed without the media manifest and the pages' media builders (no media directory here, as cms-sync.int.spec.ts). */
const realSeed = (): CmsSyncSeed => {
  const base = defaultSyncSeed();
  return { ...base, media: [], pages: base.pages.map(({ media: _builder, ...rest }): SeedPage => rest) };
};

const APPS_AR = '### ١١. تطبيقات ECMS Pro';
const APPS_EN = '### 11. The ECMS Pro apps';
const HELD_LINE = 'app content: held — app not offered (the platform setting apps.mobile lists no center; --include-app-content publishes it)';
const VIDEO_HELD_LINE = 'video content: held — video not offered (the platform setting learning.video offers protected video to no center; --include-video-content publishes it)';

describe.skipIf(!cms.up)('cms-sync: the app content is held until the app ships (R5, integration)', () => {
  let site: FakeSite;
  const lines: string[] = [];

  beforeAll(async () => {
    await seedCms({ db, mediaDir: null }); // what migrate writes on an empty CMS: every gate closed
    site = await fakeSite(cms.observer);
    registerCmsHooks();
  });

  afterAll(async () => {
    await site?.close();
    await cms.end();
    removeTestFilesDir();
  }, 60_000);

  const sync = (opts: Partial<CmsSyncOptions> = {}): Promise<CmsSyncOutcome> => {
    lines.length = 0;
    return runCmsSync({ db, out: (l) => lines.push(l), seed: realSeed(), allowMissingMedia: true, ...opts });
  };
  const item = (r: CmsSyncOutcome, type: SyncItem['type'], key: string): SyncItem => {
    const i = r.items.find((x) => x.type === type && x.key === key);
    if (!i) throw new Error(`no ${type} ${key} in the plan`);
    return i;
  };
  const notUnchanged = (r: CmsSyncOutcome) => r.items.filter((i) => i.action !== 'unchanged').map((i) => `${i.action} ${i.type}:${i.key}`);
  const kiosk = async () => (await db.select().from(cmsPosts).where(and(eq(cmsPosts.kind, 'help'), eq(cmsPosts.slug, 'kiosk-tablet'))))[0];
  const video = async () => (await db.select().from(cmsPosts).where(and(eq(cmsPosts.kind, 'help'), eq(cmsPosts.slug, 'protected-video'))))[0];
  /** the privacy policy's live text (its rich-text section) */
  const privacyLive = async (): Promise<L> => {
    const [p] = await db.select().from(cmsPages).where(eq(cmsPages.slug, 'legal/privacy'));
    const [v] = await db.select().from(cmsPageVersions).where(eq(cmsPageVersions.id, p!.publishedVersionId!));
    return ((v!.doc as { sections: SiteSection[] }).sections[1] as SiteSection<'rich-text'>).data.body;
  };
  const setApps = (tenantIds: number[]) => putSetting('apps', { ...DEFAULT_PLATFORM_SETTINGS.apps, mobile: { allCenters: false, tenantIds } }, db as unknown as PlatformConn);
  const setLearning = (tenantIds: number[], videoIds: number[]) => putSetting('learning', {
    ...DEFAULT_PLATFORM_SETTINGS.learning, allCenters: false, tenantIds, video: { allCenters: false, tenantIds: videoIds },
  }, db as unknown as PlatformConn);

  it('the fresh seed holds it: no article; the privacy policy is the approved text, §1–§11 (version 2.0)', async () => {
    expect(await kiosk()).toBeUndefined();
    expect(await video()).toBeUndefined();
    const body = await privacyLive();
    expect(body.ar).not.toContain(APPS_AR);
    expect(body.en).not.toContain(APPS_EN);
    expect(body.ar).toContain('### ١١. التعديلات والتواصل');
    expect(body.en).toContain('### 11. Changes and contact');
    expect((await db.select().from(cmsPages).where(eq(cmsPages.slug, 'legal/privacy')))[0]!.legalVersion).toBe('2.0');
  });

  it('a dry run: help/kiosk-tablet held (app not offered), the privacy policy unchanged with its section held; exit 0', async () => {
    const r = await sync();
    expect(r.code).toBe(0);
    expect(notUnchanged(r)).toEqual(['held post:help/kiosk-tablet', 'held post:help/protected-video']);
    expect(item(r, 'post', 'help/kiosk-tablet')).toMatchObject({ action: 'held', note: 'app not offered', rowId: null });
    expect(item(r, 'post', 'help/protected-video')).toMatchObject({ action: 'held', note: 'video not offered', rowId: null });
    expect(item(r, 'page', 'legal/privacy')).toMatchObject({ action: 'unchanged', note: 'the section «11. The ECMS Pro apps» held (app not offered)' });
    expect(lines).toContain(HELD_LINE);
    expect(lines).toContain(VIDEO_HELD_LINE);
    expect(lines).toContain('  held              help/kiosk-tablet: app not offered');
    expect(lines).toContain('  held              help/protected-video: video not offered');
    expect(lines.some((l) => /^totals: 0 create, 0 update, \d+ unchanged, 0 skipped, 0 removed-from-seed, 2 held; 0 to archive$/.test(l))).toBe(true);
  });

  it('--apply never writes it (no row, no fingerprint) and audits it as held; a rerun is the same', async () => {
    const r = await sync({ apply: true });
    expect(r.code).toBe(0);
    expect(await kiosk()).toBeUndefined();
    expect(await db.select().from(cmsSyncState).where(eq(cmsSyncState.key, 'help/kiosk-tablet'))).toEqual([]);
    const audits = await db.select().from(platformAudit).where(eq(platformAudit.action, 'cms.sync'));
    expect(audits.at(-1)!.details).toMatchObject({ counts: { create: 0, update: 0, held: 2 }, held: ['post:help/kiosk-tablet', 'post:help/protected-video'] });
    const again = await sync({ apply: true });
    expect(item(again, 'post', 'help/kiosk-tablet').action).toBe('held');
    expect(lines).toContain('nothing to apply: the CMS already matches the seed (nothing was written)');
    expect(await kiosk()).toBeUndefined();
  });

  it('--include-app-content (the CLI): the article would be created and the privacy policy gain §11 and §12', async () => {
    const out: string[] = [];
    expect(await cmsSync(['--dry-run', '--include-app-content', '--only', 'pages,posts'], { out: (l) => out.push(l) })).toBe(0);
    expect(out).toContain('app content: published (--include-app-content)');
    expect(out.some((l) => /^ {2}create {12}help\/kiosk-tablet: «جهاز لوحي للحضور الذاتي/.test(l))).toBe(true);
    expect(out.some((l) => /^ {2}update {12}legal\/privacy: sections ~legalprivacybody\(body\)$/.test(l))).toBe(true);
    expect(out).toContain('  held              help/protected-video: video not offered');
    expect(out.filter((l) => /^ {2}(create|update|skipped|held) /.test(l))).toHaveLength(3);
    expect(await kiosk()).toBeUndefined(); // a dry run
  });

  it('the platform setting apps.mobile listing a center opens it: --apply creates the article and publishes §11 «تطبيقات ECMS Pro»', async () => {
    await setApps([7]);
    const r = await sync({ apply: true });
    expect(r.code).toBe(0);
    expect(lines).toContain('app content: published (the platform setting apps.mobile lists 1 center(s))');
    expect(notUnchanged(r)).toEqual(['update page:legal/privacy', 'create post:help/kiosk-tablet', 'held post:help/protected-video']);
    expect((await kiosk())!.status).toBe('published');
    const body = await privacyLive();
    expect(body.ar).toContain(APPS_AR);
    expect(body.ar).toContain('### ١٢. التعديلات والتواصل');
    expect(body.en).toContain(APPS_EN);
    expect(body.en).toContain('### 12. Changes and contact');
  });

  it('closed again: the live article is held and left as it is — never archived, even with --archive-removed; the policy goes back to the approved text', async () => {
    await setApps([]);
    const id = (await kiosk())!.id;
    const dry = await sync({ archiveRemoved: true });
    expect(dry.code).toBe(0);
    expect(item(dry, 'post', 'help/kiosk-tablet')).toMatchObject({ action: 'held', archive: false, note: `app not offered — in the CMS already (#${id}, live): left as it is` });
    expect(notUnchanged(dry)).toEqual(['update page:legal/privacy', 'held post:help/kiosk-tablet', 'held post:help/protected-video']);
    const r = await sync({ apply: true, archiveRemoved: true });
    expect(r.code).toBe(0);
    expect((await kiosk())).toMatchObject({ id, status: 'published' });
    const body = await privacyLive();
    expect(body.ar).not.toContain(APPS_AR);
    expect(body.en).toContain('### 11. Changes and contact');
  });

  it('p9b-int: --include-video-content (the CLI): help/protected-video would be created; nothing else changes', async () => {
    const out: string[] = [];
    expect(await cmsSync(['--dry-run', '--include-video-content', '--only', 'pages,posts'], { out: (l) => out.push(l) })).toBe(0);
    expect(out).toContain('video content: published (--include-video-content)');
    expect(out.some((l) => /^ {2}create {12}help\/protected-video: «دروس الفيديو المحمي/.test(l))).toBe(true);
    expect(out.filter((l) => /^ {2}(create|update|skipped) /.test(l))).toHaveLength(1);
    expect(await video()).toBeUndefined(); // a dry run
  });

  it('p9b-int: a video listing of a center «التعلّم» does not list opens nothing; listed for both, --apply creates help/protected-video', async () => {
    await setLearning([], [7]);
    expect(item(await sync(), 'post', 'help/protected-video')).toMatchObject({ action: 'held', note: 'video not offered' });
    expect(lines).toContain(VIDEO_HELD_LINE);
    await setLearning([7], [7]);
    const r = await sync({ apply: true });
    expect(r.code).toBe(0);
    expect(lines).toContain('video content: published (the platform setting learning.video lists 1 center(s))');
    expect(notUnchanged(r)).toEqual(['held post:help/kiosk-tablet', 'create post:help/protected-video']);
    expect((await video())!.status).toBe('published');
  });

  it('p9b-int: video closed again: the live article is held and left as it is — never archived, even with --archive-removed', async () => {
    await setLearning([7], []);
    const id = (await video())!.id;
    const r = await sync({ apply: true, archiveRemoved: true });
    expect(r.code).toBe(0);
    expect(item(r, 'post', 'help/protected-video')).toMatchObject({ action: 'held', archive: false, note: `video not offered — in the CMS already (#${id}, live): left as it is` });
    expect(await video()).toMatchObject({ id, status: 'published' });
  });
});
