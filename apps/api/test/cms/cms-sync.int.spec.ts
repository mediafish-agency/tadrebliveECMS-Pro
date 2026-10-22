/**
 * cli/cms-sync.ts on a throw-away platform database seeded as `migrate` seeds an empty CMS (seed v1), then synced to
 * changed seeds (the spec swaps the seed module through `runCmsSync({ seed })`):
 *  - a dry run writes nothing (row counts and hashes of every table it could touch) and sends no purge;
 *  - --apply on an unchanged CMS records fingerprints only; a rerun writes nothing at all;
 *  - a changed seed updates exactly the changed page / post / category / global, through the console's code (a new
 *    version, note «cms-sync», publisher null), with ONE purge carrying the committed epoch, audited `cms.sync`;
 *  - an admin's edit (a published page, a saved post, a global's unpublished draft, an engine edit of a category) is
 *    skipped with who and when; an admin's unchanged save after a sync is still updated (the fingerprint), not without it;
 *  - an admin's schedule is never undone;
 *  - a new page, post and category that link to each other are created and published together; the nav links the new
 *    page by its id;
 *  - a publish problem refuses the whole run (one transaction: nothing written);
 *  - removed items are reported, archived only with --archive-removed and only once nothing live links to them, and
 *    restored when the seed brings them back; an admin's own page is never archived;
 *  - --only, two syncs at once, the CLI's arguments, the plans table never written.
 * Phase 9b (item 7): the seed's app content is held here (no platform setting `apps`: no center): help/kiosk-tablet is
 * `held` in every plan (never written, no fingerprint) and the privacy page is the held form the first seed wrote
 * (cms-sync-held.int.spec.ts covers the gate itself).
 * Skipped when the local Postgres is not reachable.
 */
import './cms-test-env.js';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SITE_SCOPE_PLATFORM, type L, type NavGlobal, type SitePageDoc } from '@ecms/shared';
import { cmsSync, defaultSyncSeed, runCmsSync, type CmsSyncOptions, type CmsSyncOutcome, type CmsSyncSeed, type SyncItem } from '../../src/cli/cms-sync.js';
import { UsageError } from '../../src/cli/run.js';
import { GlobalsService } from '../../src/cms/globals.service.js';
import { registerCmsHooks } from '../../src/cms/hooks.js';
import { PagesService } from '../../src/cms/pages.service.js';
import { PostsService } from '../../src/cms/posts.service.js';
import { seedCms, type SeedCategory, type SeedPage, type SeedPost } from '../../src/cms/seed/index.js';
import { MediaService } from '../../src/core/media/media.service.js';
import type { AuthUser } from '../../src/core/tenancy/tenant-context.js';
import {
  cmsCategories, cmsGlobals, cmsPageVersions, cmsPages, cmsPosts, cmsSyncState, platformAudit, saasPlans, siteState,
} from '../../src/db/platform.schema.js';
import { EngineService } from '../../src/registry/engine.service.js';
import { removeTestFilesDir } from './cms-test-env.js';
import { asAdmin, fakeSite, mkAdmin, openCmsDb, sleep, type FakeSite } from './fixtures.js';

const cms = await openCmsDb();
const { db } = cms;
const pages = new PagesService(new MediaService());
const posts = new PostsService();
const globals = new GlobalsService();
const engine = new EngineService();
const L2 = (ar: string, en: string): L => ({ ar, en });

/* ------------------------------------------------------------------ seeds built from the real one */

interface Mut {
  pages?: (list: SeedPage[]) => void;
  posts?: (list: SeedPost[]) => void;
  categories?: (list: SeedCategory[]) => void;
  globals?: (g: Record<string, unknown>, ids: ReadonlyMap<string, number>) => void;
}

/**
 * The real seed with `muts` applied (on copies). Phase 7 (P7-E): without the media manifest (these runs have no media
 * directory; seed-media.int.spec.ts and seed-publishable-media.int.spec.ts cover the media) and without the pages'
 * media builders — with no media their documents are `doc` (withMedia), which the mutations below edit.
 */
function seedOf(...muts: Mut[]): CmsSyncSeed {
  const base: CmsSyncSeed = { ...defaultSyncSeed(), media: [] };
  const list = <T>(v: readonly T[]) => structuredClone([...v]);
  const p = list(base.pages.map(({ media: _builder, ...rest }): SeedPage => rest));
  const s = list(base.posts);
  const c = list(base.categories);
  for (const m of muts) {
    m.pages?.(p);
    m.posts?.(s);
    m.categories?.(c);
  }
  return {
    ...base, pages: p, posts: s, categories: c,
    globals: (ids, media) => {
      const g = structuredClone(base.globals(ids, media)) as Record<string, unknown>;
      for (const m of muts) m.globals?.(g, ids);
      return g;
    },
  };
}

type Data = Record<string, unknown>;
const page = (list: SeedPage[], slug: string) => list.find((x) => x.slug === slug)!;
const sectionOf = (doc: SitePageDoc, type: string) => doc.sections.find((x) => x.type === type)! as unknown as { id: string; data: Data };
const heroTitle = (slug: string, ar: string, en: string): Mut => ({ pages: (l) => void (sectionOf(page(l, slug).doc, 'hero').data['title'] = L2(ar, en)) });
const ctaSecondary = (slug: string, href: string): Mut => ({
  pages: (l) => void (sectionOf(page(l, slug).doc, 'cta-band').data['secondary'] = { label: L2('اقرأ الدليل', 'Read the guide'), href }),
});

// a page, a category and an article the real seed does not have (the seed's own features/whatsapp-business is Phase 6 content)
const NEW_PAGE = 'features/class-reports';
const NEW_CATEGORY: SeedCategory = { kind: 'help', slug: 'inbox', sort: 11, icon: 'inbox', name: L2('المحادثات', 'Inbox'), description: L2('صندوق المحادثات.', 'The inbox.') };
const NEW_POST: SeedPost = {
  kind: 'help', slug: 'use-the-inbox', category: 'inbox', title: L2('استخدام صندوق المحادثات', 'Using the inbox'), excerpt: L2('الردود في مكان واحد.', 'Replies in one place.'),
  body: L2('اقرأ [صفحة تقارير الحصص](/features/class-reports).', 'Read [the class reports page](/features/class-reports).'),
  author: null, tags: [], featured: false,
  seo: { title: L2('استخدام صندوق المحادثات', 'Using the inbox'), description: L2('الردود في مكان واحد.', 'Replies in one place.'), ogImageMediaId: null, noindex: false },
};
/** a new feature page (a copy of features/lms) linking to the new help article, which links back */
const newFeature: Mut = {
  pages: (l) => {
    const copy = structuredClone(page(l, 'features/lms'));
    copy.slug = NEW_PAGE;
    copy.title = L2('تقارير الحصص', 'Class reports');
    copy.nav = { ...copy.nav, order: 15 };
    l.push(copy);
  },
};
const newFeatureLinks = ctaSecondary(NEW_PAGE, '/help/inbox/use-the-inbox');
const newHelp: Mut = { categories: (l) => void l.push(structuredClone(NEW_CATEGORY)), posts: (l) => void l.push(structuredClone(NEW_POST)) };
const navLink: Mut = {
  globals: (g, ids) => void (g['nav'] as NavGlobal).items.push({ label: L2('التقارير', 'Reports'), href: `/${NEW_PAGE}`, pageId: ids.get(NEW_PAGE) ?? null }),
};

/* ------------------------------------------------------------------ the spec */

describe.skipIf(!cms.up)('cms-sync (integration, throw-away platform DB)', () => {
  let site: FakeSite;
  let admin: AuthUser;
  const lines: string[] = [];
  const as = <T>(fn: () => Promise<T>) => asAdmin(db, admin, fn);

  beforeAll(async () => {
    await seedCms({ db, mediaDir: null }); // seed v1: what migrate writes on an empty CMS (without the media library, whatever CMS_SEED_MEDIA_DIR says)
    site = await fakeSite(cms.observer);
    admin = await mkAdmin(db, 'سارة المحررة');
    registerCmsHooks();
  });

  // dropping the database waits for other suites' load on the shared Postgres
  afterAll(async () => {
    await site?.close();
    await cms.end();
    removeTestFilesDir();
  }, 60_000);

  const sync = (opts: Partial<CmsSyncOptions> = {}): Promise<CmsSyncOutcome> => {
    lines.length = 0;
    // Phase 7: the pages name manifest keys this seed (seedOf: no manifest) leaves out — they resolve to nothing, as on a
    // run without the media
    return runCmsSync({ db, out: (l) => lines.push(l), seed: seedOf(), allowMissingMedia: true, ...opts });
  };
  const item = (r: CmsSyncOutcome, type: SyncItem['type'], key: string): SyncItem => {
    const i = r.items.find((x) => x.type === type && x.key === key);
    if (!i) throw new Error(`no ${type} ${key} in the plan`);
    return i;
  };
  const actions = (r: CmsSyncOutcome) => {
    const out: Record<string, string[]> = {};
    for (const i of r.items) (out[i.action] ??= []).push(`${i.type}:${i.key}`);
    return out;
  };
  /** row count and content hash of every table a sync could write */
  const TABLES = ['cms_pages', 'cms_page_versions', 'cms_globals', 'cms_categories', 'cms_posts', 'cms_redirects', 'cms_sync_state', 'site_state', 'platform_audit', 'plans'];
  const snapshot = async () => {
    const out: Record<string, unknown> = {};
    for (const t of TABLES) out[t] = (await cms.observer.query(`select count(*)::int as n, coalesce(md5(string_agg(x::text, '|' order by x::text)), '') as h from ${t} x`)).rows[0];
    return out;
  };
  const epoch = async () => Number((await db.select({ e: siteState.epoch }).from(siteState).where(eq(siteState.scopeKey, SITE_SCOPE_PLATFORM)))[0]?.e ?? 0);
  const pageRow = async (slug: string) => (await db.select().from(cmsPages).where(eq(cmsPages.slug, slug)))[0]!;
  const versionsOf = async (id: number) => db.select().from(cmsPageVersions).where(eq(cmsPageVersions.pageId, id)).orderBy(cmsPageVersions.versionNo);
  const postRow = async (kind: 'blog' | 'help', slug: string) => (await db.select().from(cmsPosts).where(and(eq(cmsPosts.kind, kind), eq(cmsPosts.slug, slug))))[0]!;
  const categoryRow = async (kind: 'blog' | 'help', slug: string) => (await db.select().from(cmsCategories).where(and(eq(cmsCategories.kind, kind), eq(cmsCategories.slug, slug))))[0]!;
  const globalRow = async (key: 'nav' | 'contact' | 'announcement') => (await db.select().from(cmsGlobals).where(eq(cmsGlobals.key, key)))[0]!;
  const syncAudits = async () => db.select().from(platformAudit).where(eq(platformAudit.action, 'cms.sync')).orderBy(platformAudit.id);
  /** the purges that arrive within a moment (the CLI waited for the one it caused) */
  const purgesSince = async (n: number) => {
    await sleep(150);
    return site.seen.slice(n);
  };

  // ---------------------------------------------------------------- v1, unchanged

  it('a dry run on the seeded CMS: every item unchanged, nothing written, no purge', async () => {
    const before = await snapshot();
    const seen = site.seen.length;
    const r = await sync();
    expect(r.code).toBe(0);
    expect(r.applied).toBe(false);
    const all = defaultSyncSeed();
    expect(r.items).toHaveLength(all.categories.length + all.pages.length + all.posts.length + 8);
    expect(Object.keys(actions(r))).toEqual(['unchanged', 'held']);
    expect(actions(r)['held']).toEqual(['post:help/kiosk-tablet']);
    expect(await snapshot()).toEqual(before);
    expect(await purgesSince(seen)).toEqual([]);
    expect(lines[0]).toMatch(/dry run \(nothing is written/);
    expect(lines.some((l) => /^plans: not synced — .*tagline and features match/.test(l))).toBe(true);
    expect(lines.some((l) => /^totals: 0 create, 0 update, \d+ unchanged, 0 skipped, 0 removed-from-seed, 1 held; 0 to archive$/.test(l))).toBe(true);
    expect(lines).toContain('  held              help/kiosk-tablet (app not offered)');
  });

  it('--apply with nothing to change records the fingerprints only (no content, no epoch, no purge); a rerun writes nothing at all', async () => {
    const e0 = await epoch();
    const versions0 = (await db.select({ n: sql<number>`count(*)::int` }).from(cmsPageVersions))[0]!.n;
    const seen = site.seen.length;
    const r = await sync({ apply: true });
    expect(r.code).toBe(0);
    expect(r.purge).toBe('none');
    expect(await epoch()).toBe(e0);
    expect((await db.select({ n: sql<number>`count(*)::int` }).from(cmsPageVersions))[0]!.n).toBe(versions0);
    // the held post has no fingerprint (nothing of it is in the CMS)
    const settled = r.items.filter((i) => i.action !== 'held').length;
    expect((await db.select().from(cmsSyncState)).length).toBe(settled);
    const [audit] = await syncAudits();
    expect(audit).toMatchObject({ adminId: null, details: { counts: { create: 0, update: 0, unchanged: settled, skipped: 0, held: 1 }, held: ['post:help/kiosk-tablet'], fingerprints: settled } });
    // the audit carries counts and keys only, never content
    expect(JSON.stringify(audit!.details)).not.toMatch(/sections|bodyMd|ar":/);

    const before = await snapshot();
    const again = await sync({ apply: true });
    expect(again.items.every((i) => i.action === 'unchanged' || i.action === 'held')).toBe(true);
    expect(lines).toContain('nothing to apply: the CMS already matches the seed (nothing was written)');
    expect(await snapshot()).toEqual(before);
    expect(await purgesSince(seen)).toEqual([]);
  });

  // ---------------------------------------------------------------- a changed seed

  const v2: Mut[] = [
    heroTitle('features/reminders', 'رسائل واتساب من رقم مركزك', 'WhatsApp messages from your center’s number'),
    { categories: (l) => void (l.find((c) => c.slug === 'messages')!.description = L2('رسائل واتساب من رقم المركز.', 'WhatsApp from the center’s number.')) },
    { posts: (l) => void (l.find((p) => p.slug === 'whatsapp-messages')!.body = L2('نص جديد للمقال.', 'The article’s new text.')) },
    // the seed's contact already holds the sales WhatsApp (Phase 6): a second phone is the change
    { globals: (g) => void (g['contact'] = { ...(g['contact'] as Data), phones: ['+201125353363', '+20225550000'] }) },
  ];

  it('a changed seed, dry run: the four changed items are planned as updates, nothing is written', async () => {
    const before = await snapshot();
    const r = await sync({ seed: seedOf(...v2) });
    expect(r.code).toBe(0);
    expect(actions(r)['update']).toEqual(['category:help/messages', 'page:features/reminders', 'post:help/whatsapp-messages', 'global:contact']);
    expect(item(r, 'page', 'features/reminders').changes).toEqual(['sections ~fremindershero(title)']);
    expect(item(r, 'category', 'help/messages').changes).toEqual(['description']);
    expect(item(r, 'post', 'help/whatsapp-messages').changes).toEqual(['body(ar,en)']);
    expect(item(r, 'global', 'contact').changes).toEqual(['phones (1 → 2 items)']);
    expect(lines).toContain('  update            features/reminders: sections ~fremindershero(title)');
    expect(await snapshot()).toEqual(before);
  });

  it('--apply updates exactly them through the console\'s code: a new version (publisher null, «cms-sync»), one purge, audited', async () => {
    const e0 = await epoch();
    const seen = site.seen.length;
    const reminders = await pageRow('features/reminders');
    const r = await sync({ apply: true, seed: seedOf(...v2) });
    expect(r.code).toBe(0);
    expect(actions(r)['update']).toHaveLength(4);
    // the page: version 2 published by nobody, the draft = the live document, nothing pending
    const p = await pageRow('features/reminders');
    const versions = await versionsOf(p.id);
    expect(versions.map((v) => [v.versionNo, v.note, v.publishedBy])).toEqual([[1, 'seed', null], [2, 'cms-sync', null]]);
    expect(p).toMatchObject({ status: 'published', publishedVersionId: versions[1]!.id, draftUpdatedBy: null, draftRev: reminders.draftRev + 1, publishAt: null });
    const hero = (versions[1]!.doc.sections.find((s) => s.type === 'hero')!.data as { title: L }).title;
    expect(hero).toEqual(L2('رسائل واتساب من رقم مركزك', 'WhatsApp messages from your center’s number'));
    expect(p.draft).toEqual({ sections: versions[1]!.doc.sections, seo: versions[1]!.doc.seo });
    // the post's body is live, the category and the global too
    expect(await postRow('help', 'whatsapp-messages')).toMatchObject({ bodyMd: L2('نص جديد للمقال.', 'The article’s new text.'), bodyPublished: L2('نص جديد للمقال.', 'The article’s new text.'), status: 'published', updatedBy: null });
    expect((await categoryRow('help', 'messages')).description).toEqual(L2('رسائل واتساب من رقم المركز.', 'WhatsApp from the center’s number.'));
    expect(await globalRow('contact')).toMatchObject({ publishedBy: null, draftUpdatedBy: null, published: { whatsapp: '+201125353363', phones: ['+201125353363', '+20225550000'] } });
    // ONE purge, after the commit, with the epoch it left
    const after = await epoch();
    expect(after).toBeGreaterThan(e0);
    expect(r.epoch).toEqual({ before: e0, after });
    expect(r.purge).toBe('sent');
    expect(await purgesSince(seen)).toEqual([{ scope: SITE_SCOPE_PLATFORM, epoch: after, key: expect.any(String), committedEpoch: after }]);
    const audits = await syncAudits();
    expect(audits.at(-1)!.details).toMatchObject({
      counts: { update: 4, create: 0 }, updated: ['category:help/messages', 'page:features/reminders', 'post:help/whatsapp-messages', 'global:contact'], purge: 'sent',
      epoch: { from: e0, to: after },
    });
    expect(lines).toContain('site purge: sent');
  });

  it('a rerun of the same seed is a no-op', async () => {
    const before = await snapshot();
    const seen = site.seen.length;
    const r = await sync({ apply: true, seed: seedOf(...v2) });
    expect(r.items.every((i) => i.action === 'unchanged' || i.action === 'held')).toBe(true);
    expect(await snapshot()).toEqual(before);
    expect(await purgesSince(seen)).toEqual([]);
  });

  // ---------------------------------------------------------------- admins' edits

  it('an admin\'s edits are never overwritten: a published page, a saved post, a global\'s draft, an engine edit of a category', async () => {
    const roles = await pageRow('features/roles');
    const doc = structuredClone(roles.draft) as SitePageDoc;
    (doc.sections[0]!.data as { title: L }).title = L2('عنوان المحرر', 'The editor’s title');
    const saved = await as(() => pages.saveDraft(roles.id, roles.draftRev, { draft: doc }));
    await as(() => pages.publish(roles.id, { draftRev: saved.draftRev }));
    const post = await postRow('help', 'take-attendance');
    await as(() => posts.saveDraft(post.id, post.draftRev, { excerpt: L2('ملخص المحرر', 'The editor’s excerpt') }));
    const ann = await globalRow('announcement');
    await as(() => globals.save('announcement', ann.draftRev, { ...(ann.draft as Data), text: L2('إعلان المحرر', 'The editor’s announcement') }));
    const cat = await categoryRow('help', 'payments');
    await as(() => engine.update('cms-category', cat.id, { icon: 'wallet' }));
    await sleep(100); // the services' audit rows are written after their commit

    const v3 = seedOf(...v2,
      heroTitle('features/roles', 'عنوان البذرة', 'The seed’s title'),
      { posts: (l) => void (l.find((p) => p.slug === 'take-attendance')!.excerpt = L2('ملخص البذرة', 'The seed’s excerpt')) },
      { globals: (g) => void (g['announcement'] = { ...(g['announcement'] as Data), text: L2('إعلان البذرة', 'The seed’s announcement') }) },
      { categories: (l) => void (l.find((c) => c.slug === 'payments')!.sort = 40) },
    );
    const before = await snapshot();
    const r = await sync({ apply: true, seed: v3 });
    expect(r.code).toBe(0);
    expect(actions(r)['skipped']).toEqual(['category:help/payments', 'page:features/roles', 'post:help/take-attendance', 'global:announcement']);
    expect(actions(r)['update']).toBeUndefined();
    for (const i of r.items.filter((x) => x.action === 'skipped')) expect(i.note).toMatch(new RegExp(`^edited by an admin: سارة المحررة \\(#${admin.id}\\) .+ \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d UTC$`));
    expect(item(r, 'page', 'features/roles').note).toMatch(/published a version|saved the draft|cms\.page\.publish/);
    expect(item(r, 'category', 'help/payments').note).toMatch(/cms[-.]category\.update/);
    expect(item(r, 'category', 'help/payments').changes).toEqual(['icon', 'sort']);
    expect(item(r, 'page', 'features/roles').changes).toEqual(['sections ~froleshero(title)']);
    expect(lines.some((l) => /^ {2}skipped +features\/roles: seed differs: sections ~froleshero\(title\) — edited by an admin/.test(l))).toBe(true);
    // nothing was written: the admin's content stands
    expect({ ...(await snapshot()), platform_audit: null }).toEqual({ ...before, platform_audit: null });
    const live = (await versionsOf(roles.id)).at(-1)!;
    expect(live).toMatchObject({ publishedBy: admin.id });
    expect((await globalRow('announcement')).draft).toMatchObject({ text: L2('إعلان المحرر', 'The editor’s announcement') });
  });

  it('an admin\'s unchanged save after a sync wrote the item is still updated (its fingerprint); without the fingerprint it is skipped', async () => {
    const marks = await pageRow('features/marks');
    const lms = await pageRow('features/lms');
    // a save that changed nothing: the user is recorded, the content is what the seed / the sync wrote
    await db.update(cmsPages).set({ draftUpdatedBy: admin.id }).where(eq(cmsPages.id, marks.id));
    await db.update(cmsPages).set({ draftUpdatedBy: admin.id }).where(eq(cmsPages.id, lms.id));
    await db.delete(cmsSyncState).where(and(eq(cmsSyncState.kind, 'page'), eq(cmsSyncState.key, 'features/lms')));
    const r = await sync({ apply: true, seed: seedOf(...v2, heroTitle('features/marks', 'الدرجات الجديدة', 'New marks'), heroTitle('features/lms', 'المنصة الجديدة', 'New platform')) });
    expect(item(r, 'page', 'features/marks').action).toBe('update');
    expect(item(r, 'page', 'features/lms')).toMatchObject({ action: 'skipped', note: expect.stringMatching(/^edited by an admin: سارة المحررة/) });
    expect(await pageRow('features/marks')).toMatchObject({ draftUpdatedBy: null });
    expect((await versionsOf(marks.id)).at(-1)).toMatchObject({ note: 'cms-sync', publishedBy: null });
  });

  it('an admin\'s schedule is never undone', async () => {
    const pricing = await pageRow('pricing');
    const at = new Date(Date.now() + 86_400_000).toISOString();
    await as(() => pages.publish(pricing.id, { draftRev: pricing.draftRev, publishAt: at }));
    const r = await sync({ apply: true, seed: seedOf(...v2, heroTitle('pricing', 'أسعار جديدة', 'New prices')) });
    expect(item(r, 'page', 'pricing')).toMatchObject({ action: 'skipped', note: expect.stringMatching(/^scheduled to publish at .+: an admin's schedule is never undone$/) });
    expect((await pageRow('pricing')).publishAt?.toISOString()).toBe(at);
  });

  // ---------------------------------------------------------------- new content

  const v4: Mut[] = [...v2, newFeature, newFeatureLinks, newHelp, navLink];

  it('a new page, post and category that link to each other: planned (no issue), then created and published together', async () => {
    const dry = await sync({ seed: seedOf(...v4) });
    expect(dry.code).toBe(0);
    expect(actions(dry)['create']).toEqual(['category:help/inbox', `page:${NEW_PAGE}`, 'post:help/use-the-inbox']);
    expect(item(dry, 'global', 'nav').changes).toEqual(['items (6 → 7 items)']);
    expect(dry.items.flatMap((i) => i.issues)).toEqual([]);

    const seen = site.seen.length;
    const r = await sync({ apply: true, seed: seedOf(...v4) });
    expect(r.code).toBe(0);
    expect(actions(r)['create']).toHaveLength(3);
    expect(actions(r)['update']).toEqual(['global:nav']);
    const p = await pageRow(NEW_PAGE);
    expect(p).toMatchObject({ kind: 'feature', status: 'published', draftUpdatedBy: null, title: L2('تقارير الحصص', 'Class reports') });
    expect((await versionsOf(p.id)).map((v) => [v.versionNo, v.note, v.publishedBy])).toEqual([[1, 'cms-sync', null]]);
    const cat = await categoryRow('help', 'inbox');
    expect(cat).toMatchObject({ active: true, icon: 'inbox' });
    expect(await postRow('help', 'use-the-inbox')).toMatchObject({ status: 'published', categoryId: cat.id, bodyPublished: NEW_POST.body, updatedBy: null });
    const nav = (await globalRow('nav')).published as NavGlobal;
    expect(nav.items.at(-1)).toEqual({ label: L2('التقارير', 'Reports'), href: `/${NEW_PAGE}`, pageId: p.id });
    expect(await purgesSince(seen)).toHaveLength(1);
    expect((await syncAudits()).at(-1)!.details).toMatchObject({ created: ['category:help/inbox', `page:${NEW_PAGE}`, 'post:help/use-the-inbox'] });
    // and again: nothing to do
    const again = await sync({ apply: true, seed: seedOf(...v4) });
    expect(again.items.filter((i) => i.action !== 'unchanged' && i.action !== 'skipped' && i.action !== 'held')).toEqual([]);
    expect(lines).toContain('nothing to apply: the CMS already matches the seed (nothing was written)');
  });

  it('a publish problem refuses the whole run: predicted by the dry run, nothing written by --apply', async () => {
    const bad = seedOf(...v4, ctaSecondary('features/reminders', '/features/nowhere'), heroTitle('about', 'من نحن الآن', 'About us now'));
    const dry = await sync({ seed: bad });
    expect(dry.code).toBe(1);
    expect(item(dry, 'page', 'features/reminders').issues).toEqual(['freminderscta.secondary: link_broken']);
    expect(lines).toContain('the publish checks found problems: --apply would refuse this plan (fix the seed)');
    const before = await snapshot();
    const seen = site.seen.length;
    const r = await sync({ apply: true, seed: bad });
    expect(r.code).toBe(1);
    expect(item(r, 'page', 'features/reminders').issues).toEqual(['freminderscta.secondary: link_broken']);
    expect(lines).toContain('refused: the publish checks found problems; nothing was written');
    expect(await snapshot()).toEqual(before);
    expect(await purgesSince(seen)).toEqual([]);
  });

  // ---------------------------------------------------------------- removed from the seed

  it('removed items are reported and kept; --archive-removed keeps what live content still links to; an admin\'s own page is never archived', async () => {
    await as(() => pages.create({ slug: 'features/editor-page', kind: 'feature', title: L2('صفحة المحرر', 'Editor page') }));
    // the new page, its article and their category are gone from the seed; the nav still links to the page
    const removedSeed = seedOf(...v2, navLink);
    const r = await sync({ apply: true, seed: removedSeed });
    expect(actions(r)['removed-from-seed']).toEqual(['category:help/inbox', `page:${NEW_PAGE}`, 'page:features/editor-page', 'post:help/use-the-inbox']);
    expect(item(r, 'page', NEW_PAGE)).toMatchObject({ archive: false, note: 'kept (--archive-removed archives it)' });
    expect(item(r, 'page', 'features/editor-page').note).toMatch(/^kept: سارة المحررة \(#\d+\) /);
    expect((await pageRow(NEW_PAGE)).status).toBe('published');

    const before = await snapshot();
    const dry = await sync({ seed: removedSeed, archiveRemoved: true });
    expect(item(dry, 'page', NEW_PAGE)).toMatchObject({ archive: false, note: 'kept: still linked from global nav' });
    // the page stays live, so the article it links to stays, and so does the article's category
    expect(item(dry, 'post', 'help/use-the-inbox')).toMatchObject({ archive: false, note: `kept: still linked from page ${NEW_PAGE}` });
    expect(item(dry, 'category', 'help/inbox')).toMatchObject({ archive: false, note: 'kept: live posts are still in it' });
    expect(item(dry, 'page', 'features/editor-page')).toMatchObject({ archive: false });
    expect(await snapshot()).toEqual(before);
  });

  it('once nothing links to them, --archive-removed archives them (dry run: «would be archived»); a seed that brings them back restores them', async () => {
    const removedSeed = seedOf(...v2); // the nav no longer links to the page either
    const dry = await sync({ seed: removedSeed, archiveRemoved: true });
    expect(dry.items.filter((i) => i.archive).map((i) => `${i.type}:${i.key}`)).toEqual(['category:help/inbox', `page:${NEW_PAGE}`, 'post:help/use-the-inbox']);
    expect(lines.some((l) => l.includes(`removed-from-seed ${NEW_PAGE}: would be archived`))).toBe(true);
    expect((await pageRow(NEW_PAGE)).status).toBe('published');

    const seen = site.seen.length;
    const r = await sync({ apply: true, seed: removedSeed, archiveRemoved: true });
    expect(r.code).toBe(0);
    expect(item(r, 'global', 'nav').action).toBe('update');
    expect((await pageRow(NEW_PAGE)).status).toBe('archived');
    expect((await postRow('help', 'use-the-inbox')).status).toBe('archived');
    expect((await categoryRow('help', 'inbox')).active).toBe(false);
    expect((await pageRow('features/editor-page')).status).toBe('draft');
    expect(await purgesSince(seen)).toHaveLength(1);
    expect((await syncAudits()).at(-1)!.details).toMatchObject({ archived: ['category:help/inbox', `page:${NEW_PAGE}`, 'post:help/use-the-inbox'] });
    // archived items are no longer reported
    const again = await sync({ seed: removedSeed, archiveRemoved: true });
    expect(actions(again)['removed-from-seed']).toEqual(['page:features/editor-page']);

    const back = await sync({ apply: true, seed: seedOf(...v4) });
    expect(item(back, 'page', NEW_PAGE)).toMatchObject({ action: 'update', changes: ['restored from the archive'] });
    expect(item(back, 'category', 'help/inbox').changes).toEqual(['restored from the archive']);
    expect((await pageRow(NEW_PAGE)).status).toBe('published');
    expect((await postRow('help', 'use-the-inbox')).status).toBe('published');
    expect((await categoryRow('help', 'inbox')).active).toBe(true);
  });

  // ---------------------------------------------------------------- scope, concurrency, the CLI, plans

  it('--only limits the run; a new post waits for its category when the categories are not synced', async () => {
    const extra: Mut = {
      categories: (l) => void l.push({ ...structuredClone(NEW_CATEGORY), slug: 'later', name: L2('لاحقًا', 'Later') }),
      posts: (l) => void l.push({ ...structuredClone(NEW_POST), slug: 'later-post', category: 'later', body: L2('نص.', 'Text.') }),
    };
    const r = await sync({ seed: seedOf(...v4, extra), only: ['post'] });
    expect(new Set(r.items.map((i) => i.type))).toEqual(new Set(['post']));
    expect(item(r, 'post', 'help/later-post')).toMatchObject({ action: 'skipped', note: 'its category help/later is not in the CMS yet (sync the categories too)' });
    const both = await sync({ seed: seedOf(...v4, extra), only: ['category', 'post'] });
    expect(item(both, 'post', 'help/later-post').action).toBe('create');
    expect(lines[0]).toMatch(/; categories, posts; --allow-missing-media$/);
  });

  it('two syncs at once: the second waits for the first and finds nothing left to do', async () => {
    const seed = seedOf(...v4, heroTitle('features/payments', 'المدفوعات الآن', 'Payments now'));
    const id = (await pageRow('features/payments')).id;
    const n0 = (await versionsOf(id)).length;
    const [a, b] = await Promise.all([
      runCmsSync({ db, apply: true, seed, allowMissingMedia: true, out: () => undefined }),
      runCmsSync({ db, apply: true, seed, allowMissingMedia: true, out: () => undefined }),
    ]);
    expect([item(a, 'page', 'features/payments').action, item(b, 'page', 'features/payments').action].sort()).toEqual(['unchanged', 'update']);
    expect(await versionsOf(id)).toHaveLength(n0 + 1);
  });

  it('the plans table is never written; the plan says whether its texts still match plans.ts', async () => {
    await db.update(saasPlans).set({ tagline: L2('شعار المالك', 'The owner’s tagline') }).where(eq(saasPlans.code, 'standard'));
    const r = await sync({ apply: true, seed: seedOf(...v4) });
    expect(r.code).toBe(0);
    expect(lines.some((l) => /^plans: not synced — .*'standard' plan's tagline differs from cms\/seed\/plans\.ts/.test(l))).toBe(true);
    expect((await db.select().from(saasPlans).where(eq(saasPlans.code, 'standard')))[0]!.tagline).toEqual(L2('شعار المالك', 'The owner’s tagline'));
  });

  it('the CLI: --dry-run is the default; usage errors for conflicting modes and unknown kinds', async () => {
    const out: string[] = [];
    expect(typeof (await cmsSync([], { out: (l) => out.push(l) }))).toBe('number');
    expect(out[0]).toMatch(/: dry run \(nothing is written/);
    await expect(cmsSync(['--apply', '--dry-run'])).rejects.toBeInstanceOf(UsageError);
    await expect(cmsSync(['--only', 'pages,menus'])).rejects.toThrow(/--only takes media, pages, globals, posts, categories \(not: menus\)/);
    await expect(cmsSync(['--force'])).rejects.toThrow();
  });
});
