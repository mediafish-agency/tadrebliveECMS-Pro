/**
 * Phase 9b item 7 — the CMS seed's app gate in cli/cms-sync.ts (cms/seed/held.ts), on a throw-away platform database
 * seeded as `migrate` seeds an empty CMS. The switch is the platform setting `apps` (a center listed = the app is
 * offered); there is no CLI flag.
 *  - held (no center listed): help/kiosk-tablet is `held (app not offered)` — never created, counted in the totals, no
 *    fingerprint —, the privacy page is synced without its section «تطبيقات ECMS Pro» (the next one renumbered), the
 *    gate's line names both; a dry run writes nothing;
 *  - offered (a center listed): the privacy page is updated to the full text and the article created and published;
 *  - held again: the live article is never written; `--archive-removed` archives it while untouched; offered again, it
 *    is restored; an admin's edit keeps it live even with `--archive-removed`.
 * Skipped when the local Postgres is not reachable.
 */
import './cms-test-env.js';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { L } from '@ecms/shared';
import { defaultSyncSeed, runCmsSync, type CmsSyncOptions, type CmsSyncOutcome, type CmsSyncSeed, type SyncItem } from '../../src/cli/cms-sync.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { registerCmsHooks } from '../../src/cms/hooks.js';
import { PostsService } from '../../src/cms/posts.service.js';
import { seedCms, type SeedPage } from '../../src/cms/seed/index.js';
import type { AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { cmsPageVersions, cmsPages, cmsPosts, cmsSyncState, platformAudit } from '../../src/db/platform.schema.js';
import { removeTestFilesDir } from './cms-test-env.js';
import { asAdmin, fakeSite, mkAdmin, openCmsDb, type FakeSite } from './fixtures.js';

const cms = await openCmsDb();
const { db } = cms;
const posts = new PostsService();

/** The real seed without the media (these runs have no media directory: cms-sync.int.spec.ts's seedOf()). */
function seed(): CmsSyncSeed {
  const base = defaultSyncSeed();
  return { ...base, media: [], pages: base.pages.map(({ media: _builder, ...rest }): SeedPage => rest) };
}

const APPS_ON = { mobile: { allCenters: false, tenantIds: [3] }, push: false, directory: false };
const APPS_OFF = { mobile: { allCenters: false, tenantIds: [] }, push: false, directory: false };
const GATE_HELD = 'app content: held (app not offered: the platform setting `apps` lists no center): help/kiosk-tablet, legal/privacy «١١. تطبيقات ECMS Pro»';
const GATE_OFFERED = 'app content: offered (the platform setting `apps` lists a center): help/kiosk-tablet, legal/privacy «١١. تطبيقات ECMS Pro»';
const PAGE_HELD = 'held (app not offered): «١١. تطبيقات ECMS Pro», the later sections renumbered';

describe.skipIf(!cms.up)('cms-sync: the app gate (integration, throw-away platform DB)', () => {
  let site: FakeSite;
  let admin: AuthUser;
  const lines: string[] = [];

  beforeAll(async () => {
    await seedCms({ db, mediaDir: null });
    site = await fakeSite(cms.observer);
    admin = await mkAdmin(db, 'سارة المحررة');
    registerCmsHooks();
  });

  afterAll(async () => {
    await site?.close();
    await cms.end();
    removeTestFilesDir();
  }, 60_000);

  const sync = (opts: Partial<CmsSyncOptions> = {}): Promise<CmsSyncOutcome> => {
    lines.length = 0;
    return runCmsSync({ db, out: (l) => lines.push(l), seed: seed(), allowMissingMedia: true, ...opts });
  };
  const item = (r: CmsSyncOutcome, type: SyncItem['type'], key: string): SyncItem => r.items.find((x) => x.type === type && x.key === key)!;
  const others = (r: CmsSyncOutcome) => r.items.filter((i) => !(i.type === 'post' && i.key === 'help/kiosk-tablet') && !(i.type === 'page' && i.key === 'legal/privacy'));
  const kiosk = async () => (await db.select().from(cmsPosts).where(and(eq(cmsPosts.kind, 'help'), eq(cmsPosts.slug, 'kiosk-tablet'))))[0];
  /** the privacy page's live text */
  const privacy = async (): Promise<L> => {
    const [p] = await db.select().from(cmsPages).where(eq(cmsPages.slug, 'legal/privacy'));
    const [v] = await db.select().from(cmsPageVersions).where(eq(cmsPageVersions.id, p!.publishedVersionId!));
    return (v!.doc.sections.find((s) => s.type === 'rich-text')!.data as { body: L }).body;
  };
  const totals = () => lines.find((l) => l.startsWith('totals: '));

  it('held: the dry run names the gate, holds the article and keeps the privacy page in its held form; nothing is written', async () => {
    const posts0 = await db.select().from(cmsPosts);
    const r = await sync();
    expect(r.code).toBe(0);
    expect(lines).toContain(GATE_HELD);
    expect(item(r, 'post', 'help/kiosk-tablet')).toMatchObject({ action: 'held', held: 'app not offered', note: null, archive: false });
    expect(lines).toContain('  held              help/kiosk-tablet (app not offered)');
    expect(item(r, 'page', 'legal/privacy')).toMatchObject({ action: 'unchanged', held: PAGE_HELD });
    expect(lines).toContain(`  unchanged         legal/privacy: ${PAGE_HELD}`);
    expect(others(r).every((i) => i.action === 'unchanged')).toBe(true);
    expect(totals()).toMatch(/^totals: 0 create, 0 update, \d+ unchanged, 0 skipped, 0 removed-from-seed, 1 held; 0 to archive$/);
    expect(await db.select().from(cmsPosts)).toEqual(posts0);
    expect(await kiosk()).toBeUndefined();
    const text = await privacy();
    expect(text.ar).not.toContain('تطبيقات ECMS Pro');
    expect(text.ar).toContain('### ١١. التعديلات والتواصل');
    expect(text.en).toContain('### 11. Changes and contact');
  });

  it('held, --apply: fingerprints for what is in the CMS, none for the held article; it is audited as held', async () => {
    const r = await sync({ apply: true });
    expect(r.code).toBe(0);
    expect(await kiosk()).toBeUndefined();
    const fps = await db.select().from(cmsSyncState);
    expect(fps.some((f) => f.kind === 'post' && f.key === 'help/kiosk-tablet')).toBe(false);
    expect(fps.some((f) => f.kind === 'page' && f.key === 'legal/privacy')).toBe(true);
    const [audit] = await db.select().from(platformAudit).where(eq(platformAudit.action, 'cms.sync')).orderBy(platformAudit.id);
    expect(audit!.details).toMatchObject({ counts: { held: 1, create: 0, update: 0 }, held: ['post:help/kiosk-tablet'] });
  });

  it('offered: the privacy page gets the full text and the article is created and published', async () => {
    await putSetting('apps', APPS_ON, db);
    const dry = await sync();
    expect(lines).toContain(GATE_OFFERED);
    expect(item(dry, 'post', 'help/kiosk-tablet')).toMatchObject({ action: 'create' });
    expect(item(dry, 'page', 'legal/privacy')).toMatchObject({ action: 'update', changes: ['sections ~legalprivacybody(body)'] });
    expect(item(dry, 'page', 'legal/privacy').held).toBeUndefined();
    expect(dry.items.flatMap((i) => i.issues)).toEqual([]);
    expect(totals()).toMatch(/, 0 held; 0 to archive$/);

    const r = await sync({ apply: true });
    expect(r.code).toBe(0);
    expect(r.purge).toBe('sent');
    expect(await kiosk()).toMatchObject({ status: 'published', updatedBy: null });
    const text = await privacy();
    expect(text.ar).toContain('### ١١. تطبيقات ECMS Pro');
    expect(text.ar).toContain('### ١٢. التعديلات والتواصل');
    expect(text.en).toContain('### 11. The ECMS Pro apps');
    expect(text.en).toContain('### 12. Changes and contact');
    // a rerun has nothing to do
    const again = await sync({ apply: true });
    expect(again.items.every((i) => i.action === 'unchanged')).toBe(true);
  });

  it('held again: the live article is never written; --archive-removed archives it (untouched); the privacy page goes back to its held form', async () => {
    await putSetting('apps', APPS_OFF, db);
    const dry = await sync();
    expect(item(dry, 'post', 'help/kiosk-tablet')).toMatchObject({ action: 'held', archive: false, note: 'live in the CMS: kept (--archive-removed archives it)' });
    expect(lines).toContain('  held              help/kiosk-tablet (app not offered) — live in the CMS: kept (--archive-removed archives it)');
    expect(item(dry, 'page', 'legal/privacy')).toMatchObject({ action: 'update', held: PAGE_HELD });

    const r = await sync({ apply: true, archiveRemoved: true });
    expect(r.code).toBe(0);
    expect(item(r, 'post', 'help/kiosk-tablet')).toMatchObject({ action: 'held', archive: true, note: 'archived' });
    expect(lines).toContain('  held              help/kiosk-tablet (app not offered) — archived');
    expect(await kiosk()).toMatchObject({ status: 'archived' });
    expect((await privacy()).ar).not.toContain('تطبيقات ECMS Pro');
    // archived: nothing more to do while held
    const again = await sync({ archiveRemoved: true });
    expect(item(again, 'post', 'help/kiosk-tablet')).toMatchObject({ action: 'held', archive: false, note: 'archived in the CMS' });
  });

  it('offered again restores the article; an admin\'s edit then keeps it live while held, even with --archive-removed', async () => {
    await putSetting('apps', APPS_ON, db);
    const back = await sync({ apply: true });
    expect(item(back, 'post', 'help/kiosk-tablet')).toMatchObject({ action: 'update', changes: expect.arrayContaining(['restored from the archive']) });
    expect(await kiosk()).toMatchObject({ status: 'published' });

    const row = (await kiosk())!;
    await asAdmin(db, admin, () => posts.saveDraft(row.id, row.draftRev, { excerpt: { ar: 'ملخص المحرر', en: 'The editor’s excerpt' } }));
    await putSetting('apps', APPS_OFF, db);
    const r = await sync({ apply: true, archiveRemoved: true });
    expect(r.code).toBe(0);
    const held = item(r, 'post', 'help/kiosk-tablet');
    expect(held).toMatchObject({ action: 'held', archive: false });
    expect(held.note).toMatch(/^live in the CMS: kept \(سارة المحررة \(#\d+\) /);
    expect(await kiosk()).toMatchObject({ status: 'published' });
  });
});
