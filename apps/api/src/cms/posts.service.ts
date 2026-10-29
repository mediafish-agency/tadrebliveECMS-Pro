/**
 * Blog and help posts (`cms_posts`): the engine model `cms-post` creates them and edits their metadata (hooks.ts); the
 * editor loads and saves them here with the page rules (`If-Match: "<draftRev>"`, 409 cms_stale_draft). Only the
 * Markdown body has a draft (`body_md`) and a live copy (`body_published`); the other fields are what the site shows,
 * so a change to a published post bumps the site epoch, and a new address of a published post (slug, or a help
 * article's category: `/help/<category>/<slug>`) adds the 301s (an editor should save the slug on confirm, not per
 * keystroke). Publish checks the post (publish-check.ts postIssues: titles and
 * bodies in each offered language, Markdown links and `/files/` images, cover alt text, SEO lengths), copies the body
 * live and keeps the first publish date; a future `publishAt` schedules it (publish.job.ts).
 */
import { Injectable } from '@nestjs/common';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import type { CmsPostDto, CmsPostKind, CmsPublishResponse, CmsSaveDraftResponse, Lang, SiteSeo } from '@ecms/shared';
import { emptySeo, siteSeoSchema } from '@ecms/shared';
import { maybeUser, pconn, runInPlatformTx } from '../core/tenancy/tenant-context.js';
import { cmsCategories, cmsMedia, cmsPosts } from '../db/platform.schema.js';
import type { PlatformConn } from '../db/types.js';
import { platformAuditLog } from '../platform/audit.js';
import { pgError } from '../registry/write/pg-errors.js';
import { issue, validationError } from '../registry/write/validator.js';
import { cmsError } from './errors.js';
import { freePaths, loadLinkContext, movePost, postPathOf } from './links.js';
import { bothLangPaths } from './paths.js';
import { postIssues } from './publish-check.js';
import type { PublishInput, SavePostDraftInput } from './schemas.js';
import { platformOrigin, postUrls, queueIndexNow } from './indexnow.js';
import { bumpSiteEpoch } from './site-purge.js';

export type PostRow = typeof cmsPosts.$inferSelect;

const SCHEDULE_MIN_AHEAD_MS = 5_000;

/** Deep equality of two JSON values whatever their keys' order (jsonb reorders keys). */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a instanceof Date || b instanceof Date) return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return (a ?? null) === (b ?? null);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => sameValue(x, (b as unknown[])[i]));
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const seoOf = (raw: unknown): SiteSeo => {
  const r = siteSeoSchema.safeParse(raw);
  return r.success ? r.data : emptySeo();
};

export function toPostDto(p: PostRow): CmsPostDto {
  return {
    id: p.id, kind: p.kind, slug: p.slug, categoryId: p.categoryId, title: p.title, excerpt: p.excerpt, bodyMd: p.bodyMd, bodyPublished: p.bodyPublished,
    coverMediaId: p.coverMediaId, authorName: p.authorName, tags: p.tags, seo: seoOf(p.seo), langs: p.langs as Lang[], status: p.status,
    draftRev: p.draftRev, publishAt: p.publishAt?.toISOString() ?? null, publishedAt: p.publishedAt?.toISOString() ?? null, featured: p.featured,
  };
}

/** A post is live once published (a scheduled re-publish keeps it live). */
export const isPostLive = (p: Pick<PostRow, 'status' | 'publishedAt'>): boolean => p.status === 'published' || (p.status === 'scheduled' && !!p.publishedAt);

/** The post's category must exist and belong to the same section (blog / help). */
export async function assertCategory(conn: PlatformConn, kind: CmsPostKind, categoryId: number | null | undefined): Promise<void> {
  if (categoryId === null || categoryId === undefined) return;
  const [c] = await conn.select({ kind: cmsCategories.kind }).from(cmsCategories).where(eq(cmsCategories.id, categoryId));
  if (!c || c.kind !== kind) throw validationError([issue('categoryId', 'invalid_reference')]);
}

@Injectable()
export class PostsService {
  /** GET API.platform.cms.postDraft */
  async get(id: number): Promise<CmsPostDto> {
    const [p] = await pconn().select().from(cmsPosts).where(eq(cmsPosts.id, id));
    if (!p) throw cmsError('cms_not_found');
    return toPostDto(p);
  }

  /** PUT API.platform.cms.postDraft */
  async saveDraft(id: number, ifMatch: number | null, input: SavePostDraftInput): Promise<CmsSaveDraftResponse> {
    if (ifMatch === null) throw cmsError('cms_if_match_required');
    const by = maybeUser()?.id ?? null;
    const out = await runInPlatformTx(async (tx) => {
      const [post] = await tx.select().from(cmsPosts).where(eq(cmsPosts.id, id)).for('update');
      if (!post) throw cmsError('cms_not_found');
      if (post.draftRev !== ifMatch) throw cmsError('cms_stale_draft', { draftRev: post.draftRev });
      return this.writeDraft(tx, post, input, by);
    });
    // a change the live site shows at once (no «نشر») is recorded like a publish
    if (out.liveFields.length) void platformAuditLog('cms.post.update_live', null, { postId: id, fields: out.liveFields });
    return { draftRev: out.draftRev, draftUpdatedAt: out.updatedAt.toISOString() };
  }

  /**
   * Save the editor's fields of a post (inside the caller's transaction, the row locked and its revision checked):
   * category, cover, slug checks, the 301s of a live post's new address, the epoch when the live post changed. Returns
   * the live fields written (the caller audits them). Also cli/cms-sync.ts's way to write a post.
   */
  async writeDraft(tx: PlatformConn, post: PostRow, input: SavePostDraftInput, by: number | null): Promise<{ draftRev: number; updatedAt: Date; liveFields: string[] }> {
    await assertCategory(tx, post.kind, input.categoryId);
    if (input.coverMediaId) {
      const [m] = await tx.select({ id: cmsMedia.id }).from(cmsMedia).where(and(eq(cmsMedia.id, input.coverMediaId), isNull(cmsMedia.deletedAt)));
      if (!m) throw validationError([issue('coverMediaId', 'invalid_reference')]);
    }
    if (input.slug !== undefined && input.slug !== post.slug) {
      const [clash] = await tx.select({ id: cmsPosts.id }).from(cmsPosts).where(and(eq(cmsPosts.kind, post.kind), eq(cmsPosts.slug, input.slug), ne(cmsPosts.id, post.id)));
      if (clash) throw cmsError('cms_slug_taken', { slug: input.slug });
    }
    if (isPostLive(post)) {
      await movePost(tx, post, { kind: post.kind, slug: input.slug ?? post.slug, categoryId: input.categoryId !== undefined ? input.categoryId : post.categoryId });
    }
    // SEO-A: `updated_at` is when the LIVE post last changed (its `dateModified`, the sitemap's `lastmod`): a save moves it
    // only when the post is live and a field the site shows changed — never a draft body, never a save that changed nothing
    const liveChanged = isPostLive(post) && Object.entries(input).some(([k, v]) => k !== 'bodyMd' && v !== undefined && !sameValue(v, (post as Record<string, unknown>)[k]));
    const [row] = await tx.update(cmsPosts)
      .set({ ...input, draftRev: sql`${cmsPosts.draftRev} + 1`, ...(liveChanged ? { updatedAt: sql`now()` } : {}), updatedBy: by })
      .where(eq(cmsPosts.id, post.id))
      .returning({ draftRev: cmsPosts.draftRev })
      .catch((e: unknown) => {
        if (pgError(e)?.code === '23505') throw cmsError('cms_slug_taken', { slug: input.slug });
        throw e;
      });
    // the live post shows every field but the Markdown draft
    const liveFields = isPostLive(post) ? Object.keys(input).filter((k) => k !== 'bodyMd') : [];
    if (liveFields.length) await bumpSiteEpoch(tx);
    // the draft's save time (the editor's «حُفظ»): now, whatever updated_at says
    return { ...row!, updatedAt: new Date(), liveFields };
  }

  /** POST API.platform.cms.postPublish */
  async publish(id: number, input: PublishInput): Promise<CmsPublishResponse> {
    const at = input.publishAt ? new Date(input.publishAt) : null;
    const scheduled = !!at && at.getTime() > Date.now() + SCHEDULE_MIN_AHEAD_MS;
    const out = await runInPlatformTx(async (tx) => {
      const [post] = await tx.select().from(cmsPosts).where(eq(cmsPosts.id, id)).for('update');
      if (!post || post.status === 'archived') throw cmsError('cms_not_found');
      if (post.draftRev !== input.draftRev) throw cmsError('cms_stale_draft', { draftRev: post.draftRev });
      await this.checkPublishable(tx, post);
      if (scheduled) {
        // scheduling changes nothing the site shows yet: updated_at stays (SEO-A)
        await tx.update(cmsPosts).set({ publishAt: at, status: isPostLive(post) ? 'published' : 'scheduled' }).where(eq(cmsPosts.id, id));
        return { versionId: null, versionNo: null, publishedAt: null, publishAt: at.toISOString(), epoch: null } satisfies CmsPublishResponse;
      }
      return this.publishNow(tx, post);
    });
    void platformAuditLog(scheduled ? 'cms.post.schedule' : 'cms.post.publish', null, { postId: id, publishAt: out.publishAt });
    return out;
  }

  /** 422 cms_publish_invalid with every issue of the post (a help article needs a category: its address). */
  async checkPublishable(tx: PlatformConn, post: PostRow): Promise<void> {
    const path = await postPathOf(tx, post);
    const issues = postIssues(
      { title: post.title, bodyMd: post.bodyMd, langs: post.langs as Lang[], seo: seoOf(post.seo), coverMediaId: post.coverMediaId, hasPath: path !== null },
      await loadLinkContext(tx, path ? [path] : []),
    );
    if (issues.length) throw cmsError('cms_publish_invalid', { issues });
  }

  /** Copy the body live (inside the caller's transaction, the row locked). */
  async publishNow(tx: PlatformConn, post: PostRow): Promise<CmsPublishResponse> {
    const [row] = await tx.update(cmsPosts).set({
      bodyPublished: post.bodyMd, status: 'published', publishedAt: sql`coalesce(${cmsPosts.publishedAt}, now())`, publishAt: null,
      // SEO-A: only a first publish or a new body moves the post's `dateModified` (a re-publish of the same text does not)
      updatedAt: sql`case when ${cmsPosts.publishedAt} is null or ${cmsPosts.bodyPublished} is distinct from ${cmsPosts.bodyMd} then now() else ${cmsPosts.updatedAt} end`,
    }).where(eq(cmsPosts.id, post.id)).returning({ publishedAt: cmsPosts.publishedAt });
    const path = await postPathOf(tx, post);
    if (path) await freePaths(tx, bothLangPaths(path));
    const epoch = await bumpSiteEpoch(tx);
    // SEO-A: IndexNow after the commit (a noindex post never)
    if (!seoOf(post.seo).noindex) queueIndexNow(postUrls(platformOrigin(), path, post.langs as Lang[]));
    return { versionId: null, versionNo: null, publishedAt: row!.publishedAt!.toISOString(), publishAt: null, epoch };
  }
}
