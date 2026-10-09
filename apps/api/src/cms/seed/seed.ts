/**
 * Writes the CMS seed into the PLATFORM database (docs/SAAS-DESIGN.md §2.1 «Seed content»; called by cli/migrate.ts
 * after the platform migrations). It runs only while `cms_pages` is empty — the first deploy of Phase 1, or a fresh
 * development database — so content the team edited is never touched, and a second run is a no-op.
 *
 * One runInPlatformTx() transaction (all or nothing), serialized by a transaction-level advisory lock so two migrate
 * processes cannot both seed. Once `cms_pages` has a row the seed does nothing else — not even validate its documents —
 * so a later catalog change can never make a production `migrate --all` fail over content it would not write. When it
 * does write:
 *  - every page with its draft AND an immutable version 1 (`published_version_id`, status `published`);
 *  - the globals (draft = published), the help and blog categories and the published posts, each skipped when a row
 *    with its key already exists;
 *  - the `standard` plan's tagline and features, only while they are still what migration 0002 wrote;
 *  - the `platform` site epoch bumped, so a running ecms-site reloads within its 15 s poll (no purge call: the CLI has
 *    no site key, and nothing serves the new content before the epoch moves).
 * Every document is validated with the shared zod schemas before anything is written (a failure rolls back: nothing
 * is written, and the next migrate tries again).
 */
import { and, eq, sql } from 'drizzle-orm';
import { CMS_SLUG_RE, SITE_SCOPE_PLATFORM, checkPlanFeatures, parsePageDoc, siteSeoSchema, type SitePageDoc } from '@ecms/shared';
import { env } from '../../config/env.js';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { migratePlatform } from '../../db/migrator.js';
import { cmsCategories, cmsGlobals, cmsPages, cmsPageVersions, cmsPosts, saasPlans, siteState } from '../../db/platform.schema.js';
import type { PlatformDb } from '../../db/types.js';
import { SEED_GLOBAL_KEYS, seedGlobals } from './globals.js';
import { SEED_PAGES } from './pages/index.js';
import { PLAN_TAGLINE_0002, SEED_PLAN_CODE, SEED_PLAN_FEATURES, SEED_PLAN_TAGLINE } from './plans.js';
import { SEED_CATEGORIES, SEED_POSTS } from './posts.js';
import type { SeedPage } from './types.js';

/** pg_advisory_xact_lock key of the seed (the migrator's session lock is 727001). */
const SEED_LOCK_KEY = 727102;
/** The local development platform database (db/migrator.ts refuses it under vitest too). */
const SHARED_DEV_PLATFORM_DB = 'ecms_platform';
/** `cms_page_versions.note` of the seeded versions. */
export const SEED_VERSION_NOTE = 'seed';

export interface CmsSeedResult {
  /** false: `cms_pages` already had rows, nothing was written */
  seeded: boolean;
  pages: number;
  globals: number;
  categories: number;
  posts: number;
  /** the `standard` plan's texts were filled in */
  plan: boolean;
  /** the platform site epoch after the seed (null when skipped) */
  epoch: number | null;
}

/** Every seeded page document, validated (parsePageDoc) and as the parser returns it; throws on the first problem. */
export function checkedSeedPages(pages: readonly SeedPage[] = SEED_PAGES): { slug: string; doc: SitePageDoc }[] {
  const seen = new Set<string>();
  return pages.map((p) => {
    if (!CMS_SLUG_RE.test(p.slug) || seen.has(p.slug)) throw new Error(`cms seed: bad or duplicate page slug '${p.slug}'`);
    seen.add(p.slug);
    const r = parsePageDoc(p.doc);
    if (!r.success) throw new Error(`cms seed: page '${p.slug}' is not a valid document: ${r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
    return { slug: p.slug, doc: r.data };
  });
}

function checkPosts(): void {
  const cats = new Set(SEED_CATEGORIES.map((c) => `${c.kind}:${c.slug}`));
  for (const p of SEED_POSTS) {
    if (!CMS_SLUG_RE.test(p.slug)) throw new Error(`cms seed: bad post slug '${p.slug}'`);
    if (!cats.has(`${p.kind}:${p.category}`)) throw new Error(`cms seed: post '${p.slug}' has no category '${p.category}'`);
    if (!siteSeoSchema.safeParse(p.seo).success) throw new Error(`cms seed: post '${p.slug}' has invalid SEO`);
  }
  if (!checkPlanFeatures(SEED_PLAN_FEATURES).ok) throw new Error('cms seed: invalid plan features');
}

const skipped = (): CmsSeedResult => ({ seeded: false, pages: 0, globals: 0, categories: 0, posts: 0, plan: false, epoch: null });

/**
 * Seed the CMS when `cms_pages` is empty. `db`: a platform database handle (tests); `now`: the publish time of every
 * seeded row (the posts are staggered a minute apart before it, newest first); `pages`: the pages to write (tests
 * only; SEED_PAGES otherwise).
 */
export async function seedCms(opts: { db?: PlatformDb; now?: Date; pages?: readonly SeedPage[] } = {}): Promise<CmsSeedResult> {
  // like migratePlatform(): a spec must never write into the development database every worktree shares
  if (process.env['VITEST'] && !opts.db && env().PLATFORM_DB === SHARED_DEV_PLATFORM_DB) {
    throw new Error(`tests must not seed the shared '${SHARED_DEV_PLATFORM_DB}' database: use test/platform/platform-test-db.ts`);
  }
  const pages = opts.pages ?? SEED_PAGES;
  return runInPlatformTx(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${SEED_LOCK_KEY})`);
    const [existing] = await tx.select({ id: cmsPages.id }).from(cmsPages).limit(1);
    if (existing) return skipped();
    // validated only now that they will be written; a failure rolls the (still empty) transaction back
    const docs = new Map(checkedSeedPages(pages).map((p) => [p.slug, p.doc]));
    checkPosts();
    const now = opts.now ?? new Date();

    const pageIds = new Map<string, number>();
    for (const p of pages) {
      const doc = docs.get(p.slug)!;
      const [page] = await tx.insert(cmsPages).values({
        slug: p.slug, kind: p.kind, title: p.title, nav: p.nav, langs: p.langs, draft: doc, draftRev: 1, draftUpdatedAt: now,
        legalVersion: p.legalVersion, status: 'published', createdAt: now, updatedAt: now,
      }).returning({ id: cmsPages.id });
      const [version] = await tx.insert(cmsPageVersions).values({
        pageId: page!.id, versionNo: 1, doc: { ...doc, title: p.title }, publishedAt: now, publishedBy: null, note: SEED_VERSION_NOTE,
      }).returning({ id: cmsPageVersions.id });
      await tx.update(cmsPages).set({ publishedVersionId: version!.id }).where(eq(cmsPages.id, page!.id));
      pageIds.set(p.slug, page!.id);
    }

    const globals = seedGlobals(pageIds);
    const globalRows = await tx.insert(cmsGlobals).values(SEED_GLOBAL_KEYS.map((key) => ({
      key, draft: globals[key], draftRev: 1, draftUpdatedAt: now, published: globals[key], publishedAt: now, publishedBy: null,
    }))).onConflictDoNothing().returning({ key: cmsGlobals.key });

    const categoryRows = await tx.insert(cmsCategories).values(SEED_CATEGORIES.map((c) => ({
      kind: c.kind, slug: c.slug, name: c.name, description: c.description, icon: c.icon, sort: c.sort, active: true,
    }))).onConflictDoNothing().returning({ id: cmsCategories.id });
    const categoryIds = new Map((await tx.select({ id: cmsCategories.id, kind: cmsCategories.kind, slug: cmsCategories.slug }).from(cmsCategories))
      .map((c) => [`${c.kind}:${c.slug}`, c.id]));

    const rank = { blog: 0, help: 0 };
    const postRows = await tx.insert(cmsPosts).values(SEED_POSTS.map((p) => ({
      kind: p.kind, slug: p.slug, categoryId: categoryIds.get(`${p.kind}:${p.category}`) ?? null, title: p.title, excerpt: p.excerpt,
      bodyMd: p.body, bodyPublished: p.body, authorName: p.author, tags: p.tags, seo: p.seo, langs: ['ar', 'en'], status: 'published' as const,
      publishedAt: new Date(now.getTime() - 60_000 * rank[p.kind]++), featured: p.featured, createdAt: now, updatedAt: now,
    }))).onConflictDoNothing().returning({ id: cmsPosts.id });

    const features = await tx.update(saasPlans).set({ features: SEED_PLAN_FEATURES, updatedAt: now })
      .where(and(eq(saasPlans.code, SEED_PLAN_CODE), sql`${saasPlans.features} = '[]'::jsonb`)).returning({ id: saasPlans.id });
    const tagline = await tx.update(saasPlans).set({ tagline: SEED_PLAN_TAGLINE, updatedAt: now })
      .where(and(eq(saasPlans.code, SEED_PLAN_CODE), sql`${saasPlans.tagline} = ${JSON.stringify(PLAN_TAGLINE_0002)}::jsonb`)).returning({ id: saasPlans.id });

    const [state] = await tx.insert(siteState).values({ scopeKey: SITE_SCOPE_PLATFORM, epoch: 1, publishedAt: now })
      .onConflictDoUpdate({ target: siteState.scopeKey, set: { epoch: sql`${siteState.epoch} + 1`, publishedAt: now } })
      .returning({ epoch: siteState.epoch });

    return {
      seeded: true, pages: pageIds.size, globals: globalRows.length, categories: categoryRows.length, posts: postRows.length,
      plan: features.length + tagline.length > 0, epoch: state!.epoch,
    };
  }, opts.db);
}

/** The CLI's line for a seed result. */
export function describeSeed(r: CmsSeedResult): string {
  return r.seeded
    ? `cms seeded: ${r.pages} pages, ${r.globals} globals, ${r.categories} categories, ${r.posts} posts${r.plan ? ', plan texts' : ''} (site epoch ${r.epoch})`
    : 'cms seed skipped: cms_pages already has content';
}

/** `migrate.js --platform`: the platform migrations, then the seed (a no-op once there is content). */
export async function migratePlatformAndSeed(): Promise<{ version: number; seed: CmsSeedResult }> {
  const version = await migratePlatform();
  return { version, seed: await seedCms() };
}
