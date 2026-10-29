/**
 * cms-sync (Phase 6 WP-C; docs/PHASE6-MARKETING-PLAN.md «C — content shipping», docs/OPS.md «Updating the site's content
 * (cms-sync)»): brings the platform CMS up to the seed (cms/seed/**) — the marketing pages, the globals, the help and
 * blog posts and their categories — and never overwrites an admin's edit. `migrate` seeds only an EMPTY CMS
 * (cms/seed/seed.ts); this is how a later seed reaches a CMS that already has content.
 *
 *   node --env-file=.env dist/cli/cms-sync.js [--dry-run (default) | --apply] [--only pages,globals,posts,categories] [--archive-removed]
 *
 * Items are matched by their natural keys: a page by its slug (the home, 404 and 500 pages by their kind), a global by
 * its key, a post and a category by section + slug. The plan says, per item:
 *   create             missing: created and published, as the editor would (an empty page, its draft, «نشر»);
 *   update             differs from the seed and untouched: the seed's content is saved and published (a new version);
 *   unchanged          equal to the seed (both sides compared after the parsing the editor's save applies);
 *   skipped            differs, but an admin edited it (who and when, when known), an admin scheduled it, or its address
 *                      is taken (a redirect an admin made or left, a page of another kind, an admin's pending slug);
 *   removed-from-seed  in the CMS but no longer in the seed: reported, never deleted; with `--archive-removed` archived
 *                      when it is untouched and nothing live still links to it (a help category: no live post in it).
 * Untouched = no user ever saved or published it (`draft_updated_by` / `published_by` of the item and of every version
 * of a page, `updated_by` of a post, and no platform_audit entry of an admin about it), OR its stored state still
 * hashes to the fingerprint this tool recorded when it last wrote it (`cms_sync_state`, migration 0009), i.e. its live
 * content and draft are still what the seed or this tool wrote.
 *
 * --dry-run: one READ ONLY transaction, nothing is written; the publish checks run against the state the sync would
 * leave (live paths + what it creates − what it archives). Exit 1 when they find a problem (--apply would refuse).
 *
 * --apply: ONE platform transaction (the seed's advisory lock, every CMS row locked first, the plan made inside it),
 * through the code the console runs: categories through the engine hooks of `cms-category`; pages through
 * PagesService (insertPage, saveDraft, publishNow — version note «cms-sync», publisher null, the last 30 versions
 * kept, the slug / redirect rules); posts through the `cms-post` hooks and PostsService (writeDraft, publishNow);
 * globals through GlobalsService (save, publishInTx: their own publish checks). Pages and posts may link to each other,
 * so they go live together and their publish checks (checkPublishable) run on the state after the writes; any problem
 * rolls everything back. Archiving (no console path for pages and posts) sets `status = 'archived'` and bumps the
 * epoch; a category is archived through its hooks (`active` false). Fingerprints are recorded for what was written and
 * for untouched items equal to the seed. After the commit: ONE purge of ecms-site (site-purge.ts sends one per
 * transaction, with the last epoch; the CLI waits for its answer), and a `cms.sync` platform_audit entry (counts and
 * keys, no content). A failure leaves the CMS as it was: run it again. A run with nothing to do writes nothing.
 * The platform CMS never feeds `site_refresh_queue` (the center websites' data refresher): nothing to do there.
 *
 * Plans (cms/seed/plans.ts) are NOT synced: the `standard` plan's tagline and features live in the billing table
 * `plans`, edited in /admin/plans with its prices; the plan only says whether they still match the seed's.
 *
 * Output: the plan per item (what differs, truncated), the totals, the epoch and the purge's outcome. Never a secret.
 *
 * Phase 7 (P7-C, docs/PHASE7-PLAN.md §C.5) — the MEDIA step, first (order: media → category → page → post → global):
 * the repo manifest (cms/seed/media/manifest.ts) names every screenshot and clip by key and address; their files are in
 * the media directory (`--media-dir`, else CMS_SEED_MEDIA_DIR, else /var/lib/ecms/seed-media; scripts/media-ship.sh
 * fills it). Per item: `create` (not in the library) · `revive` (deleted: brought back with its files) · `update` (the
 * alt text or a video's poster differs and the item is untouched: no admin edited it, or it still hashes to its
 * fingerprint, cms_sync_state kind 'media') · `unchanged` · `skipped` (differs, but an admin edited or uploaded it) ·
 * `missing` (a file is not in the directory, its sha256 or size differs, the server's checks refuse it, or its address is
 * not the manifest's). Files are read only for what is not in the library yet; the dry run verifies them and runs the
 * server's own checks (the console upload's, checkMediaVideo) with no write, predicting the ids it would create. --apply
 * writes the files BEFORE its transaction (content-addressed: an orphan left by a rollback is harmless), imports the rows
 * inside it (MediaService.importPrepared, source `cms_sync`), re-writes a revived item's files after the commit, then
 * resolves the documents: `m.ref(key)` (SeedPage.media) to the library ids, Markdown `![alt](media:<key> "…")` to the
 * item's deterministic file. A reference to a key the manifest does not have is a warning of the dry run and refuses
 * --apply (as does a `missing` item), unless --allow-missing-media: then the reference resolves to nothing (a block keeps
 * its mock screen, a Markdown line is dropped).
 *
 * R5 (2026-10-22, cms/seed/gates.ts; docs/OPS.md §14 «Content held until the app ships»): content about an offer that is not
 * available is HELD — the help article about the mobile app (`requires: 'apps'`) is planned `held` («app not offered»):
 * never created, updated or archived; the privacy policy is synced without its apps section (the page's line says so).
 * The gate `apps` opens when the platform setting `apps.mobile` lists a center, or with `--include-app-content`.
 * p9b-int: the gate `video` (help article 23 «دروس الفيديو المحمي», `requires: 'video'`) opens when the platform setting
 * `learning.video` gives protected video to a center, or with `--include-video-content`; held: «video not offered».
 */
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { and, desc, eq, inArray, isNotNull, like, sql } from 'drizzle-orm';
import type { z } from 'zod';
import {
  CMS_GLOBAL_KEYS, SITE_SCOPE_PLATFORM, parsePageDoc, siteSeoSchema,
  type CmsGlobalKey, type CmsPageKind, type CmsPostKind, type CmsPublishIssue, type L, type SitePageDoc, type SiteSection,
} from '@ecms/shared';
import { CMS_GLOBAL_SCHEMAS } from '../cms/globals-schema.js';
import { GlobalsService, validateGlobal } from '../cms/globals.service.js';
import { registerCmsHooks } from '../cms/hooks.js';
import { loadLinkContext } from '../cms/links.js';
import { PagesService, draftMeta, type PageRow } from '../cms/pages.service.js';
import { blogTagPaths, bothLangPaths, cmsPagePath, cmsPostPath, helpCategoryPath } from '../cms/paths.js';
import { PostsService, isPostLive, type PostRow } from '../cms/posts.service.js';
import { globalIssues, mediaInfoOf, pageIssues, postIssues, type LinkContext } from '../cms/publish-check.js';
import {
  cmsSegmentSchema, createPageSchema, savePageDraftSchema, savePostDraftSchema, storedPageDoc,
  type CreatePageInput, type SavePageDraftInput, type SavePostDraftInput,
} from '../cms/schemas.js';
import {
  DEFAULT_SEED_MEDIA_DIR, NO_MEDIA_CONTEXT, SEED_CATEGORIES, SEED_MEDIA, SEED_PAGES, SEED_PLAN_CODE, SEED_PLAN_FEATURES, SEED_PLAN_TAGLINE, SEED_POSTS,
  GATE_HELD, checkedSeedPages, heldPartOf, isOffered, loadSeedMedia, manifestByKey, pageFor, resolveSeedMarkdownIn, seedGatesOf, seedGlobals,
  seedManifestProblems, seedMarkdown, seedMediaOf,
  type SeedCategory, type SeedGates, type SeedMedia, type SeedMediaContext, type SeedMediaItem, type SeedMediaLoad, type SeedPage, type SeedPost,
} from '../cms/seed/index.js';
import { seedPostSeo } from '../cms/seed/posts.js';
import { indexNow, indexNowConfig } from '../cms/indexnow.js';
import { bumpSiteEpoch, purgeTarget, sitePurgeStats, type SitePurgeStats } from '../cms/site-purge.js';
import { getSetting } from '../commerce/settings/platform-settings.js';
import { env } from '../config/env.js';
import { MediaService, mediaUsage, type PreparedItem } from '../core/media/media.service.js';
import { writeMediaFiles } from '../core/media/storage.js';
import { runInPlatformTx } from '../core/tenancy/tenant-context.js';
import { platformDb } from '../db/platform-db.js';
import {
  cmsCategories, cmsGlobals, cmsMedia, cmsPageVersions, cmsPages, cmsPosts, cmsRedirects, cmsSyncState, platformAdmins, platformAudit, saasPlans, siteState,
} from '../db/platform.schema.js';
import type { PlatformConn, PlatformDb } from '../db/types.js';
import { platformAuditLog } from '../platform/audit.js';
import { getHooks, type Values } from '../registry/hooks.js';
import { learningVideoOfferedAny } from '../learning/learning-state.js';
import { runCli, UsageError } from './run.js';

const USAGE = 'cms-sync.js [--dry-run | --apply] [--only media,pages,globals,posts,categories] [--archive-removed] [--media-dir <dir>] [--allow-missing-media] [--include-app-content] [--include-video-content]';

export type SyncItemType = 'media' | 'category' | 'page' | 'post' | 'global';
export type SyncAction = 'create' | 'revive' | 'update' | 'unchanged' | 'skipped' | 'missing' | 'removed-from-seed' | 'held';

/** The order of the plan and of the writes: the media first (the documents use their ids), a post needs its category, a global's links the pages. */
const ORDER: readonly SyncItemType[] = ['media', 'category', 'page', 'post', 'global'];
const ONLY_NAMES: Readonly<Record<string, SyncItemType>> = { media: 'media', categories: 'category', pages: 'page', posts: 'post', globals: 'global' };
const GROUP: Readonly<Record<SyncItemType, string>> = { media: 'media', category: 'categories', page: 'pages', post: 'posts', global: 'globals' };
const ACTIONS: readonly SyncAction[] = ['create', 'revive', 'update', 'unchanged', 'skipped', 'missing', 'removed-from-seed', 'held'];

/** `cms_page_versions.note` of the versions this tool publishes (the seed's are «seed»). */
export const CMS_SYNC_NOTE = 'cms-sync';
/** The seed's advisory lock (cms/seed/seed.ts SEED_LOCK_KEY): the seed and a sync, or two syncs, never write at once. */
const CMS_WRITE_LOCK = 727102;
/** Kinds a site has one of: matched by kind, whatever their slug. */
const SINGLETON_KINDS: readonly CmsPageKind[] = ['home', 'system_404', 'system_500'];
const LINE_MAX = 240;
const EXCERPT_MAX = 36;
/** SEO-A: how long the CLI waits for the IndexNow pings of its publishes (cms/indexnow.ts) before it exits. */
const INDEXNOW_CLI_WAIT_MS = 20_000;

/** How long the CLI waits for ecms-site's answer to the purge (site-purge.ts gives up after 2 s). */
const PURGE_WAIT_MS = 3_000;

/* ------------------------------------------------------------------ the seed (a spec swaps it) */

/** What the sync brings the CMS to: cms/seed/** by default. */
export interface CmsSyncSeed {
  pages: readonly SeedPage[];
  /** the globals, with the links to pages carrying their ids (page slug → `cms_pages.id`) and the media library's */
  globals(pageIds: ReadonlyMap<string, number>, media: SeedMedia): Partial<Record<CmsGlobalKey, unknown>>;
  /** Phase 7: the media manifest (cms/seed/media/manifest.ts); absent = none */
  media?: readonly SeedMediaItem[];
  categories: readonly SeedCategory[];
  posts: readonly SeedPost[];
  /** the public plan's texts (plans.ts): compared, never written */
  plan: { code: string; tagline: L; features: unknown } | null;
}

export function defaultSyncSeed(): CmsSyncSeed {
  return {
    pages: SEED_PAGES,
    globals: (ids, media) => ({ ...seedGlobals(ids, media) }),
    media: SEED_MEDIA,
    categories: SEED_CATEGORIES,
    posts: SEED_POSTS,
    plan: { code: SEED_PLAN_CODE, tagline: SEED_PLAN_TAGLINE, features: SEED_PLAN_FEATURES },
  };
}

/* ------------------------------------------------------------------ the plan */

export interface SyncItem {
  type: SyncItemType;
  /** natural key: a page's slug, a global's key, `<section>/<slug>` of a post or category */
  key: string;
  action: SyncAction;
  /** what differs (update / skipped), or the new item's name (create) */
  changes: string[];
  /** why it is skipped or kept, or what happens to it */
  note: string | null;
  /** publish problems: predicted (dry run) or found (--apply, which then writes nothing) */
  issues: string[];
  /** removed-from-seed: archived (by --apply) or to be archived (dry run) */
  archive: boolean;
  /** unchanged, untouched and without its fingerprint: --apply records it */
  baseline: boolean;
  rowId: number | null;
  /** the Arabic paths it lives at (link checks, the archive's link scan) */
  paths: string[];
  page?: { create: CreatePageInput; draft: SavePageDraftInput; doc: SitePageDoc };
  /** Phase 7: a manifest item — what the library should hold, the checked files when it needs them, its (predicted) id */
  media?: { item: SeedMediaItem; want: { alt: L; posterMediaId: number | null }; prepared: PreparedItem | null; id: number | null };
  post?: { kind: CmsPostKind; slug: string; category: string; input: SavePostDraftInput };
  category?: Values;
  global?: unknown;
}

const isWrite = (i: SyncItem): boolean => i.action === 'create' || i.action === 'update' || i.action === 'revive';

function newItem(type: SyncItemType, key: string, rowId: number | null, paths: string[]): SyncItem {
  return { type, key, action: 'unchanged', changes: [], note: null, issues: [], archive: false, baseline: false, rowId, paths };
}

/* ------------------------------------------------------------------ canonical form, fingerprints */

/** JSON with sorted keys and no `undefined` members (jsonb gives keys back in its own order). */
export function canon(v: unknown): string {
  if (v instanceof Date) return JSON.stringify(v.toISOString());
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canon(x))).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

const hashOf = (v: unknown): string => createHash('sha256').update(canon(v)).digest('hex');
const same = (a: unknown, b: unknown): boolean => canon(a) === canon(b);

type CategoryRow = typeof cmsCategories.$inferSelect;
type GlobalRow = typeof cmsGlobals.$inferSelect;

/** The stored state a fingerprint is taken of (raw: stable across catalog versions). */
const pageRaw = (p: PageRow, liveDoc: unknown) => ({
  kind: p.kind, slug: p.slug, title: p.title, nav: p.nav, langs: p.langs, legalVersion: p.legalVersion, status: p.status, publishAt: p.publishAt,
  draft: p.draft, live: liveDoc ?? null,
});
const postRaw = (p: PostRow) => ({
  kind: p.kind, slug: p.slug, categoryId: p.categoryId, title: p.title, excerpt: p.excerpt, bodyMd: p.bodyMd, bodyPublished: p.bodyPublished,
  coverMediaId: p.coverMediaId, authorName: p.authorName, tags: p.tags, seo: p.seo, langs: p.langs, status: p.status, publishAt: p.publishAt, featured: p.featured,
});
const categoryRaw = (c: CategoryRow) => ({ kind: c.kind, slug: c.slug, name: c.name, description: c.description, icon: c.icon, sort: c.sort, active: c.active });
const globalRaw = (g: GlobalRow) => ({ draft: g.draft, published: g.published ?? null });
/** Phase 7: what a media fingerprint is taken of — what the sync writes of an item (the files never change: content-addressed). */
const mediaRaw = (m: Pick<MediaRow, 'alt' | 'posterMediaId'>) => ({ alt: m.alt, posterMediaId: m.posterMediaId ?? null });
type MediaRow = typeof cmsMedia.$inferSelect;

/* ------------------------------------------------------------------ the database's state */

/** Who last touched an item, as far as the database says. */
interface Who {
  by: number | null;
  at: Date | null;
  what: string;
}

interface DbState {
  pages: PageRow[];
  /** the live version's document by page id */
  live: Map<number, unknown>;
  /** the newest version a USER published, by page id */
  userVersion: Map<number, Who>;
  posts: PostRow[];
  categories: CategoryRow[];
  globals: Map<CmsGlobalKey, GlobalRow>;
  /** Phase 7: the library rows of the manifest's addresses (deleted ones too), by sha256 */
  media: Map<string, MediaRow>;
  /** Phase 7: the id the next new cms_media row gets (the dry run's predictions) */
  nextMediaId: number;
  /** the newest platform_audit entry of an admin about an item: `page:<id>`, `post:<id>`, `category:<id>`, `global:<key>` */
  audited: Map<string, Who>;
  /** cms_sync_state by `<type>:<key>` */
  fingerprints: Map<string, { rowId: number | null; hash: string }>;
  admins: Map<number, string>;
  redirects: Set<string>;
  epoch: number;
}

const auditId = (v: unknown): number | null => (typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : null);

/** The item an admin's CMS audit entry is about (the engine's `<model>.<op>` rows and the CMS services' `cms.<kind>.<op>`). */
function auditKey(action: string, d: Record<string, unknown> | null): string | null {
  const ref = (type: string, id: number | null) => (id === null ? null : `${type}:${id}`);
  if (action.startsWith('cms-post.')) return ref('post', auditId(d?.['recordId']));
  if (action.startsWith('cms.post.')) return ref('post', auditId(d?.['postId']));
  if (action.startsWith('cms-category.')) return ref('category', auditId(d?.['recordId']));
  if (action.startsWith('cms.category.')) return ref('category', auditId(d?.['categoryId']));
  if (action.startsWith('cms.page.')) return ref('page', auditId(d?.['pageId']));
  if (action.startsWith('cms.global.') && typeof d?.['key'] === 'string') return `global:${d['key']}`;
  // Phase 7: an admin's alt text / poster change, or a delete, of a library item
  if (action.startsWith('cms.media.') && action !== 'cms.media.youtube_poster') return ref('media', auditId(d?.['mediaId']));
  return null;
}

/** The library rows of `shas` (deleted ones too); `lock`: FOR UPDATE (--apply). */
async function loadMedia(conn: PlatformConn, shas: readonly string[], lock: boolean): Promise<Map<string, MediaRow>> {
  if (!shas.length) return new Map();
  const q = conn.select().from(cmsMedia).where(inArray(cmsMedia.sha256, [...shas])).orderBy(cmsMedia.id);
  const rows = await (lock ? q.for('update') : q);
  return new Map(rows.map((r) => [r.sha256, r]));
}

/** Everything the plan reads; `lock`: the CMS rows FOR UPDATE (--apply), in a fixed order. */
async function loadState(conn: PlatformConn, lock: boolean, mediaShas: readonly string[] = []): Promise<DbState> {
  // one after the other: inside a transaction they share one connection
  const media = await loadMedia(conn, mediaShas, lock);
  const seq = await conn.execute(sql`select coalesce((select coalesce(last_value + increment_by, start_value) from pg_sequences where schemaname = 'public' and sequencename = 'cms_media_id_seq'), 1)::int as next`);
  const nextMediaId = Number((seq.rows[0] as { next: number } | undefined)?.next ?? 1);
  const cq = conn.select().from(cmsCategories).orderBy(cmsCategories.id);
  const categories = await (lock ? cq.for('update') : cq);
  const pq = conn.select().from(cmsPages).orderBy(cmsPages.id);
  const pages = await (lock ? pq.for('update') : pq);
  const sq = conn.select().from(cmsPosts).orderBy(cmsPosts.id);
  const posts = await (lock ? sq.for('update') : sq);
  const gq = conn.select().from(cmsGlobals).orderBy(cmsGlobals.key);
  const globals = await (lock ? gq.for('update') : gq);

  const liveIds = pages.map((p) => p.publishedVersionId).filter((id): id is number => id !== null);
  const live = liveIds.length
    ? await conn.select({ pageId: cmsPageVersions.pageId, doc: cmsPageVersions.doc }).from(cmsPageVersions).where(inArray(cmsPageVersions.id, liveIds))
    : [];
  const userVersions = await conn.selectDistinctOn([cmsPageVersions.pageId], { pageId: cmsPageVersions.pageId, by: cmsPageVersions.publishedBy, at: cmsPageVersions.publishedAt })
    .from(cmsPageVersions).where(isNotNull(cmsPageVersions.publishedBy))
    .orderBy(cmsPageVersions.pageId, desc(cmsPageVersions.publishedAt), desc(cmsPageVersions.id));
  const audits = await conn.select({ by: platformAudit.adminId, at: platformAudit.at, action: platformAudit.action, details: platformAudit.details })
    .from(platformAudit).where(and(isNotNull(platformAudit.adminId), like(platformAudit.action, 'cms%'))).orderBy(platformAudit.at, platformAudit.id);
  const audited = new Map<string, Who>();
  for (const a of audits) {
    const k = auditKey(a.action, a.details ?? null);
    if (k) audited.set(k, { by: a.by, at: a.at, what: a.action });
  }
  const fps = await conn.select().from(cmsSyncState);
  const admins = await conn.select({ id: platformAdmins.id, name: platformAdmins.name }).from(platformAdmins);
  const redirects = await conn.select({ from: cmsRedirects.fromPath }).from(cmsRedirects);
  const [state] = await conn.select({ epoch: siteState.epoch }).from(siteState).where(eq(siteState.scopeKey, SITE_SCOPE_PLATFORM));
  return {
    pages, posts, categories, media, nextMediaId,
    live: new Map(live.map((v) => [v.pageId, v.doc])),
    userVersion: new Map(userVersions.map((v) => [v.pageId, { by: v.by, at: v.at, what: 'published a version' }])),
    globals: new Map(globals.map((g) => [g.key, g])),
    audited,
    fingerprints: new Map(fps.map((f) => [`${f.kind}:${f.key}`, { rowId: f.rowId, hash: f.hash }])),
    admins: new Map(admins.map((a) => [a.id, a.name])),
    redirects: new Set(redirects.map((r) => r.from)),
    epoch: Number(state?.epoch ?? 0),
  };
}

/* ------------------------------------------------------------------ untouched? */

/** The newest of several touches. */
function newest(...list: (Who | null | undefined)[]): Who | null {
  let out: Who | null = null;
  for (const w of list) if (w && (!out || (w.at?.getTime() ?? 0) > (out.at?.getTime() ?? 0))) out = w;
  return out;
}

const pageWho = (p: PageRow, s: DbState): Who | null => newest(
  p.draftUpdatedBy !== null ? { by: p.draftUpdatedBy, at: p.draftUpdatedAt, what: 'saved the draft' } : null,
  s.userVersion.get(p.id), s.audited.get(`page:${p.id}`),
);
const postWho = (p: PostRow, s: DbState): Who | null => newest(
  p.updatedBy !== null ? { by: p.updatedBy, at: p.updatedAt, what: 'saved it' } : null, s.audited.get(`post:${p.id}`),
);
const categoryWho = (c: CategoryRow, s: DbState): Who | null => s.audited.get(`category:${c.id}`) ?? null;
/** Phase 7: an admin uploaded the item (its alt text is theirs) or changed it since. */
const mediaWho = (m: MediaRow, s: DbState): Who | null => newest(
  m.createdBy !== null && m.source === 'upload' ? { by: m.createdBy, at: m.createdAt, what: 'uploaded it' } : null, s.audited.get(`media:${m.id}`),
);
const globalWho = (g: GlobalRow, s: DbState): Who | null => newest(
  g.draftUpdatedBy !== null ? { by: g.draftUpdatedBy, at: g.draftUpdatedAt, what: 'saved the draft' } : null,
  g.publishedBy !== null ? { by: g.publishedBy, at: g.publishedAt, what: 'published it' } : null, s.audited.get(`global:${g.key}`),
);

interface Verdict {
  untouched: boolean;
  /** its state still hashes to the recorded fingerprint */
  fingerprinted: boolean;
  who: Who | null;
}

function verdict(s: DbState, type: SyncItemType, key: string, rowId: number | null, raw: unknown, who: Who | null): Verdict {
  const fp = s.fingerprints.get(`${type}:${key}`);
  const fingerprinted = !!fp && fp.rowId === rowId && fp.hash === hashOf(raw);
  return { untouched: who === null || fingerprinted, fingerprinted, who };
}

const stamp = (d: Date): string => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

function whoText(w: Who, s: DbState): string {
  const name = w.by === null ? undefined : s.admins.get(w.by);
  const by = w.by === null ? 'an admin' : `${name ?? 'admin'} (#${w.by})`;
  return `${by} ${w.what}${w.at ? ` ${stamp(w.at)}` : ''}`;
}

/** create / update / unchanged / skipped of an item that exists, from what differs and who touched it. */
function decide(item: SyncItem, changes: string[], v: Verdict, scheduledAt: Date | null, s: DbState): void {
  if (!changes.length) {
    item.action = 'unchanged';
    item.baseline = v.untouched && !v.fingerprinted && !scheduledAt;
    return;
  }
  item.changes = changes;
  if (scheduledAt) {
    item.action = 'skipped';
    item.note = `scheduled to publish at ${stamp(scheduledAt)}${v.who ? ` (${whoText(v.who, s)})` : ''}: an admin's schedule is never undone`;
  } else if (!v.untouched) {
    item.action = 'skipped';
    item.note = `edited by an admin: ${whoText(v.who!, s)}`;
  } else {
    item.action = 'update';
  }
}

function skip(item: SyncItem, note: string): void {
  item.action = 'skipped';
  item.note = note;
}

/** An item that is no longer in the seed: kept, or archived when untouched (--archive-removed). */
function removed(item: SyncItem, v: Verdict, scheduledAt: Date | null, c: PlanCtx): void {
  item.action = 'removed-from-seed';
  if (!v.untouched) item.note = `kept: ${whoText(v.who!, c.state)}`;
  else if (scheduledAt) item.note = 'kept: scheduled by an admin';
  else if (!c.archiveRemoved) item.note = 'kept (--archive-removed archives it)';
  else item.archive = true;
}

/** The redirect source among both languages' paths of `path`, if any (an admin made it, or moved what lived there). */
const redirectedFrom = (s: DbState, path: string | null): string | null => (path ? bothLangPaths(path).find((p) => s.redirects.has(p)) ?? null : null);

/* ------------------------------------------------------------------ comparing */

const clip = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const quote = (s: string | undefined): string => `«${clip((s ?? '').replace(/\s+/g, ' ').trim(), EXCERPT_MAX)}»`;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isL = (v: unknown): v is L => isObj(v) && Object.keys(v).every((k) => k === 'ar' || k === 'en') && typeof v['ar'] === 'string';

/** The keys whose values differ. */
function keysChanged(a: unknown, b: unknown): string[] {
  const x = isObj(a) ? a : {};
  const y = isObj(b) ? b : {};
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => !same(x[k], y[k]));
}

/** Changed paths of a JSON value (3 levels; a text shows its Arabic excerpt; a list of another length its sizes). */
function diffPaths(have: unknown, want: unknown, prefix = '', depth = 0, out: string[] = []): string[] {
  if (same(have, want)) return out;
  const at = prefix || '(value)';
  if (isL(have) && isL(want)) out.push(`${at} ${quote(have.ar)} → ${quote(want.ar)}`);
  else if (depth < 3 && isObj(have) && isObj(want)) {
    for (const k of keysChanged(have, want)) diffPaths(have[k], want[k], prefix ? `${prefix}.${k}` : k, depth + 1, out);
  } else if (depth < 3 && Array.isArray(have) && Array.isArray(want) && have.length === want.length) {
    have.forEach((x, i) => diffPaths(x, want[i], prefix ? `${prefix}.${i}` : String(i), depth + 1, out));
  } else if (Array.isArray(have) && Array.isArray(want)) out.push(`${at} (${have.length} → ${want.length} items)`);
  else out.push(at);
  return out;
}

/** Sections by id: `+id` new, `-id` gone, `~id(fields)` changed, `order` moved. */
function sectionChanges(want: readonly SiteSection[], have: readonly SiteSection[]): string[] {
  const out: string[] = [];
  const byId = new Map(have.map((s) => [s.id, s]));
  const wantIds = new Set(want.map((s) => s.id));
  for (const s of want) {
    const h = byId.get(s.id);
    if (!h) out.push(`+${s.id}`);
    else if (!same(h, s)) {
      const fields = (['type', 'variant', 'anchor', 'hidden', 'design'] as const).filter((k) => !same(h[k], s[k]));
      fields.push(...(keysChanged(h.data, s.data) as never[]));
      out.push(`~${s.id}(${fields.join(',')})`);
    }
  }
  for (const h of have) if (!wantIds.has(h.id)) out.push(`-${h.id}`);
  const common = (list: readonly SiteSection[]) => list.map((s) => s.id).filter((id) => wantIds.has(id) && byId.has(id));
  if (!same(common(want), common(have))) out.push('order');
  return out;
}

/** A stored page document as the editor reads it (parsed: defaults of newer fields filled in), with its pending fields. */
function normDraft(raw: unknown): { doc: unknown; meta: unknown } {
  const { _meta, ...rest } = isObj(raw) ? raw : {};
  const r = parsePageDoc(rest);
  return { doc: r.success ? r.data : rest, meta: _meta ?? null };
}

function normLive(raw: unknown): { doc: unknown; title: unknown } {
  const { title, ...rest } = isObj(raw) ? raw : {};
  const r = parsePageDoc(rest);
  return { doc: r.success ? r.data : rest, title: title ?? null };
}

const pageWant = (kind: CmsPageKind, slug: string, d: SavePageDraftInput, doc: SitePageDoc) => ({
  kind, slug, title: d.title!, nav: d.nav!, langs: d.langs!, legalVersion: d.legalVersion ?? null, status: 'published',
  live: { doc, title: d.title! }, draft: { doc, meta: null },
});
type PageState = ReturnType<typeof pageWant>;

const pageHave = (p: PageRow, liveDoc: unknown) => ({
  kind: p.kind, slug: p.slug, title: p.title, nav: p.nav, langs: p.langs, legalVersion: p.legalVersion, status: p.status,
  live: liveDoc === undefined ? null : normLive(liveDoc), draft: normDraft(p.draft),
});

function pageChanges(want: PageState, have: ReturnType<typeof pageHave>): string[] {
  if (same(want, have)) return [];
  const out: string[] = [];
  if (have.status === 'archived') out.push('restored from the archive');
  else if (!have.live) out.push('not live yet');
  else if (have.status !== 'published') out.push(`status ${have.status}`);
  if (!same(want.slug, have.slug)) out.push(`slug ${have.slug} → ${want.slug}`);
  if (!same(want.title, have.title)) out.push(`title ${quote(have.title.ar)} → ${quote(want.title.ar)}`);
  for (const k of ['nav', 'langs', 'legalVersion'] as const) if (!same(want[k], have[k])) out.push(k);
  const live = have.live?.doc as Partial<SitePageDoc> | undefined;
  if (live && Array.isArray(live.sections)) {
    const sections = sectionChanges(want.live.doc.sections, live.sections);
    if (sections.length) out.push(`sections ${sections.join(' ')}`);
    const seo = keysChanged(live.seo, want.live.doc.seo);
    if (seo.length) out.push(`seo(${seo.join(',')})`);
    if (!same(have.live!.title, want.live.title) && same(want.title, have.title)) out.push('title of the live version');
  }
  if (!out.length) out.push(same(have.draft, want.draft) ? 'stored form' : 'unpublished draft');
  return out;
}

const normSeo = (raw: unknown): unknown => {
  const r = siteSeoSchema.safeParse(raw);
  return r.success ? r.data : raw;
};

const postWant = (p: { kind: CmsPostKind; slug: string; category: string }, i: SavePostDraftInput) => ({
  kind: p.kind, slug: p.slug, category: p.category, title: i.title!, excerpt: i.excerpt!, bodyMd: i.bodyMd!, bodyPublished: i.bodyMd!,
  authorName: i.authorName ?? null, tags: i.tags!, seo: i.seo!, langs: i.langs!, featured: i.featured!, status: 'published',
});

const postHave = (p: PostRow, category: string | null) => ({
  kind: p.kind, slug: p.slug, category, title: p.title, excerpt: p.excerpt, bodyMd: p.bodyMd, bodyPublished: p.bodyPublished,
  authorName: p.authorName, tags: p.tags, seo: normSeo(p.seo), langs: p.langs, featured: p.featured, status: p.status,
});

function postChanges(want: ReturnType<typeof postWant>, have: ReturnType<typeof postHave>): string[] {
  if (same(want, have)) return [];
  const out: string[] = [];
  if (have.status === 'archived') out.push('restored from the archive');
  else if (have.status !== 'published') out.push(have.status === 'scheduled' ? 'scheduled' : 'not live yet');
  if (!same(want.category, have.category)) out.push(`category ${have.category ?? '-'} → ${want.category}`);
  if (!same(want.title, have.title)) out.push(`title ${quote(have.title.ar)} → ${quote(want.title.ar)}`);
  for (const k of ['excerpt', 'authorName', 'tags', 'langs', 'featured'] as const) if (!same(want[k], have[k])) out.push(k);
  const body = (['ar', 'en'] as const).filter((l) => want.bodyMd[l] !== have.bodyMd?.[l] || want.bodyPublished[l] !== have.bodyPublished?.[l]);
  if (body.length) out.push(`body(${body.join(',')})`);
  const seo = keysChanged(have.seo, want.seo);
  if (seo.length) out.push(`seo(${seo.join(',')})`);
  if (!out.length) out.push('stored form');
  return out;
}

const CATEGORY_FIELDS = ['kind', 'slug', 'name', 'description', 'icon', 'sort', 'active'] as const;

function categoryChanges(want: Values, have: CategoryRow): string[] {
  const out: string[] = [];
  for (const k of CATEGORY_FIELDS) {
    if (same(want[k], have[k])) continue;
    if (k === 'active') out.push(have.active ? 'archived' : 'restored from the archive');
    else if (k === 'name') out.push(`name ${quote(have.name.ar)} → ${quote((want['name'] as L).ar)}`);
    else out.push(k);
  }
  return out;
}

function normGlobal(key: CmsGlobalKey, raw: unknown): unknown {
  if (raw === null || raw === undefined) return null;
  const r = CMS_GLOBAL_SCHEMAS[key].safeParse(raw);
  return r.success ? r.data : raw;
}

/** A schema's parse of a seed value, or an error naming the item. */
function parsed<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  throw new Error(`cms seed: ${what} is not valid: ${r.error.issues.slice(0, 5).map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
}

/** The code and details of a service's HttpException (cmsError, validationError), or null. */
function apiErrorOf(e: unknown): { code: string; details: Record<string, unknown> } | null {
  const r = (e as { getResponse?: () => unknown }).getResponse?.();
  if (!isObj(r) || typeof r['code'] !== 'string') return null;
  return { code: r['code'], details: isObj(r['details']) ? r['details'] : {} };
}

const issueText = (i: CmsPublishIssue): string => `${i.sectionId ? `${i.sectionId}.` : ''}${i.path}${i.lang ? ` [${i.lang}]` : ''}: ${i.code}`;

function errorText(e: unknown): string {
  const api = apiErrorOf(e);
  if (api) return `${api.code}${Object.keys(api.details).length ? ` ${clip(JSON.stringify(api.details), 300)}` : ''}`;
  return e instanceof Error ? e.message : String(e);
}

/* ------------------------------------------------------------------ planning */

interface PlanCtx {
  seed: CmsSyncSeed;
  state: DbState;
  conn: PlatformConn;
  only: ReadonlySet<SyncItemType>;
  archiveRemoved: boolean;
  /** Phase 7: the manifest's items checked from the media directory (only those not in the library), by key */
  files: ReadonlyMap<string, SeedMediaLoad>;
  /** Phase 7: the media directory */
  mediaDir: string;
  /** Phase 7: how the documents resolve the media (set once the media are planned / written) */
  media: SeedMediaContext;
  /** Phase 7: keys the documents name that the manifest does not have */
  unknown: Set<string>;
  /** R5: the gates this run opens (cms/seed/gates.ts); a closed gate's content is held */
  gates: SeedGates;
}

/* ------------------------------------------------------------------ Phase 7: the media step */

/** The manifest, images first (a video's poster is an image of the manifest), checked for mistakes. */
function manifestOf(seed: CmsSyncSeed): SeedMediaItem[] {
  const items = [...(seed.media ?? [])];
  const problems = seedManifestProblems(items);
  if (problems.length) throw new Error(`cms seed: the media manifest is not valid: ${problems.slice(0, 5).join('; ')}`);
  return items.sort((a, b) => Number(a.kind === 'video') - Number(b.kind === 'video'));
}

/**
 * Read and check the files of every manifest item that is not live in the library (outside any transaction: a dry run
 * reads them in its read-only transaction's place, --apply before its write transaction). `write`: store the checked
 * files (content-addressed) — only once EVERY item checked out (P7-Q), or with --allow-missing-media: a run that will be
 * refused for a missing item writes no file at all (an incomplete media-ship leaves no orphans behind).
 */
async function checkMediaFiles(items: readonly SeedMediaItem[], live: ReadonlySet<string>, dir: string, write: boolean, allowMissing = false): Promise<Map<string, SeedMediaLoad>> {
  const out = new Map<string, SeedMediaLoad>();
  for (const item of items) {
    if (live.has(item.sha256)) continue;
    out.set(item.key, await loadSeedMedia(item, dir));
  }
  const loads = [...out.values()];
  if (write && (allowMissing || loads.every((r) => r.ok))) {
    for (const r of loads) if (r.ok) await writeMediaFiles(r.prepared.files);
  }
  return out;
}

/** One item's files, checked and stored (inside --apply's transaction: the rare item that lost its row meanwhile). */
async function checkOne(m: SeedMediaItem, dir: string): Promise<SeedMediaLoad> {
  const r = await loadSeedMedia(m, dir);
  if (r.ok) await writeMediaFiles(r.prepared.files);
  return r;
}

/** The plan of the manifest's items; fills the key → library id map the documents resolve with (`ids`). */
function planMedia(c: PlanCtx, ids: Map<string, number>): SyncItem[] {
  const { state } = c;
  const items: SyncItem[] = [];
  let next = state.nextMediaId;
  for (const m of manifestOf(c.seed)) {
    const row = state.media.get(m.sha256);
    const item = newItem('media', m.key, row?.id ?? null, []);
    const want = { alt: { ar: m.alt.ar, en: m.alt.en }, posterMediaId: m.kind === 'video' && m.posterKey ? (ids.get(m.posterKey) ?? null) : null };
    item.media = { item: m, want, prepared: null, id: row?.id ?? null };
    items.push(item);
    if (!row || row.deletedAt) {
      const load = c.files.get(m.key);
      if (!load || !load.ok) {
        item.action = 'missing';
        item.note = load && !load.ok ? load.problem : 'its files were not read';
        continue;
      }
      item.media.prepared = load.prepared;
      item.action = row ? 'revive' : 'create';
      item.changes = [`${m.kind} ${m.width}×${m.height}${m.durationMs ? ` ${m.durationMs} ms` : ''}`];
      // a new row's id as the dry run predicts it (--apply records the real one)
      item.media.id = row?.id ?? next++;
      if (!row) item.note = `#${item.media.id} predicted`;
      ids.set(m.key, item.media.id);
      continue;
    }
    ids.set(m.key, row.id);
    if (row.kind !== m.kind) {
      skip(item, `the library item with this address is a ${row.kind}`);
      continue;
    }
    const changes = [!same(row.alt, want.alt) && `alt ${quote(row.alt.ar)} → ${quote(want.alt.ar)}`, m.kind === 'video' && (row.posterMediaId ?? null) !== want.posterMediaId && 'poster'].filter((x): x is string => !!x);
    decide(item, changes, verdict(state, 'media', m.key, row.id, mediaRaw(row), mediaWho(row, state)), null, state);
  }
  return items;
}

/**
 * The media step of a run: the manifest's plan (`ids` filled: key → library id, a create's predicted); without `media` in
 * --only nothing of it is written and the documents use the library as it is (live items only).
 */
function mediaStep(c: PlanCtx, ids: Map<string, number>): SyncItem[] {
  const plan = planMedia(c, ids);
  if (c.only.has('media')) return plan;
  for (const i of plan) if (i.action === 'create' || i.action === 'revive' || i.action === 'missing') ids.delete(i.key);
  return [];
}

/** The documents' media context of a plan: the ids, the manifest, which keys are available, the unknown keys heard. */
function mediaContextOf(c: Pick<PlanCtx, 'seed' | 'unknown'>, ids: ReadonlyMap<string, number>): SeedMediaContext {
  const manifest = manifestByKey(c.seed.media ?? []);
  const heard = (key: string) => { if (!manifest.has(key)) c.unknown.add(key); };
  return { media: seedMediaOf(ids, heard), items: manifest, available: (k) => ids.has(k), onDrop: heard };
}

async function planCategories(c: PlanCtx): Promise<SyncItem[]> {
  const { state } = c;
  const hooks = getHooks('cms-category');
  const items: SyncItem[] = [];
  const matched = new Set<number>();
  const seen = new Set<string>();
  for (const cat of c.seed.categories) {
    const key = `${cat.kind}/${cat.slug}`;
    if (seen.has(key)) throw new Error(`cms seed: duplicate category '${key}'`);
    seen.add(key);
    let values: Values = { kind: cat.kind, slug: cat.slug, name: cat.name, description: cat.description, icon: cat.icon, sort: cat.sort, active: true };
    try {
      // the engine's checks of a category write (hooks.ts categoryValues): bilingual texts trimmed, slug, icon
      values = await hooks.beforeCreate!({ ...values }, c.conn);
    } catch (e) {
      throw new Error(`cms seed: category '${key}' is not valid: ${errorText(e)}`);
    }
    const row = state.categories.find((r) => r.kind === cat.kind && r.slug === cat.slug);
    const path = cat.kind === 'help' ? helpCategoryPath(cat.slug) : null;
    const item = newItem('category', key, row?.id ?? null, path ? [path] : []);
    item.category = values;
    items.push(item);
    if (!row) {
      const taken = redirectedFrom(state, path);
      if (taken) skip(item, `its address ${taken} is redirected elsewhere (an admin's redirect)`);
      else {
        item.action = 'create';
        item.changes = [quote(cat.name.ar)];
      }
      continue;
    }
    matched.add(row.id);
    decide(item, categoryChanges(values, row), verdict(state, 'category', key, row.id, categoryRaw(row), categoryWho(row, state)), null, state);
    if (item.action === 'update' && !row.active && redirectedFrom(state, path)) skip(item, `its address ${redirectedFrom(state, path)} is redirected elsewhere`);
  }
  for (const row of state.categories) {
    if (matched.has(row.id) || !row.active) continue;
    const key = `${row.kind}/${row.slug}`;
    const item = newItem('category', key, row.id, row.kind === 'help' ? [helpCategoryPath(row.slug)] : []);
    removed(item, verdict(state, 'category', key, row.id, categoryRaw(row), categoryWho(row, state)), null, c);
    items.push(item);
  }
  return items;
}

/** The DB page a seed page is: same slug, or (home, 404, 500) the live one of its kind. */
function findPage(s: DbState, p: SeedPage): PageRow | undefined {
  const bySlug = s.pages.find((r) => r.slug === p.slug);
  if (bySlug) return bySlug;
  return SINGLETON_KINDS.includes(p.kind) ? s.pages.find((r) => r.kind === p.kind && r.status !== 'archived') : undefined;
}

function planPages(c: PlanCtx): SyncItem[] {
  const { state } = c;
  // R5: each page as the gates publish it (a closed gate's section left out)
  const seedPages = c.seed.pages.map((p) => pageFor(p, c.gates));
  const docs = new Map(checkedSeedPages(seedPages, c.media).map((p) => [p.slug, p.doc]));
  const items: SyncItem[] = [];
  const matched = new Set<number>();
  for (const p of seedPages) {
    const doc = docs.get(p.slug)!;
    const create = parsed(createPageSchema, { slug: p.slug, kind: p.kind, title: p.title }, `page '${p.slug}'`);
    const draft = parsed(savePageDraftSchema, { draft: doc, title: p.title, nav: p.nav, langs: p.langs, legalVersion: p.legalVersion }, `page '${p.slug}'`);
    const row = findPage(state, p);
    const path = cmsPagePath(p.kind, p.slug);
    const item = newItem('page', p.slug, row?.id ?? null, path ? [path] : []);
    // a singleton found under another slug takes the seed's (the home page's path is `/` whatever its slug)
    item.page = { create, draft: row && row.slug !== p.slug ? { ...draft, slug: p.slug } : draft, doc };
    items.push(item);
    if (row) matched.add(row.id);
    const taken = redirectedFrom(state, path);
    const pending = state.pages.find((r) => r.id !== row?.id && (r.draft as { _meta?: { slug?: unknown } })._meta?.slug === p.slug);
    if (!row) {
      if (taken) skip(item, `its address ${taken} is redirected elsewhere (an admin's redirect, or an admin moved what was there)`);
      else if (pending) skip(item, `the draft of page ${pending.slug} (#${pending.id}) takes this address`);
      else {
        item.action = 'create';
        item.changes = [quote(p.title.ar)];
      }
      continue;
    }
    if (row.kind !== p.kind) {
      skip(item, `the page at this address is a «${row.kind}» page; the seed's is «${p.kind}»`);
      continue;
    }
    const liveDoc = state.live.get(row.id);
    const want = pageWant(p.kind, p.slug, draft, doc);
    const v = verdict(state, 'page', p.slug, row.id, pageRaw(row, liveDoc), pageWho(row, state));
    decide(item, pageChanges(want, pageHave(row, liveDoc)), v, row.publishAt, state);
    if (item.action === 'update' && taken) skip(item, `its address ${taken} is redirected elsewhere (an admin's redirect)`);
  }
  // R5: a page synced without a gated part says so
  for (const item of items) {
    const p = item.action === 'skipped' || item.action === 'removed-from-seed' ? undefined : seedPages.find((x) => x.slug === item.key);
    const held = p ? heldPartOf(p, c.gates) : null;
    if (held) item.note = item.note ? `${item.note}; ${held}` : held;
  }
  for (const row of state.pages) {
    if (matched.has(row.id) || row.status === 'archived') continue;
    const path = cmsPagePath(row.kind, row.slug);
    const item = newItem('page', row.slug, row.id, path ? [path] : []);
    removed(item, verdict(state, 'page', row.slug, row.id, pageRaw(row, state.live.get(row.id)), pageWho(row, state)), row.publishAt, c);
    items.push(item);
  }
  return items;
}

function planPosts(c: PlanCtx, categoryPlan: readonly SyncItem[]): SyncItem[] {
  const { state } = c;
  const seedCategories = new Set(c.seed.categories.map((x) => `${x.kind}/${x.slug}`));
  const categoryOf = new Map(state.categories.map((x) => [x.id, x]));
  /** the category is in the CMS, or this run creates it */
  const known = (key: string) => state.categories.some((x) => `${x.kind}/${x.slug}` === key)
    || categoryPlan.some((i) => i.key === key && i.action === 'create');
  const items: SyncItem[] = [];
  const matched = new Set<number>();
  const seen = new Set<string>();
  for (const p of c.seed.posts) {
    const key = `${p.kind}/${p.slug}`;
    const category = `${p.kind}/${p.category}`;
    if (seen.has(key)) throw new Error(`cms seed: duplicate post '${key}'`);
    seen.add(key);
    if (!cmsSegmentSchema.safeParse(p.slug).success) throw new Error(`cms seed: bad post slug '${p.slug}'`);
    if (!seedCategories.has(category)) throw new Error(`cms seed: post '${key}' has no category '${p.category}'`);
    const body = { ar: seedMarkdown(p.body.ar, c.media), en: seedMarkdown(p.body.en, c.media) };
    const input = parsed(savePostDraftSchema, {
      title: p.title, excerpt: p.excerpt, bodyMd: body, authorName: p.author, tags: p.tags, seo: seedPostSeo(p, c.media.media), langs: ['ar', 'en'], featured: p.featured,
    }, `post '${key}'`);
    const row = state.posts.find((r) => r.kind === p.kind && r.slug === p.slug);
    const path = cmsPostPath(p.kind, p.slug, p.category)!;
    const item = newItem('post', key, row?.id ?? null, [path]);
    items.push(item);
    // R5: behind a closed gate — never created, updated or archived (one already in the CMS is left as it is)
    if (p.requires && !isOffered(p.requires, c.gates)) {
      item.action = 'held';
      item.note = `${GATE_HELD[p.requires]}${row ? ` — in the CMS already (#${row.id}${isPostLive(row) ? ', live' : ''}): left as it is` : ''}`;
      if (row) matched.add(row.id);
      continue;
    }
    item.post = { kind: p.kind, slug: p.slug, category: p.category, input };
    const taken = redirectedFrom(state, path);
    if (!row) {
      if (!known(category)) skip(item, `its category ${category} is not in the CMS yet (sync the categories too)`);
      else if (taken) skip(item, `its address ${taken} is redirected elsewhere (an admin's redirect, or an admin moved what was there)`);
      else {
        item.action = 'create';
        item.changes = [quote(p.title.ar)];
      }
      continue;
    }
    matched.add(row.id);
    const cat = row.categoryId === null ? undefined : categoryOf.get(row.categoryId);
    const want = postWant({ kind: p.kind, slug: p.slug, category: p.category }, input);
    const v = verdict(state, 'post', key, row.id, postRaw(row), postWho(row, state));
    decide(item, postChanges(want, postHave(row, cat?.slug ?? null)), v, row.publishAt, state);
    if (item.action === 'update' && !known(category)) skip(item, `its category ${category} is not in the CMS yet (sync the categories too)`);
    else if (item.action === 'update' && taken && !isPostLive(row)) skip(item, `its address ${taken} is redirected elsewhere (an admin's redirect)`);
  }
  for (const row of state.posts) {
    if (matched.has(row.id) || row.status === 'archived') continue;
    const cat = row.categoryId === null ? undefined : categoryOf.get(row.categoryId);
    const key = `${row.kind}/${row.slug}`;
    const path = cmsPostPath(row.kind, row.slug, cat?.slug ?? null);
    const item = newItem('post', key, row.id, path ? [path] : []);
    removed(item, verdict(state, 'post', key, row.id, postRaw(row), postWho(row, state)), row.publishAt, c);
    items.push(item);
  }
  return items;
}

/** The globals; `pageIds`: page slug → id as the links should carry them. */
function planGlobals(c: PlanCtx, pageIds: ReadonlyMap<string, number>): SyncItem[] {
  const { state } = c;
  const values = resolveSeedMarkdownIn(c.seed.globals(pageIds, c.media.media), c.media.items, c.media.available, c.media.onDrop);
  const items: SyncItem[] = [];
  for (const key of CMS_GLOBAL_KEYS) {
    const raw = values[key];
    if (raw === undefined) continue;
    let want: unknown;
    try {
      want = validateGlobal(key, raw);
    } catch (e) {
      throw new Error(`cms seed: global '${key}' is not valid: ${errorText(e)}`);
    }
    const row = state.globals.get(key);
    const item = newItem('global', key, null, []);
    item.global = want;
    items.push(item);
    if (!row) {
      item.action = 'create';
      continue;
    }
    const published = normGlobal(key, row.published);
    const changes = published === null ? ['not live yet']
      : !same(published, want) ? diffPaths(published, want)
        : !same(normGlobal(key, row.draft), want) ? ['unpublished draft'] : [];
    decide(item, changes, verdict(state, 'global', key, null, globalRaw(row), globalWho(row, state)), null, state);
  }
  return items;
}

/** Page slug → id of the pages a global's links may carry (archived pages are not linked). */
const pageIdsOf = (pages: readonly PageRow[]): Map<string, number> => new Map(pages.filter((p) => p.status !== 'archived').map((p) => [p.slug, p.id]));

/* ------------------------------------------------------------------ what stays linked, what the checks see */

/** Live content as it will be after the sync (written items: the seed's), for the archive's link scan. */
function liveContent(c: PlanCtx, items: readonly SyncItem[]): { label: string; json: string }[] {
  const { state } = c;
  const out: { label: string; json: string }[] = [];
  const byRow = (type: SyncItemType, id: number) => items.find((i) => i.type === type && i.rowId === id);
  for (const p of state.pages) {
    const item = byRow('page', p.id);
    if (item?.archive || (p.status === 'archived' && !(item && isWrite(item)))) continue;
    if (item && isWrite(item)) out.push({ label: `page ${p.slug}`, json: canon(item.page!.doc) });
    else if (state.live.has(p.id)) out.push({ label: `page ${p.slug}`, json: canon(state.live.get(p.id)) });
  }
  for (const i of items) if (i.type === 'page' && i.action === 'create') out.push({ label: `page ${i.key}`, json: canon(i.page!.doc) });
  for (const p of state.posts) {
    const item = byRow('post', p.id);
    if (item?.archive) continue;
    if (item && isWrite(item)) out.push({ label: `post ${item.key}`, json: canon({ e: item.post!.input.excerpt, b: item.post!.input.bodyMd, s: item.post!.input.seo }) });
    else if (isPostLive(p)) out.push({ label: `post ${p.kind}/${p.slug}`, json: canon({ e: p.excerpt, b: p.bodyPublished, s: p.seo }) });
  }
  for (const i of items) if (i.type === 'post' && i.action === 'create') out.push({ label: `post ${i.key}`, json: canon({ e: i.post!.input.excerpt, b: i.post!.input.bodyMd, s: i.post!.input.seo }) });
  for (const key of CMS_GLOBAL_KEYS) {
    const item = items.find((i) => i.type === 'global' && i.key === key);
    const value = item && isWrite(item) ? item.global : state.globals.get(key)?.published;
    if (value !== undefined && value !== null) out.push({ label: `global ${key}`, json: canon(value) });
  }
  return out;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * --archive-removed keeps what live content still links to (a page's or post's address in either language) and a help
 * category that still has live posts.
 */
function holdLinkedArchives(c: PlanCtx, items: SyncItem[]): void {
  // until nothing changes: an item kept live keeps what it links to (and a kept post its category)
  for (let changed = true; changed;) {
    changed = false;
    const content = liveContent(c, items);
    for (const i of items.filter((x) => x.archive)) {
      const held = holdReason(c, items, i, content);
      if (held) {
        i.archive = false;
        i.note = held;
        changed = true;
      }
    }
  }
}

/** Why an archive candidate must stay live, or null. */
function holdReason(c: PlanCtx, items: readonly SyncItem[], i: SyncItem, content: readonly { label: string; json: string }[]): string | null {
  if (i.type === 'category' && i.rowId !== null) {
    const stays = c.state.posts.some((p) => {
      if (p.categoryId !== i.rowId || !isPostLive(p)) return false;
      const it = items.find((x) => x.type === 'post' && x.rowId === p.id);
      if (it?.archive) return false;
      // a post the sync writes moves to the seed's category
      return !(it && isWrite(it) && `${it.post!.kind}/${it.post!.category}` !== i.key);
    });
    if (stays) return 'kept: live posts are still in it';
  }
  const res = i.paths.flatMap((p) => bothLangPaths(p)).map((p) => new RegExp(`${escapeRe(p)}(?=$|[\\s"'#?)\\]])`));
  const own = `${i.type} ${i.key}`;
  const from = content.filter((x) => x.label !== own && res.some((re) => re.test(x.json))).map((x) => x.label);
  return from.length ? `kept: still linked from ${from.slice(0, 3).join(', ')}${from.length > 3 ? ` and ${from.length - 3} more` : ''}` : null;
}

/** The publish checks of what the sync writes, against the state it leaves (dry run: predicted). */
async function predictIssues(c: PlanCtx, items: SyncItem[]): Promise<void> {
  const writes = items.filter(isWrite);
  const extra = writes.flatMap((i) => [...i.paths, ...(i.post?.kind === 'blog' ? (i.post.input.tags ?? []).flatMap(blogTagPaths) : [])]);
  const base = await loadLinkContext(c.conn, extra);
  const gone = new Set(items.filter((i) => i.archive).flatMap((i) => i.paths));
  // Phase 7: the media the sync creates, revives or changes, as they will be (their predicted ids)
  const media = new Map(base.media);
  for (const i of items) {
    const m = i.media;
    if (!m || m.id === null || !isWrite(i)) continue;
    const have = media.get(m.id);
    const p = m.prepared;
    media.set(m.id, mediaInfoOf({
      id: m.id, sha256: m.item.sha256, alt: m.want.alt, kind: m.item.kind, durationMs: p?.durationMs ?? have?.durationMs ?? null, posterMediaId: m.want.posterMediaId,
      variants: p?.variants ?? (have?.paths ?? []).map((path) => ({ w: 0, sha256: m.item.sha256, bytes: 0, path, ...(have?.audio ? { audio: true } : {}) })),
    }));
  }
  const ctx: LinkContext = { paths: new Set([...base.paths].filter((p) => !gone.has(p))), media };
  for (const i of writes) {
    let issues: CmsPublishIssue[] = [];
    if (i.page) issues = pageIssues(i.page.doc, { title: i.page.draft.title!, langs: i.page.draft.langs!, kind: i.page.create.kind }, ctx);
    else if (i.post) {
      const row = i.rowId === null ? undefined : c.state.posts.find((p) => p.id === i.rowId);
      const inp = i.post.input;
      issues = postIssues({ title: inp.title!, bodyMd: inp.bodyMd!, langs: inp.langs!, seo: inp.seo!, coverMediaId: row?.coverMediaId ?? null, hasPath: true }, ctx);
    } else if (i.type === 'global') issues = globalIssues(i.key as CmsGlobalKey, i.global, ctx);
    i.issues = issues.map(issueText);
  }
}

/** The plan of everything but the media (planned first: the documents resolve with their ids, c.media). */
async function planAll(c: PlanCtx, media: SyncItem[] = []): Promise<SyncItem[]> {
  const categories = c.only.has('category') ? await planCategories(c) : [];
  const pages = c.only.has('page') ? planPages(c) : [];
  const posts = c.only.has('post') ? planPosts(c, categories) : [];
  const globals = c.only.has('global') ? planGlobals(c, pageIdsOf(c.state.pages)) : [];
  const items = [...media, ...categories, ...pages, ...posts, ...globals];
  holdLinkedArchives(c, items);
  return items;
}

/* ------------------------------------------------------------------ applying (inside the one transaction) */

interface Services {
  pages: PagesService;
  posts: PostsService;
  globals: GlobalsService;
  media: MediaService;
}

/** One item's write failed: the transaction rolls back. */
class SyncItemError extends Error {
  constructor(readonly item: SyncItem, readonly reason: unknown) {
    super(`${item.type} ${item.key}: ${errorText(reason)}`);
  }
}

/** Publish checks failed (`issues` of the plan's items), or (Phase 7) the media plan is refused: the transaction rolls back. */
class SyncRefused extends Error {
  constructor(readonly items: SyncItem[], readonly why: string | null = null) {
    super(why ?? 'publish checks failed');
  }
}

async function guarded<T>(item: SyncItem, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof SyncItemError || e instanceof SyncRefused) throw e;
    throw new SyncItemError(item, e);
  }
}

/** A category update as the engine makes it (registry/write-ops.ts updateRecord): beforeUpdate, the changed columns, afterUpdate. */
async function updateCategory(tx: PlatformConn, old: CategoryRow, values: Values): Promise<void> {
  const hooks = getHooks('cms-category');
  const vals = hooks.beforeUpdate ? await hooks.beforeUpdate(old.id, { ...values }, tx) : values;
  const changed = Object.fromEntries(Object.entries(vals).filter(([k, v]) => !same((old as Record<string, unknown>)[k], v)));
  if (!Object.keys(changed).length) return;
  await tx.update(cmsCategories).set(changed).where(eq(cmsCategories.id, old.id));
  await hooks.afterUpdate?.({ ...old, ...changed, id: old.id }, changed, tx);
}

async function writeCategory(tx: PlatformConn, item: SyncItem, s: DbState): Promise<void> {
  if (item.action === 'update') return updateCategory(tx, s.categories.find((r) => r.id === item.rowId)!, item.category!);
  // a create as the engine makes it (insertRecord): beforeCreate, insert, afterCreate (the epoch, the audit after the commit)
  const hooks = getHooks('cms-category');
  const values = hooks.beforeCreate ? await hooks.beforeCreate({ ...item.category! }, tx) : { ...item.category! };
  const [row] = await tx.insert(cmsCategories).values(values as typeof cmsCategories.$inferInsert).returning({ id: cmsCategories.id });
  item.rowId = row!.id;
  await hooks.afterCreate?.({ ...values, id: row!.id }, tx);
}

/** As the editor: «صفحة جديدة» (insertPage), the draft (saveDraft: the editor's checks, `_meta` of a live page), «نشر». */
async function writePage(tx: PlatformConn, item: SyncItem, svc: Services): Promise<void> {
  const w = item.page!;
  const id = item.rowId ?? (await svc.pages.insertPage(tx, w.create));
  item.rowId = id;
  const [cur] = await tx.select({ draftRev: cmsPages.draftRev }).from(cmsPages).where(eq(cmsPages.id, id));
  await svc.pages.saveDraft(id, cur!.draftRev, w.draft); // joins this transaction (runInPlatformTx nests)
  const [page] = await tx.select().from(cmsPages).where(eq(cmsPages.id, id)).for('update');
  // published now; checkPublishable runs once every page and post is in place (they link to each other)
  await svc.pages.publishNow(tx, page!, storedPageDoc(page!.draft).doc, draftMeta(page!), null, CMS_SYNC_NOTE);
}

/** As the console: the `cms-post` row through its hooks (a new post), the editor's save (writeDraft), «نشر». */
async function writePost(tx: PlatformConn, item: SyncItem, svc: Services, categoryIds: ReadonlyMap<string, number>): Promise<void> {
  const w = item.post!;
  const categoryId = categoryIds.get(`${w.kind}/${w.category}`) ?? null;
  if (item.rowId === null) {
    const hooks = getHooks('cms-post');
    const values: Values = {
      kind: w.kind, slug: w.slug, title: w.input.title, categoryId, excerpt: w.input.excerpt, authorName: w.input.authorName ?? null,
      tags: w.input.tags, featured: w.input.featured,
    };
    const vals = hooks.beforeCreate ? await hooks.beforeCreate(values, tx) : values;
    const [row] = await tx.insert(cmsPosts).values(vals as typeof cmsPosts.$inferInsert).returning({ id: cmsPosts.id });
    item.rowId = row!.id;
    await hooks.afterCreate?.({ ...vals, id: row!.id }, tx);
  }
  const [post] = await tx.select().from(cmsPosts).where(eq(cmsPosts.id, item.rowId)).for('update');
  await svc.posts.writeDraft(tx, post!, { ...w.input, categoryId }, null);
  const [fresh] = await tx.select().from(cmsPosts).where(eq(cmsPosts.id, item.rowId));
  await svc.posts.publishNow(tx, fresh!);
}

/** As the editor: save the draft (GlobalsService.save, joining this transaction), then publish it (its own checks). */
async function writeGlobal(tx: PlatformConn, item: SyncItem, svc: Services): Promise<void> {
  const key = item.key as CmsGlobalKey;
  const [cur] = await tx.select({ draftRev: cmsGlobals.draftRev }).from(cmsGlobals).where(eq(cmsGlobals.key, key));
  const saved = await svc.globals.save(key, cur?.draftRev ?? 0, item.global);
  try {
    await svc.globals.publishInTx(tx, key, saved.draftRev, null);
  } catch (e) {
    const api = apiErrorOf(e);
    if (api?.code !== 'cms_publish_invalid') throw e;
    item.issues = ((api.details['issues'] ?? []) as CmsPublishIssue[]).map(issueText);
  }
}

/** Archive: a page or post leaves the site (no console path: the renderer skips `archived`); a category through its hooks. */
async function archiveItem(tx: PlatformConn, item: SyncItem, s: DbState): Promise<void> {
  const id = item.rowId!;
  if (item.type === 'category') return updateCategory(tx, s.categories.find((r) => r.id === id)!, { active: false });
  if (item.type === 'page') await tx.update(cmsPages).set({ status: 'archived', publishAt: null, updatedAt: sql`now()` }).where(eq(cmsPages.id, id));
  else await tx.update(cmsPosts).set({ status: 'archived', publishAt: null, updatedAt: sql`now()` }).where(eq(cmsPosts.id, id));
  await bumpSiteEpoch(tx);
}

/** The issues a service's publish check throws (422 cms_publish_invalid), or none. */
async function checkIssues(check: () => Promise<unknown>): Promise<string[]> {
  try {
    await check();
    return [];
  } catch (e) {
    const api = apiErrorOf(e);
    if (api?.code === 'cms_publish_invalid' || api?.code === 'cms_invalid_section') return ((api.details['issues'] ?? []) as CmsPublishIssue[]).map((i) => (i.code ? issueText(i) : JSON.stringify(i)));
    throw e;
  }
}

/** The item's stored state right now (its fingerprint). */
async function readRaw(tx: PlatformConn, item: SyncItem): Promise<unknown> {
  switch (item.type) {
    case 'page': {
      const [p] = await tx.select().from(cmsPages).where(eq(cmsPages.id, item.rowId!));
      const [v] = p!.publishedVersionId === null ? [] : await tx.select({ doc: cmsPageVersions.doc }).from(cmsPageVersions).where(eq(cmsPageVersions.id, p!.publishedVersionId));
      return pageRaw(p!, v?.doc);
    }
    case 'post': {
      const [p] = await tx.select().from(cmsPosts).where(eq(cmsPosts.id, item.rowId!));
      return postRaw(p!);
    }
    case 'category': {
      const [x] = await tx.select().from(cmsCategories).where(eq(cmsCategories.id, item.rowId!));
      return categoryRaw(x!);
    }
    case 'global': {
      const [g] = await tx.select().from(cmsGlobals).where(eq(cmsGlobals.key, item.key as CmsGlobalKey));
      return globalRaw(g!);
    }
    case 'media': {
      const [m] = await tx.select().from(cmsMedia).where(eq(cmsMedia.id, item.rowId!));
      return mediaRaw(m!);
    }
  }
}

/** Phase 7: one media item — a new or revived row (its files are stored already), or the alt text / poster changed. */
async function writeMedia(tx: PlatformConn, item: SyncItem, svc: Services): Promise<void> {
  const m = item.media!;
  if (item.action === 'update') {
    await tx.update(cmsMedia).set({ alt: m.want.alt, ...(m.item.kind === 'video' ? { posterMediaId: m.want.posterMediaId } : {}) }).where(eq(cmsMedia.id, item.rowId!));
    if (((await mediaUsage(tx, [item.rowId!])).get(item.rowId!) ?? 0) > 0) await bumpSiteEpoch(tx);
    return;
  }
  const r = await svc.media.importPrepared(m.prepared!, { alt: m.want.alt, posterMediaId: m.want.posterMediaId }, 'cms_sync', tx);
  item.rowId = r.row.id;
  m.id = r.row.id;
  if (r.action === 'revive' && ((await mediaUsage(tx, [r.row.id])).get(r.row.id) ?? 0) > 0) await bumpSiteEpoch(tx);
}

/** Why --apply refuses the media plan (a missing item, a key the manifest does not have), or null. */
function mediaRefusal(items: readonly SyncItem[], unknown: ReadonlySet<string>, allow: boolean): string | null {
  if (allow) return null;
  const missing = items.filter((i) => i.type === 'media' && i.action === 'missing').map((i) => i.key);
  const parts = [missing.length && `${missing.length} media item(s) missing (${missing.slice(0, 5).join(', ')})`, unknown.size && `the seed names media keys the manifest does not have (${[...unknown].slice(0, 5).join(', ')})`].filter(Boolean);
  return parts.length ? `${parts.join('; ')} — --allow-missing-media writes without them` : null;
}

interface ApplyResult {
  items: SyncItem[];
  epochBefore: number;
  wrote: boolean;
  /** content changed (the epoch moved, a purge follows) */
  published: boolean;
  fingerprints: number;
  /** Phase 7: keys the seed names that the manifest does not have (written without them under --allow-missing-media) */
  unknown: string[];
}

async function applyAll(tx: PlatformConn, base: Omit<PlanCtx, 'state' | 'conn' | 'media' | 'unknown'>, svc: Services, allowMissing: boolean): Promise<ApplyResult> {
  await tx.execute(sql`select pg_advisory_xact_lock(${CMS_WRITE_LOCK})`);
  const state = await loadState(tx, true, (base.seed.media ?? []).map((m) => m.sha256));
  // an item whose row went since its files were checked (a console delete in between): check and store them now
  const files = new Map(base.files);
  if (base.only.has('media')) {
    for (const m of manifestOf(base.seed)) {
      const r = state.media.get(m.sha256);
      if ((!r || r.deletedAt) && !files.has(m.key)) files.set(m.key, await checkOne(m, base.mediaDir));
    }
  }
  const c: PlanCtx = { ...base, files, state, conn: tx, media: NO_MEDIA_CONTEXT, unknown: new Set() };
  // the media first, so the documents are planned with the real ids
  const ids = new Map<string, number>();
  const mediaPlan = mediaStep(c, ids);
  for (const i of mediaPlan.filter(isWrite)) {
    await guarded(i, async () => {
      if (i.action !== 'update' && !i.media!.prepared) throw new Error('its files were not checked');
      await writeMedia(tx, i, svc);
    });
  }
  // the ids as written (a create's real id)
  for (const i of mediaPlan) if (i.media?.id) ids.set(i.key, i.media.id);
  c.media = mediaContextOf(c, ids);
  let items = await planAll(c, mediaPlan);
  const refusal = mediaRefusal(items, c.unknown, allowMissing);
  if (refusal) throw new SyncRefused(items, refusal);
  const writes = (type: SyncItemType) => items.filter((i) => i.type === type && isWrite(i));

  for (const i of writes('category')) await guarded(i, () => writeCategory(tx, i, state));
  for (const i of writes('page')) await guarded(i, () => writePage(tx, i, svc));
  const categoryIds = new Map((await tx.select({ id: cmsCategories.id, kind: cmsCategories.kind, slug: cmsCategories.slug }).from(cmsCategories))
    .map((x) => [`${x.kind}/${x.slug}`, x.id]));
  const posts = writes('post');
  // updates first, then the new posts in reverse seed order: the seed lists them newest first, and the site breaks a tie
  // of `published_at` (one transaction, one now()) by the higher id
  for (const i of posts.filter((x) => x.rowId !== null)) await guarded(i, () => writePost(tx, i, svc, categoryIds));
  for (const i of posts.filter((x) => x.rowId === null).reverse()) await guarded(i, () => writePost(tx, i, svc, categoryIds));

  if (c.only.has('global')) {
    // the links carry the ids of the pages created above
    const pages = await tx.select().from(cmsPages);
    const globals = planGlobals(c, pageIdsOf(pages));
    items = [...items.filter((i) => i.type !== 'global'), ...globals];
    for (const i of globals.filter(isWrite)) await guarded(i, () => writeGlobal(tx, i, svc));
  }
  for (const i of items.filter((x) => x.archive)) await guarded(i, () => archiveItem(tx, i, state));

  // the publish checks of every page and post written, on the state they all left (the globals checked themselves)
  for (const i of items.filter((x) => isWrite(x) && (x.type === 'page' || x.type === 'post'))) {
    await guarded(i, async () => {
      if (i.type === 'page') {
        const [row] = await tx.select().from(cmsPages).where(eq(cmsPages.id, i.rowId!));
        i.issues = await checkIssues(() => svc.pages.checkPublishable(tx, row!));
      } else {
        const [row] = await tx.select().from(cmsPosts).where(eq(cmsPosts.id, i.rowId!));
        i.issues = await checkIssues(() => svc.posts.checkPublishable(tx, row!));
      }
    });
  }
  if (items.some((i) => i.issues.length)) throw new SyncRefused(items);

  let fingerprints = 0;
  for (const i of items.filter((x) => isWrite(x) || x.archive || x.baseline)) {
    const raw = await readRaw(tx, i);
    const rowId = i.type === 'global' ? null : i.rowId;
    await tx.insert(cmsSyncState).values({ kind: i.type, key: i.key, rowId, hash: hashOf(raw) })
      .onConflictDoUpdate({ target: [cmsSyncState.kind, cmsSyncState.key], set: { rowId, hash: hashOf(raw), syncedAt: sql`now()` } });
    fingerprints++;
  }
  const published = items.some((i) => isWrite(i) || i.archive);
  return { items, epochBefore: state.epoch, wrote: fingerprints > 0, published, fingerprints, unknown: [...c.unknown] };
}

/* ------------------------------------------------------------------ the run */

export interface CmsSyncOptions {
  /** write (default: a dry run) */
  apply?: boolean;
  /** limit the run to these kinds of item (default: all) */
  only?: readonly SyncItemType[];
  archiveRemoved?: boolean;
  /** the seed to sync to (tests); default cms/seed/** */
  seed?: CmsSyncSeed;
  /** the platform database (tests); default the process's pool */
  db?: PlatformDb;
  out?: (line: string) => void;
  /** Phase 7: the media files' directory (default CMS_SEED_MEDIA_DIR, else /var/lib/ecms/seed-media) */
  mediaDir?: string;
  /** Phase 7: write even with missing media items or keys the manifest does not have (they resolve to nothing) */
  allowMissingMedia?: boolean;
  /** R5: publish the content of the app even while the platform setting `apps.mobile` lists no center */
  includeAppContent?: boolean;
  /** p9b-int: publish the protected video's article even while the platform setting `learning.video` offers it to no center */
  includeVideoContent?: boolean;
  /** R5: the gates to open, whatever the settings say (tests) */
  gates?: SeedGates;
}

export type PurgeReport = 'sent' | 'failed' | 'not configured' | 'none';

export interface CmsSyncOutcome {
  code: number;
  items: SyncItem[];
  applied: boolean;
  epoch: { before: number; after: number };
  purge: PurgeReport;
}

function lineOf(i: SyncItem): string {
  const changes = i.changes.join('; ');
  const detail = [(i.action === 'skipped' || i.action === 'missing') && changes ? `seed differs: ${changes}` : changes, i.note ?? ''].filter(Boolean).join(' — ');
  return clip(`  ${i.action.padEnd(17)} ${i.key}${detail ? `: ${detail}` : ''}`, LINE_MAX);
}

function report(items: readonly SyncItem[], out: (l: string) => void, applied: boolean): void {
  for (const type of ORDER) {
    const group = items.filter((i) => i.type === type);
    if (!group.length) continue;
    out(`${GROUP[type]} (${group.length})`);
    for (const i of group) {
      if (i.action === 'removed-from-seed' && i.archive) i.note = applied ? 'archived' : 'would be archived';
      out(lineOf(i));
      for (const issue of i.issues.slice(0, 8)) out(`      ! ${clip(issue, LINE_MAX - 8)}`);
      if (i.issues.length > 8) out(`      ! … and ${i.issues.length - 8} more`);
    }
  }
  const n = (a: SyncAction) => items.filter((i) => i.action === a).length;
  const archived = items.filter((i) => i.archive).length;
  const issues = items.reduce((s, i) => s + i.issues.length, 0);
  // the Phase 7 actions only when there are media items (the earlier report's line stays as it was)
  const actions = (items.some((i) => i.type === 'media') ? ACTIONS : ACTIONS.filter((a) => a !== 'revive' && a !== 'missing'))
    // R5: `held` only when a gate holds something back
    .filter((a) => a !== 'held' || n('held') > 0);
  out(`totals: ${actions.map((a) => `${n(a)} ${a}`).join(', ')}; ${archived} ${applied ? 'archived' : 'to archive'}${issues ? `; ${issues} publish issue(s)` : ''}`);
}

/** Phase 7: the keys the seed names that the manifest does not have. */
function reportUnknown(unknown: readonly string[], out: (l: string) => void, allow: boolean, applied: boolean): void {
  if (!unknown.length) return;
  out(`warning: the seed names ${unknown.length} media key(s) the manifest does not have: ${unknown.slice(0, 10).join(', ')}${unknown.length > 10 ? ' …' : ''}`
    + (allow ? ` — ${applied ? 'written' : 'they resolve'} without them (--allow-missing-media)` : ' — --apply refuses this unless --allow-missing-media'));
}

/** What the plan table says of the public plan's texts (never written: billing data). */
async function planNotice(conn: PlatformConn, seed: CmsSyncSeed): Promise<string | null> {
  if (!seed.plan) return null;
  const head = `plans: not synced — billing data, edited in /admin/plans («الباقات») with their prices;`;
  const [p] = await conn.select({ tagline: saasPlans.tagline, features: saasPlans.features }).from(saasPlans).where(eq(saasPlans.code, seed.plan.code));
  if (!p) return `${head} there is no '${seed.plan.code}' plan here`;
  const diff = [!same(p.tagline, seed.plan.tagline) && 'tagline', !same(p.features, seed.plan.features) && 'features'].filter(Boolean);
  return diff.length
    ? `${head} the '${seed.plan.code}' plan's ${diff.join(' and ')} ${diff.length > 1 ? 'differ' : 'differs'} from cms/seed/plans.ts (change them there if wanted)`
    : `${head} the '${seed.plan.code}' plan's tagline and features match cms/seed/plans.ts`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The outcome of the purge site-purge.ts sent after the commit (it never throws; we only wait for its answer). */
async function awaitPurge(before: SitePurgeStats): Promise<PurgeReport> {
  if (!purgeTarget()) return 'not configured';
  const until = Date.now() + PURGE_WAIT_MS;
  for (;;) {
    const now = sitePurgeStats();
    if (now.lastPurgeAt !== before.lastPurgeAt) {
      if (now.purgeFailuresToday <= before.purgeFailuresToday) return 'sent';
      await sleep(300); // its ops alert is being written
      return 'failed';
    }
    if (Date.now() > until) return 'failed';
    await sleep(20);
  }
}

async function readEpoch(db: PlatformDb): Promise<number> {
  const [s] = await db.select({ epoch: siteState.epoch }).from(siteState).where(eq(siteState.scopeKey, SITE_SCOPE_PLATFORM));
  return Number(s?.epoch ?? 0);
}

export async function runCmsSync(opts: CmsSyncOptions = {}): Promise<CmsSyncOutcome> {
  const out = opts.out ?? ((l: string) => console.log(l));
  const db = opts.db ?? platformDb();
  const seed = opts.seed ?? defaultSyncSeed();
  const only = new Set<SyncItemType>(opts.only?.length ? opts.only : ORDER);
  const allow = opts.allowMissingMedia === true;
  const mediaDir = opts.mediaDir ?? env().CMS_SEED_MEDIA_DIR ?? DEFAULT_SEED_MEDIA_DIR;
  registerCmsHooks();
  out(`cms-sync on the platform database ${env().PLATFORM_DB}: ${opts.apply ? 'APPLY' : 'dry run (nothing is written; --apply writes it)'}`
    + `; ${[...only].map((t) => GROUP[t]).join(', ')}${opts.archiveRemoved === true ? '; --archive-removed' : ''}${allow ? '; --allow-missing-media' : ''}`);
  const manifest = manifestOf(seed);
  out(`seed: ${manifest.length} media (${mediaDir}), ${seed.pages.length} pages, ${seed.categories.length} categories, ${seed.posts.length} posts, the globals`);
  // R5: the gates (cms/seed/gates.ts) — the app content is held unless the app is offered or the operator includes it
  const apps = await getSetting('apps', db as unknown as PlatformConn);
  const learning = await getSetting('learning', db as unknown as PlatformConn);
  // Phase 10 (B2): with `byPlan` on, «protected video offered to a center» is THE availability rule over the centers'
  // entitlements — one statement (learning-state.ts learningVideoOfferedAny); without that answer the gate stays closed
  const videoEntitledAny = learning.byPlan && !opts.gates ? await learningVideoOfferedAny(learning, db as unknown as PlatformConn) : undefined;
  const gates = opts.gates ?? seedGatesOf(apps, opts.includeAppContent === true, learning, opts.includeVideoContent === true, videoEntitledAny);
  const listed = apps.mobile.allCenters ? 'every center' : `${apps.mobile.tenantIds.length} center(s)`;
  out(gates.has('apps')
    ? `app content: published (${opts.gates ? 'opened by the caller' : opts.includeAppContent ? '--include-app-content' : `the platform setting apps.mobile lists ${listed}`})`
    : `app content: held — app not offered (${opts.gates ? 'held by the caller' : 'the platform setting apps.mobile lists no center'}; --include-app-content publishes it)`);
  // p9b-int: the protected video's article (gate `video`)
  const videoListed = learning.byPlan
    ? `${learning.video.allCenters ? 'every center whose plan includes it' : `${learning.video.tenantIds.length} center(s)`} (by plan)`
    : learning.video.allCenters ? 'every center' : `${learning.video.tenantIds.length} center(s)`;
  out(gates.has('video')
    ? `video content: published (${opts.gates ? 'opened by the caller' : opts.includeVideoContent ? '--include-video-content' : `the platform setting learning.video lists ${videoListed}`})`
    : `video content: held — video not offered (${opts.gates ? 'held by the caller' : 'the platform setting learning.video offers protected video to no center'}; --include-video-content publishes it)`);
  // Phase 7: the files of what is not in the library yet, checked (and, for --apply, written) outside any transaction
  const live = new Set([...(await loadMedia(db as unknown as PlatformConn, manifest.map((m) => m.sha256), false)).values()].filter((r) => !r.deletedAt).map((r) => r.sha256));
  const files = only.has('media') ? await checkMediaFiles(manifest, live, mediaDir, opts.apply === true, allow) : new Map<string, SeedMediaLoad>();
  const base = { seed, only, archiveRemoved: opts.archiveRemoved === true, files, mediaDir, gates };

  if (!opts.apply) {
    const r = await db.transaction(async (t) => {
      const conn = t as unknown as PlatformConn;
      const state = await loadState(conn, false, manifest.map((m) => m.sha256));
      const c: PlanCtx = { ...base, state, conn, media: NO_MEDIA_CONTEXT, unknown: new Set() };
      const ids = new Map<string, number>();
      const mediaPlan = mediaStep(c, ids);
      c.media = mediaContextOf(c, ids);
      const items = await planAll(c, mediaPlan);
      await predictIssues(c, items);
      return { items, epoch: state.epoch, notice: await planNotice(conn, seed), unknown: [...c.unknown] };
    }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
    report(r.items, out, false);
    reportUnknown(r.unknown, out, allow, false);
    if (r.notice) out(r.notice);
    const issues = r.items.some((i) => i.issues.length);
    if (issues) out('the publish checks found problems: --apply would refuse this plan (fix the seed)');
    const refusal = mediaRefusal(r.items, new Set(r.unknown), allow);
    if (refusal) out(`the media plan has problems: --apply would refuse it (${refusal})`);
    return { code: issues || refusal ? 1 : 0, items: r.items, applied: false, epoch: { before: r.epoch, after: r.epoch }, purge: 'none' };
  }

  const media = new MediaService();
  const svc: Services = { pages: new PagesService(media), posts: new PostsService(), globals: new GlobalsService(), media };
  const purgeBefore = sitePurgeStats();
  let result: ApplyResult;
  try {
    result = await runInPlatformTx((tx) => applyAll(tx, base, svc, allow), db);
  } catch (e) {
    if (e instanceof SyncRefused) {
      report(e.items, out, false);
      if (e.why) {
        out(`refused: ${e.why}; nothing was written`);
        const epoch = await readEpoch(db);
        return { code: 1, items: e.items, applied: false, epoch: { before: epoch, after: epoch }, purge: 'none' };
      }
      out('refused: the publish checks found problems; nothing was written');
      const epoch = await readEpoch(db);
      return { code: 1, items: e.items, applied: false, epoch: { before: epoch, after: epoch }, purge: 'none' };
    }
    if (e instanceof SyncItemError) {
      out(`failed at ${e.message}`);
      out('nothing was written (one transaction); fix the cause and run it again');
      const epoch = await readEpoch(db);
      return { code: 1, items: [], applied: false, epoch: { before: epoch, after: epoch }, purge: 'none' };
    }
    throw e;
  }
  const { items } = result;
  // Phase 7: a revived item's files again (a console delete committed in between may have removed them; content-addressed)
  for (const i of items) if (i.action === 'revive' && i.media?.prepared) await writeMediaFiles(i.media.prepared.files);
  report(items, out, true);
  reportUnknown(result.unknown, out, allow, true);
  const notice = await planNotice(db as unknown as PlatformConn, seed);
  if (notice) out(notice);
  const epochAfter = await readEpoch(db);
  if (!result.wrote) {
    out('nothing to apply: the CMS already matches the seed (nothing was written)');
    return { code: 0, items, applied: true, epoch: { before: result.epochBefore, after: epochAfter }, purge: 'none' };
  }
  const purge = result.published ? await awaitPurge(purgeBefore) : 'none';
  const keys = (pred: (i: SyncItem) => boolean) => items.filter(pred).map((i) => `${i.type}:${i.key}`);
  const created = keys((i) => i.action === 'create');
  const updated = keys((i) => i.action === 'update');
  const archived = keys((i) => i.archive);
  const revived = keys((i) => i.action === 'revive');
  out(`applied in one transaction: ${created.length} created, ${revived.length ? `${revived.length} revived, ` : ''}${updated.length} updated, ${archived.length} archived, ${result.fingerprints} fingerprint(s) recorded;`
    + ` site epoch ${result.epochBefore} → ${epochAfter}`);
  out(`site purge: ${purge === 'none' ? 'none (no content changed)'
    : purge === 'not configured' ? 'not configured in this environment (ecms-site picks the new epoch up within 15 s)'
      : purge === 'failed' ? 'failed (raised as the ops alert purge_failed; ecms-site picks the new epoch up within 15 s)' : 'sent'}`);
  const count = (a: SyncAction) => items.filter((i) => i.action === a).length;
  await platformAuditLog('cms.sync', null, {
    only: [...only], archiveRemoved: base.archiveRemoved,
    counts: {
      create: count('create'), revive: count('revive'), update: count('update'), unchanged: count('unchanged'), skipped: count('skipped'), missing: count('missing'),
      removed: count('removed-from-seed'), archived: archived.length, held: count('held'),
    },
    created, revived, updated, archived, skipped: keys((i) => i.action === 'skipped'), held: keys((i) => i.action === 'held'), fingerprints: result.fingerprints,
    epoch: { from: result.epochBefore, to: epochAfter }, purge,
  });
  out('audit: cms.sync');
  // SEO-A: the publishes queued their URLs for IndexNow (cms/indexnow.ts); a CLI waits for the pings (bounded) before
  // it exits — never failing the run. Nothing is printed while IndexNow is off (no INDEXNOW_KEY, or not production).
  if (indexNowConfig()) {
    const before = indexNow.stats.sent;
    const done = await indexNow.idle(INDEXNOW_CLI_WAIT_MS);
    const sent = indexNow.stats.sent - before;
    out(`indexnow: ${sent} URL(s) announced${done ? '' : ' (a ping still waits for a retry: it is dropped when this run exits; the sitemap covers it)'}`);
  }
  return { code: 0, items, applied: true, epoch: { before: result.epochBefore, after: epochAfter }, purge };
}

/** The CLI (see the file comment); resolves the exit code. Exported for its spec. */
export async function cmsSync(argv: string[], io: { out?: (line: string) => void } = {}): Promise<number> {
  const { values } = parseArgs({
    args: argv, strict: true,
    options: {
      'dry-run': { type: 'boolean' }, apply: { type: 'boolean' }, only: { type: 'string' }, 'archive-removed': { type: 'boolean' },
      'media-dir': { type: 'string' }, 'allow-missing-media': { type: 'boolean' }, 'include-app-content': { type: 'boolean' },
      'include-video-content': { type: 'boolean' },
    },
  });
  if (values['dry-run'] && values.apply) throw new UsageError('choose ONE of --dry-run, --apply');
  let only: SyncItemType[] | undefined;
  if (values.only !== undefined) {
    const names = values.only.split(',').map((s) => s.trim()).filter(Boolean);
    const bad = names.filter((n) => !ONLY_NAMES[n]);
    if (!names.length || bad.length) throw new UsageError(`--only takes media, pages, globals, posts, categories${bad.length ? ` (not: ${bad.join(', ')})` : ''}`);
    only = [...new Set(names.map((n) => ONLY_NAMES[n]!))];
  }
  const mediaDir = values['media-dir'];
  if (mediaDir !== undefined && !mediaDir.trim()) throw new UsageError('--media-dir needs a directory');
  const r = await runCmsSync({
    apply: values.apply === true, only, archiveRemoved: values['archive-removed'] === true, out: io.out, mediaDir, allowMissingMedia: values['allow-missing-media'] === true,
    includeAppContent: values['include-app-content'] === true, includeVideoContent: values['include-video-content'] === true,
  });
  return r.code;
}

// run as a script (node dist/cli/cms-sync.js), never when a spec imports it
if (process.argv[1] && /cms-sync\.[jt]s$/.test(process.argv[1])) runCli(USAGE, () => cmsSync(process.argv.slice(2)));
