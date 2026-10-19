/**
 * The fresh-DB seed with the media manifest (cms/seed/seed.ts, Phase 7 P7-C docs/PHASE7-PLAN.md §C.5): only when a
 * media directory is given (CMS_SEED_MEDIA_DIR) are the manifest's media imported — files checked and stored before the
 * transaction, rows of source `cms_sync` with the video's poster — and the documents built with their ids; without it
 * nothing of the manifest is written and every reference resolves to nothing. A file that fails its check stops the
 * seed (nothing is written). Skipped when the local Postgres is not reachable.
 */
import { TEST_FILES_DIR, removeTestFilesDir } from '../cms/cms-test-env.js';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import type { SitePageDoc } from '@ecms/shared';
import { section } from '../../src/cms/seed/kit.js';
import { SEED_PAGES, seedCms, withMedia, type SeedPage } from '../../src/cms/seed/index.js';
import { cmsMedia, cmsPageVersions, cmsPages } from '../../src/db/platform.schema.js';
import { mediaFixture } from '../cms/seed-media-fixture.js';
import { openCmsDb } from '../cms/fixtures.js';

const cms = await openCmsDb();
const { db } = cms;
const fx = mediaFixture();
const L2 = (ar: string, en: string) => ({ ar, en });

/** the about page with one framed screenshot looping the clip */
const pages: SeedPage[] = SEED_PAGES.map((p) => (p.slug !== 'about' ? p : {
  ...p, ...withMedia((m): SitePageDoc => ({
    ...p.doc,
    sections: [...p.doc.sections, section('aboutshots', 'feature-rows', 'alternate', {
      title: L2('من داخل النظام', 'Inside the system'), subtitle: L2('', ''),
      items: [{ title: L2('مسح البطاقة', 'The card scan'), text: L2('', ''), bullets: [], media: m.ref('feat.attendance.scan.phone.ar'), mock: null, link: null, before: L2('', ''), frame: 'phone', framePath: null, clip: m.ref('feat.attendance.scan.clip') }],
    })],
  })),
}));

describe.skipIf(!cms.up)('the fresh seed imports the manifest media only with a media directory', () => {
  afterAll(async () => {
    fx.remove();
    await cms.end();
    removeTestFilesDir();
  }, 60_000);

  it('a broken file stops the seed before anything is written; then the seed imports every item and the documents use them', async () => {
    const bad = fx.items[0]!.files[0]!.file;
    const good = fx.files.get(bad)!;
    writeFileSync(join(fx.dir, bad), Buffer.concat([good.subarray(0, good.length - 1), Buffer.from([0])]));
    await expect(seedCms({ db, pages, media: fx.items, mediaDir: fx.dir })).rejects.toThrow(/feat\.attendance\.sheet\.desk\.ar.*sha256 differs/);
    expect((await db.select().from(cmsPages)).length).toBe(0);
    writeFileSync(join(fx.dir, bad), good);

    const r = await seedCms({ db, pages, media: fx.items, mediaDir: fx.dir });
    expect(r.seeded).toBe(true);
    const rows = await db.select().from(cmsMedia);
    expect(rows.length).toBe(fx.items.length);
    expect(rows.every((x) => x.source === 'cms_sync')).toBe(true);
    const scan = rows.find((x) => x.sha256 === fx.items[1]!.sha256)!;
    const clip = rows.find((x) => x.kind === 'video')!;
    expect(clip.posterMediaId).toBe(scan.id);
    for (const v of clip.variants) expect(existsSync(join(TEST_FILES_DIR, v.path.replace(/^\/files\//, '')))).toBe(true);
    const [about] = await db.select().from(cmsPages).where(eq(cmsPages.slug, 'about'));
    const [v] = await db.select({ doc: cmsPageVersions.doc }).from(cmsPageVersions).where(eq(cmsPageVersions.id, about!.publishedVersionId!));
    const item = ((v!.doc as SitePageDoc).sections.find((s) => s.id === 'aboutshots')!.data as { items: { media: { mediaId: number }; clip: { mediaId: number } }[] }).items[0]!;
    expect([item.media.mediaId, item.clip.mediaId]).toEqual([scan.id, clip.id]);
  });

  it('without a media directory the manifest is left alone (the documents without the media)', async () => {
    // a second seed of a non-empty CMS does nothing at all; the no-directory case is the documents' own fallback
    expect((await seedCms({ db, pages, media: fx.items, mediaDir: null })).seeded).toBe(false);
    const about = pages.find((p) => p.slug === 'about')!;
    const items = (about.doc.sections.find((s) => s.id === 'aboutshots')!.data as { items: { media: unknown; clip: unknown }[] }).items;
    expect(items[0]).toMatchObject({ media: null, clip: null });
  });
});
