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
 * Phase 7 (P7-C, docs/PHASE7-PLAN.md §C.5): the manifest's media (cms/seed/media/manifest.ts) are imported first — only
 * when CMS_SEED_MEDIA_DIR is set (their files checked and written before the transaction, as cms-sync does) — and the
 * documents use their ids; without it every `m.ref(key)` is null and every Markdown `media:` reference line is dropped.
 * Phase 9b (item 7): content that needs the app is held as cms-sync holds it (held.ts): the platform setting `apps` is
 * read in the transaction (seedOffer(); on a fresh platform it lists no center), a post with `requires` is not written
 * and a page with a held form (the privacy policy) is written in it.
 */
import { and, eq, sql } from 'drizzle-orm';
import { CMS_SLUG_RE, SITE_SCOPE_PLATFORM, appsAnyMobile, checkPlanFeatures, parsePageDoc, siteSeoSchema, type SitePageDoc } from '@ecms/shared';
import { getSetting } from '../../commerce/settings/platform-settings.js';
import { env } from '../../config/env.js';
import { MediaService, type PreparedItem } from '../../core/media/media.service.js';
import { writeMediaFiles } from '../../core/media/storage.js';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import { migratePlatform } from '../../db/migrator.js';
import { cmsCategories, cmsGlobals, cmsPages, cmsPageVersions, cmsPosts, saasPlans, siteState } from '../../db/platform.schema.js';
import type { PlatformConn, PlatformDb } from '../../db/types.js';
import { SEED_GLOBAL_KEYS, seedGlobals } from './globals.js';
import { HELD_REASON, NOTHING_OFFERED, isOffered, pageHeld, pageUnder, type SeedOffer } from './held.js';
import { SEED_PAGES } from './pages/index.js';
import { PLAN_TAGLINE_0002, SEED_PLAN_CODE, SEED_PLAN_FEATURES, SEED_PLAN_TAGLINE } from './plans.js';
import { SEED_CATEGORIES, SEED_POSTS, seedPostSeo } from './posts.js';
import { loadSeedMedia } from './media/load.js';
import { SEED_MEDIA } from './media/manifest.js';
import { NO_SEED_MEDIA, manifestByKey, resolveSeedMarkdown, resolveSeedMarkdownIn, seedMediaOf } from './media/resolve.js';
import type { SeedMedia, SeedMediaItem } from './media/types.js';
import type { SeedPage, SeedRequires } from './types.js';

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
  /** Phase 9b (item 7): what was held (held.ts): `post:<kind>/<slug>`, `page:<slug> «<section>»` */
  held: string[];
}

/**
 * Phase 9b (item 7): what the platform offers now, for the seed's held content (held.ts) — `apps` once the platform
 * setting `apps` lists a center (appsAnyMobile). Fail-closed: a read error offers nothing.
 */
export async function seedOffer(conn: PlatformConn): Promise<SeedOffer> {
  try {
    return appsAnyMobile(await getSetting('apps', conn)) ? new Set<SeedRequires>(['apps']) : NOTHING_OFFERED;
  } catch {
    return NOTHING_OFFERED;
  }
}

/**
 * How a run resolves the seed's media references (Phase 7): the library ids (`media`), the manifest and which of its
 * items are available for Markdown (`available`), and who hears a reference that resolves to nothing (`onDrop`).
 */
export interface SeedMediaContext {
  media: SeedMedia;
  items: ReadonlyMap<string, SeedMediaItem>;
  available: (key: string) => boolean;
  onDrop?: (key: string) => void;
}

/** No media at all: every `m.ref` null, every Markdown `media:` line dropped. */
export const NO_MEDIA_CONTEXT: SeedMediaContext = { media: NO_SEED_MEDIA, items: new Map(), available: () => false };

/** A seed page's document with its media resolved (its `media` builder when it has one, its Markdown references). */
export function seedPageDoc(p: SeedPage, m: SeedMediaContext = NO_MEDIA_CONTEXT): SitePageDoc {
  const doc = p.media ? p.media(m.media) : p.doc;
  return resolveSeedMarkdownIn(doc, m.items, m.available, m.onDrop);
}

/** A seed Markdown body (post, help) with its `media:` references resolved. */
export const seedMarkdown = (md: string, m: SeedMediaContext = NO_MEDIA_CONTEXT): string => resolveSeedMarkdown(md, m.items, m.available, m.onDrop);

/** Every seeded page document, validated (parsePageDoc) and as the parser returns it; throws on the first problem. */
export function checkedSeedPages(pages: readonly SeedPage[] = SEED_PAGES, m: SeedMediaContext = NO_MEDIA_CONTEXT): { slug: string; doc: SitePageDoc }[] {
  const seen = new Set<string>();
  return pages.map((p) => {
    if (!CMS_SLUG_RE.test(p.slug) || seen.has(p.slug)) throw new Error(`cms seed: bad or duplicate page slug '${p.slug}'`);
    seen.add(p.slug);
    const r = parsePageDoc(seedPageDoc(p, m));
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

/** A post body (both languages) with its media references resolved. */
const seedBody = (body: { ar: string; en: string }, m: SeedMediaContext) => ({ ar: seedMarkdown(body.ar, m), en: seedMarkdown(body.en, m) });

const skipped = (): CmsSeedResult => ({ seeded: false, pages: 0, globals: 0, categories: 0, posts: 0, plan: false, epoch: null, held: [] });

/**
 * Seed the CMS when `cms_pages` is empty. `db`: a platform database handle (tests); `now`: the publish time of every
 * seeded row (the posts are staggered a minute apart before it, newest first); `pages`: the pages to write (tests
 * only; SEED_PAGES otherwise).
 */
export async function seedCms(opts: { db?: PlatformDb; now?: Date; pages?: readonly SeedPage[]; mediaDir?: string | null; media?: readonly SeedMediaItem[] } = {}): Promise<CmsSeedResult> {
  // like migratePlatform(): a spec must never write into the development database every worktree shares
  if (process.env['VITEST'] && !opts.db && env().PLATFORM_DB === SHARED_DEV_PLATFORM_DB) {
    throw new Error(`tests must not seed the shared '${SHARED_DEV_PLATFORM_DB}' database: use test/platform/platform-test-db.ts`);
  }
  const pages = opts.pages ?? SEED_PAGES;
  const manifest = opts.media ?? SEED_MEDIA;
  const mediaDir = opts.mediaDir === undefined ? (env().CMS_SEED_MEDIA_DIR ?? null) : opts.mediaDir;
  // Phase 7: the media files are checked and written BEFORE the transaction (content-addressed: harmless if it rolls
  // back), and only for a CMS that is still empty and a run that has a media directory
  const prepared = new Map<string, PreparedItem>();
  if (mediaDir && manifest.length) {
    const [any] = await (opts.db ?? platformDb()).select({ id: cmsPages.id }).from(cmsPages).limit(1);
    if (!any) {
      for (const item of manifest) {
        const r = await loadSeedMedia(item, mediaDir);
        if (!r.ok) throw new Error(`cms seed: media '${item.key}': ${r.problem}`);
        await writeMediaFiles(r.prepared.files);
        prepared.set(item.key, r.prepared);
      }
    }
  }
  return runInPlatformTx(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${SEED_LOCK_KEY})`);
    const [existing] = await tx.select({ id: cmsPages.id }).from(cmsPages).limit(1);
    if (existing) return skipped();
    // the media first (images before videos: a video's poster is an image of the manifest)
    const ids = new Map<string, number>();
    const service = new MediaService();
    for (const item of [...manifest].sort((a, b) => Number(a.kind === 'video') - Number(b.kind === 'video'))) {
      const p = prepared.get(item.key);
      if (!p) continue;
      const poster = item.posterKey ? ids.get(item.posterKey) ?? null : null;
      const r = await service.importPrepared(p, { alt: item.alt, posterMediaId: poster }, 'cms_sync', tx);
      ids.set(item.key, r.row.id);
    }
    const mctx: SeedMediaContext = prepared.size
      ? { media: seedMediaOf(ids), items: manifestByKey(manifest), available: (k) => ids.has(k) }
      : NO_MEDIA_CONTEXT;
    // Phase 9b (item 7): the app's content only once the platform offers the app
    const offer = await seedOffer(tx);
    const held = [
      ...pages.filter((p) => pageHeld(p, offer)).map((p) => `page:${p.slug} ${p.whileHeld!.sections.map((x) => `«${x}»`).join(' ')}`),
      ...SEED_POSTS.filter((p) => !isOffered(offer, p.requires)).map((p) => `post:${p.kind}/${p.slug}`),
    ];
    const shown = pages.map((p) => pageUnder(p, offer));
    // validated only now that they will be written; a failure rolls the (still empty) transaction back
    const docs = new Map(checkedSeedPages(shown, mctx).map((p) => [p.slug, p.doc]));
    checkPosts();
    const now = opts.now ?? new Date();

    const pageIds = new Map<string, number>();
    for (const p of shown) {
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

    const globals = seedGlobals(pageIds, mctx.media);
    const globalRows = await tx.insert(cmsGlobals).values(SEED_GLOBAL_KEYS.map((key) => ({
      key, draft: globals[key], draftRev: 1, draftUpdatedAt: now, published: globals[key], publishedAt: now, publishedBy: null,
    }))).onConflictDoNothing().returning({ key: cmsGlobals.key });

    const categoryRows = await tx.insert(cmsCategories).values(SEED_CATEGORIES.map((c) => ({
      kind: c.kind, slug: c.slug, name: c.name, description: c.description, icon: c.icon, sort: c.sort, active: true,
    }))).onConflictDoNothing().returning({ id: cmsCategories.id });
    const categoryIds = new Map((await tx.select({ id: cmsCategories.id, kind: cmsCategories.kind, slug: cmsCategories.slug }).from(cmsCategories))
      .map((c) => [`${c.kind}:${c.slug}`, c.id]));

    const rank = { blog: 0, help: 0 };
    const postRows = await tx.insert(cmsPosts).values(SEED_POSTS.filter((p) => isOffered(offer, p.requires)).map((p) => ({
      kind: p.kind, slug: p.slug, categoryId: categoryIds.get(`${p.kind}:${p.category}`) ?? null, title: p.title, excerpt: p.excerpt,
      bodyMd: seedBody(p.body, mctx), bodyPublished: seedBody(p.body, mctx), authorName: p.author, tags: p.tags, seo: seedPostSeo(p, mctx.media), langs: ['ar', 'en'], status: 'published' as const,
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
      plan: features.length + tagline.length > 0, epoch: state!.epoch, held,
    };
  }, opts.db);
}

/** The CLI's line for a seed result. */
export function describeSeed(r: CmsSeedResult): string {
  if (!r.seeded) return 'cms seed skipped: cms_pages already has content';
  const held = r.held.length ? `; held (${HELD_REASON.apps}): ${r.held.join(', ')}` : '';
  return `cms seeded: ${r.pages} pages, ${r.globals} globals, ${r.categories} categories, ${r.posts} posts${r.plan ? ', plan texts' : ''} (site epoch ${r.epoch})${held}`;
}

/** `migrate.js --platform`: the platform migrations, then the seed (a no-op once there is content). */
export async function migratePlatformAndSeed(): Promise<{ version: number; seed: CmsSeedResult }> {
  const version = await migratePlatform();
  return { version, seed: await seedCms() };
}
