/**
 * The pages of a center's website and its publication (API.website.pages*, publish; docs/SAAS-DESIGN.md §1.4, §6), the
 * platform CMS's pages.service.ts mirrored on the tenant tables `site_pages` / `site_page_versions`:
 *  - fixed kinds (home, courses, teachers, schedule, about, contact, register, gallery, results, news: one live page
 *    each, slug '') and at most CENTER_SITE_LIMITS.maxCustomPages custom pages under /p/<slug> (409
 *    site_custom_pages_limit past it); a fixed page cannot be deleted, a custom one is archived;
 *  - drafts are saved with `If-Match: "<draftRev>"` (428 cms_if_match_required without it, 409 cms_stale_draft when
 *    stale), validated against the CENTER block catalog, the guardian consents STAMPED BY THE SERVER
 *    (stampGuardianConsents: a client never writes a stamp), a video section's poster fetched once from YouTube into the
 *    library; a live page's own fields (title, menu, languages, a custom slug) wait in the draft (`_meta`) until
 *    published, as in the CMS;
 *  - publishing a page (site:publish): the publish check (publish-check.ts: required fields, consent, links, media,
 *    SEO), an immutable `site_page_versions` row (the last CENTER_SITE_LIMITS.versionsKept kept), then the whole
 *    site's snapshot rebuilt and written (snapshot.ts: version + 1, epoch, purge after the commit) — all in one tenant
 *    transaction around one platform transaction, so a refused snapshot (too large) rolls the page back too;
 *  - «نشر الموقع» (publishSite): the settings / theme into a new snapshot; `published` (what makes `/` the website) is
 *    «تفعيل الموقع» AND a published home page; `{rollback: true}` republishes the previous snapshot.
 * Every change is audited (common.ts siteAudit; autosaves once per user and page every 10 minutes).
 */
import { ForbiddenException, Injectable } from '@nestjs/common';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import {
  CENTER_PAGE_KINDS, CENTER_PAGE_TITLES, CENTER_SITE_LIMITS, YOUTUBE_ID_RE, centerDetailPath, centerPagePath, emptyCenterPageDoc, isCenterSlug, stampGuardianConsents,
  type CenterLearnTrim, type CenterPageDoc, type CenterPageKind, type CenterPublishIssue, type CenterPublishResponse, type CenterSitePageDto, type CenterSitePageListItem,
  type CenterSitePayload, type CmsPageNav, type CmsPublishState, type CmsSaveDraftResponse, type CmsVersionDto, type L, type Lang,
} from '@ecms/shared';
import { currentTenant, currentUser, pconn, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { sitePageVersions, sitePages, users } from '../../db/tenant.schema.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { rows } from '../../modules/billing/sql.js';
import { pingCenterAfterCommit } from './indexnow.js';
import { dropRedirectFrom, recordSlugChange, withRedirects } from './redirects.js';
import { pgError } from '../../registry/write/pg-errors.js';
import { cmsError } from '../errors.js';
import { auditDraftSave, jsonChanges, nowIso, sameJson, siteAudit, uid } from './common.js';
import { siteError } from './errors.js';
import { CenterMediaService } from './media.service.js';
import { centerPageIssues, centerSettingsIssues, type CenterLinkContext } from './publish-check.js';
import { storedCenterDoc, validateCenterDoc, type CreatePageInput, type PublishPageInput, type SavePageDraftInput } from './schemas.js';
import { loadSettings, type SettingsRow } from './settings.service.js';
import { buildSitePayload, liveHeader, rebuildSnapshotData, rollbackSnapshot, withPortalOpen, writeSnapshot, type SnapshotWrite } from './snapshot.js';
import { liveCanonical, siteUrl } from './canonical.js';
import { learnTrimIssues } from './public-learn.js';

export type PageRow = typeof sitePages.$inferSelect;

/** A page's own fields, as they will be once published. */
export interface PageMeta {
  slug: string;
  title: L;
  nav: CmsPageNav;
  langs: Lang[];
}
const META_KEYS = ['slug', 'title', 'nav', 'langs'] as const;
type StoredDraft = CenterPageDoc & { _meta?: Partial<PageMeta> };

/** Archived custom pages kept (the oldest beyond it are deleted when a custom page is created). */
const ARCHIVED_KEPT = 50;
/** Video posters captured by one draft save (the rest on the next saves). */
const MAX_POSTERS_PER_SAVE = 2;

const same = sameJson;
const isLive = (p: Pick<PageRow, 'publishedVersionId'>): boolean => p.publishedVersionId !== null;
const columnsMeta = (p: PageRow): PageMeta => ({ slug: p.slug, title: p.title, nav: p.nav, langs: p.langs as Lang[] });

export function draftMeta(p: PageRow): PageMeta {
  const pending = (p.draft as StoredDraft)._meta ?? {};
  return { ...columnsMeta(p), ...pending };
}

const publishStateSql = sql<CmsPublishState>`case
  when ${sitePages.publishedVersionId} is null then 'draft'
  when not jsonb_exists(${sitePages.draft}, '_meta') and ${sitePages.draft} = (${sitePageVersions.doc} - 'title') then 'published'
  else 'changed' end`;

const KIND_ORDER = sql.raw(`array_position(array[${CENTER_PAGE_KINDS.map((k) => `'${k}'`).join(',')}]::text[], "site_pages"."kind")`);

function toListItem(p: PageRow, state: CmsPublishState, versionNo: number | null, publishedAt: Date | null): CenterSitePageListItem {
  const m = draftMeta(p);
  return {
    id: p.id, slug: m.slug, kind: p.kind, title: m.title, nav: m.nav, langs: m.langs, draftRev: p.draftRev, draftUpdatedAt: p.draftUpdatedAt.toISOString(),
    publishedVersionId: p.publishedVersionId, publishedVersionNo: versionNo, status: p.status, publishState: state, publishedAt: publishedAt?.toISOString() ?? null,
  };
}

function toDto(p: PageRow, state: CmsPublishState, versionNo: number | null): CenterSitePageDto {
  const m = draftMeta(p);
  return {
    id: p.id, slug: m.slug, kind: p.kind, title: m.title, nav: m.nav, langs: m.langs, draft: storedCenterDoc(p.draft).doc, draftRev: p.draftRev,
    draftUpdatedAt: p.draftUpdatedAt.toISOString(), draftUpdatedBy: p.draftUpdatedBy, publishedVersionId: p.publishedVersionId,
    publishedVersionNo: versionNo, status: p.status, publishState: state,
  };
}

function mapWriteError(e: unknown): never {
  const pg = pgError(e) as { code?: string; constraint?: string } | undefined;
  if (pg?.code === '23505' && (pg.constraint === 'site_pages_kind_uq' || pg.constraint === 'site_pages_custom_slug_uq')) throw cmsError('cms_slug_taken');
  if (pg?.code === '23514' && pg.constraint?.includes('size')) throw cmsError('cms_doc_too_large', { maxBytes: CENTER_SITE_LIMITS.maxDocBytes });
  throw e;
}

/** The public path (Arabic) of a page's draft fields. */
const pathOf = (kind: CenterPageKind, slug: string): string | null => centerPagePath({ kind, slug }, 'ar');

/** What links and images of a center page resolve against (pages not archived, the published catalog, live media). */
export async function loadLinkContext(conn: TenantConn, tenantId: number, catalog?: { courses: { slug: string }[]; teachers: { slug: string }[] }): Promise<CenterLinkContext> {
  const pages = await conn.select({ kind: sitePages.kind, slug: sitePages.slug, draft: sitePages.draft }).from(sitePages).where(ne(sitePages.status, 'archived'));
  const paths = new Set<string>();
  for (const p of pages) {
    for (const slug of new Set([p.slug, (p.draft as StoredDraft)._meta?.slug ?? p.slug])) {
      const path = pathOf(p.kind, slug);
      if (path) paths.add(path);
    }
  }
  for (const c of catalog?.courses ?? []) { const x = centerDetailPath('course', c.slug, 'ar'); if (x) paths.add(x); }
  for (const t of catalog?.teachers ?? []) { const x = centerDetailPath('teacher', t.slug, 'ar'); if (x) paths.add(x); }
  const media = await rows<{ id: number; sha256: string; alt: L }>(conn, sql`select id, sha256, alt from site_media where deleted_at is null`);
  return { tenantId, paths, media: new Map(media.map((m) => [Number(m.id), { id: Number(m.id), sha256: m.sha256, alt: m.alt }])) };
}

/** The catalog slugs (courses / teachers) a link may point to, without building the whole catalog. */
async function catalogSlugs(conn: TenantConn, s: Pick<SettingsRow, 'autoPublishGroups'>): Promise<{ courses: { slug: string }[]; teachers: { slug: string }[] }> {
  const courses = await rows<{ slug: string }>(conn, sql`
    select coalesce(gp.slug, 'group-' || g.id) as slug from groups g left join group_public gp on gp.group_id = g.id
    where g.active and g.state <> 'closed' and coalesce(gp.visible, ${s.autoPublishGroups}::boolean and g.state = 'active')`);
  const teachers = await rows<{ slug: string }>(conn, sql`select tp.slug from teacher_profiles tp join teachers t on t.id = tp.teacher_id where tp.visible and t.active`);
  return { courses, teachers };
}

@Injectable()
export class CenterPagesService {
  constructor(private readonly media: CenterMediaService) {}

  /** GET API.website.pages: fixed kinds in their order, then custom pages by slug (archived only with `archived`). */
  async list(archived = false): Promise<CenterSitePageListItem[]> {
    const list = await tdb()
      .select({ page: sitePages, state: publishStateSql, versionNo: sitePageVersions.versionNo, publishedAt: sitePageVersions.publishedAt })
      .from(sitePages).leftJoin(sitePageVersions, eq(sitePageVersions.id, sitePages.publishedVersionId))
      .where(archived ? undefined : ne(sitePages.status, 'archived'))
      .orderBy(KIND_ORDER, sitePages.slug, sitePages.id);
    return list.map((r) => toListItem(r.page, r.state, r.versionNo, r.publishedAt));
  }

  /** GET API.website.pageDraft */
  async get(id: number, conn: TenantConn = tdb()): Promise<CenterSitePageDto> {
    const [r] = await conn
      .select({ page: sitePages, state: publishStateSql, versionNo: sitePageVersions.versionNo })
      .from(sitePages).leftJoin(sitePageVersions, eq(sitePageVersions.id, sitePages.publishedVersionId))
      .where(eq(sitePages.id, id));
    if (!r) throw cmsError('cms_not_found');
    return toDto(r.page, r.state, r.versionNo);
  }

  /** POST API.website.pages: a page of a fixed kind that has none, or a custom page (≤ 20). */
  async create(input: CreatePageInput): Promise<CenterSitePageDto> {
    const id = await runInTx(async (tx) => createPage(tx, input));
    return this.get(id);
  }

  /** DELETE API.website.page(id): archive a custom page; a published one leaves the live site (needs site:publish). */
  async archive(id: number, canPublish: boolean): Promise<void> {
    const t = currentTenant();
    await runInTx(async (tx) => {
      const settings = await loadSettings(tx, true);
      const [page] = await tx.select().from(sitePages).where(eq(sitePages.id, id)).for('update');
      if (!page || page.status === 'archived') throw cmsError('cms_not_found');
      if (page.kind !== 'custom') throw siteError('site_page_fixed', { kind: page.kind });
      if (isLive(page) && !canPublish) throw new ForbiddenException({ code: 'forbidden', details: { permission: 'site:publish' } });
      await tx.update(sitePages).set({ status: 'archived', updatedAt: sql`now()` }).where(eq(sitePages.id, id));
      await siteAudit(tx, 'site-page', id, 'archive', { status: [page.status, 'archived'] });
      if (isLive(page)) await this.rebuild(tx, t, settings);
    });
  }

  /**
   * Fill the poster of each video section saved without one (fetched once, outside any transaction; at most
   * MAX_POSTERS_PER_SAVE per save).
   */
  private async fillVideoPosters(doc: CenterPageDoc): Promise<boolean> {
    let changed = false;
    let tries = 0;
    for (const s of doc.sections) {
      if (s.type !== 'video') continue;
      const data = s.data as { youtubeId: string | null; poster: { mediaId: number } | null };
      if (!data.youtubeId || data.poster || !YOUTUBE_ID_RE.test(data.youtubeId)) continue;
      if (++tries > MAX_POSTERS_PER_SAVE) break;
      const mediaId = await this.media.posterFor(data.youtubeId);
      if (mediaId) {
        data.poster = { mediaId };
        changed = true;
      }
    }
    return changed;
  }

  /** No other page has `slug` (a custom page's address, or a change waiting in its draft). */
  private async assertSlugFree(conn: TenantConn, slug: string, exceptId: number): Promise<void> {
    const [clash] = await conn.select({ id: sitePages.id }).from(sitePages).where(and(
      ne(sitePages.id, exceptId), eq(sitePages.kind, 'custom'), ne(sitePages.status, 'archived'),
      sql`(${sitePages.slug} = ${slug} or ${sitePages.draft} -> '_meta' ->> 'slug' = ${slug})`,
    )).limit(1);
    if (clash) throw cmsError('cms_slug_taken', { slug });
  }

  /** PUT API.website.pageDraft: the saved draft comes back with the server's consent stamps (and posters). */
  async saveDraft(id: number, ifMatch: number | null, input: SavePageDraftInput): Promise<CmsSaveDraftResponse & { draft: CenterPageDoc }> {
    if (ifMatch === null) throw cmsError('cms_if_match_required');
    const doc = validateCenterDoc(input.draft);
    await this.fillVideoPosters(doc);
    return runInTx(async (tx) => {
      const [page] = await tx.select().from(sitePages).where(eq(sitePages.id, id)).for('update');
      if (!page || page.status === 'archived') throw cmsError('cms_not_found');
      if (page.draftRev !== ifMatch) throw cmsError('cms_stale_draft', { draftRev: page.draftRev });
      const by = currentUser().id;
      // the server's stamps: who confirmed each guardian consent and when (a client never writes one)
      const stamped = stampGuardianConsents(doc, storedCenterDoc(page.draft).doc, by, nowIso());
      const before = draftMeta(page);
      const next: PageMeta = { ...before };
      for (const k of META_KEYS) if (input[k] !== undefined) (next as unknown as Record<string, unknown>)[k] = input[k];
      if (page.kind !== 'custom') next.slug = '';
      if (next.slug !== before.slug) {
        if (!isCenterSlug(next.slug)) throw cmsError('cms_slug_invalid', { slug: next.slug });
        await this.assertSlugFree(tx, next.slug, page.id);
      }
      const stored: StoredDraft = { ...stamped };
      let columns: Partial<PageMeta> = {};
      if (isLive(page)) {
        const cols = columnsMeta(page);
        const pending: Partial<PageMeta> = {};
        for (const k of META_KEYS) if (!same(next[k], cols[k])) (pending as Record<string, unknown>)[k] = next[k];
        if (Object.keys(pending).length) stored._meta = pending;
      } else {
        columns = next;
      }
      const [row] = await tx.update(sitePages).set({
        ...columns, draft: stored, draftRev: sql`${sitePages.draftRev} + 1`, draftUpdatedAt: sql`now()`, draftUpdatedBy: by, updatedAt: sql`now()`,
      }).where(eq(sitePages.id, id)).returning({ draftRev: sitePages.draftRev, draftUpdatedAt: sitePages.draftUpdatedAt }).catch(mapWriteError);
      await auditDraftSave(tx, id, { draftRev: [page.draftRev, row!.draftRev], ...jsonChanges(before as unknown as Record<string, unknown>, next as unknown as Record<string, unknown>) });
      return { draftRev: row!.draftRev, draftUpdatedAt: row!.draftUpdatedAt.toISOString(), draft: stamped };
    });
  }

  /** GET API.website.pageVersions: newest first. */
  async versions(id: number): Promise<CmsVersionDto[]> {
    const conn = tdb();
    const [page] = await conn.select({ id: sitePages.id }).from(sitePages).where(eq(sitePages.id, id));
    if (!page) throw cmsError('cms_not_found');
    const list = await conn
      .select({ id: sitePageVersions.id, versionNo: sitePageVersions.versionNo, publishedAt: sitePageVersions.publishedAt, publishedBy: sitePageVersions.publishedBy, name: users.name, note: sitePageVersions.note })
      .from(sitePageVersions).leftJoin(users, eq(users.id, sitePageVersions.publishedBy))
      .where(eq(sitePageVersions.pageId, id)).orderBy(desc(sitePageVersions.versionNo));
    return list.map((r) => ({ id: r.id, versionNo: r.versionNo, publishedAt: r.publishedAt.toISOString(), publishedBy: r.publishedBy, publishedByName: r.name, note: r.note }));
  }

  /** POST API.website.pageRestore: the version's sections, SEO and title become the draft (published only by «نشر»). */
  async restore(id: number, versionNo: number, ifMatch: number | null): Promise<CenterSitePageDto> {
    await runInTx(async (tx) => {
      const [page] = await tx.select().from(sitePages).where(eq(sitePages.id, id)).for('update');
      if (!page || page.status === 'archived') throw cmsError('cms_not_found');
      if (ifMatch !== null && page.draftRev !== ifMatch) throw cmsError('cms_stale_draft', { draftRev: page.draftRev });
      const [version] = await tx.select().from(sitePageVersions).where(and(eq(sitePageVersions.pageId, id), eq(sitePageVersions.versionNo, versionNo)));
      if (!version) throw cmsError('cms_not_found', { versionNo });
      const { title } = version.doc;
      const doc = storedCenterDoc(version.doc).doc;
      const pending = { ...((page.draft as StoredDraft)._meta ?? {}) };
      if (title && !same(title, page.title)) pending.title = title;
      else delete pending.title;
      const stored: StoredDraft = isLive(page) && Object.keys(pending).length ? { ...doc, _meta: pending } : doc;
      await tx.update(sitePages).set({
        draft: stored, ...(isLive(page) || !title ? {} : { title }), draftRev: sql`${sitePages.draftRev} + 1`, draftUpdatedAt: sql`now()`,
        draftUpdatedBy: uid(), updatedAt: sql`now()`,
      }).where(eq(sitePages.id, id));
      await siteAudit(tx, 'site-page', id, 'update', { restoredVersion: [null, versionNo] });
    });
    return this.get(id);
  }

  /** POST API.website.pagePublish: the draft becomes the page's live version and the site's snapshot is rebuilt. */
  async publishPage(id: number, input: PublishPageInput): Promise<CenterPublishResponse> {
    const t = currentTenant();
    return runInTx(async (tx) => {
      const settings = await loadSettings(tx, true); // one publish of this center at a time
      const [page] = await tx.select().from(sitePages).where(eq(sitePages.id, id)).for('update');
      if (!page || page.status === 'archived') throw cmsError('cms_not_found');
      if (page.draftRev !== input.draftRev) throw cmsError('cms_stale_draft', { draftRev: page.draftRev });
      const meta = draftMeta(page);
      const { doc, valid } = storedCenterDoc(page.draft);
      if (!valid) throw cmsError('cms_invalid_section', { issues: [{ path: 'draft', code: 'invalid' }] });
      const langs = meta.langs.filter((l) => (settings.langs as Lang[]).includes(l));
      const ctx = await loadLinkContext(tx, t.id, await catalogSlugs(tx, settings));
      const issues: CenterPublishIssue[] = centerPageIssues(doc, { title: meta.title, langs }, ctx);
      if (issues.length) {
        throw siteError(issues.some((i) => i.code === 'consent_missing') && issues.every((i) => i.code === 'consent_missing') ? 'site_consent_missing' : 'site_publish_invalid', { issues });
      }

      const [{ next }] = (await tx.execute(sql`select coalesce(max(version_no), 0) + 1 as next from site_page_versions where page_id = ${page.id}`)).rows as [{ next: number }];
      const [version] = await tx.insert(sitePageVersions)
        .values({ pageId: page.id, versionNo: Number(next), doc: { ...doc, title: meta.title }, publishedBy: uid(), note: input.note ?? null })
        .returning({ id: sitePageVersions.id, versionNo: sitePageVersions.versionNo, publishedAt: sitePageVersions.publishedAt });
      await tx.update(sitePages).set({
        slug: meta.slug, title: meta.title, nav: meta.nav, langs: meta.langs, draft: doc, publishedVersionId: version!.id, status: 'published', updatedAt: sql`now()`,
      }).where(eq(sitePages.id, page.id)).catch(mapWriteError);
      // SEO-B: a live custom page published under a new slug keeps its old address alive (`/p/<old>` → `/p/<new>`)
      if (page.kind === 'custom') {
        if (page.publishedVersionId && page.slug !== meta.slug) await recordSlugChange(tx, 'p', page.slug, meta.slug, uid());
        else await dropRedirectFrom(tx, 'p', meta.slug);
      }
      await tx.execute(sql`
        delete from site_page_versions where page_id = ${page.id} and id not in (
          select id from site_page_versions where page_id = ${page.id} order by version_no desc limit ${CENTER_SITE_LIMITS.versionsKept})`);
      await siteAudit(tx, 'site-page', page.id, 'update', { publishedVersionNo: [page.publishedVersionId ? Number(next) - 1 : null, version!.versionNo] });
      const site = await this.rebuild(tx, t, settings); // last: the platform write commits before this transaction
      // SEO-B: the search engines that take IndexNow hear of the page at once (after the commit; indexnow.ts)
      if (site.published && !doc.seo.noindex) {
        const paths = langs.map((l) => centerPagePath({ kind: page.kind, slug: meta.slug }, l)).filter((x): x is string => !!x);
        pingCenterAfterCommit(t.id, siteUrl(t, await liveCanonical(pconn(), t.id, settings.canonicalDomain)), paths);
      }
      return {
        versionNo: version!.versionNo, publishedAt: version!.publishedAt.toISOString(), siteVersion: site.version, payloadBytes: site.payloadBytes,
        ...(site.warnings.length ? { warnings: site.warnings } : {}),
      };
    });
  }

  /**
   * POST API.website.publish: the site's settings and theme (and the pages as published) into a new snapshot; `/` is
   * the website while «تفعيل الموقع» is on and a home page is published. `rollback` = the previous snapshot again.
   */
  async publishSite(rollback = false): Promise<CenterPublishResponse> {
    const t = currentTenant();
    if (rollback) {
      const out = await runInTx(async (tx) => {
        const settings = await loadSettings(tx, true);
        const archived = new Set((await tx.select({ id: sitePages.id }).from(sitePages).where(eq(sitePages.status, 'archived'))).map((r) => r.id));
        await siteAudit(tx, 'site-publication', null, 'update', { rollback: [null, true] });
        // the older pages and layout; today's data, domain and archive (never a hidden group or a withdrawn consent back)
        return rollbackSnapshot(t.id, async (prev) => {
          const pages = prev.pages.filter((p) => !archived.has(p.id));
          // the pages follow the snapshot put back, or the builder would show the wrong version as live and the next
          // publish (any page, the settings) would rebuild the snapshot from it and put it back on the site
          await this.followSnapshot(tx, pages);
          const base: CenterSitePayload = { ...prev, pages, settings: { ...prev.settings, header: liveHeader(prev.settings.header, pages) } };
          const data = await rebuildSnapshotData(tx, base, settings, pconn());
          return withRedirects(withPortalOpen({
            ...base, catalog: data.catalog, media: data.media, settings: { ...base.settings, showFees: data.showFees, showSeats: data.showSeats },
            canonicalDomain: await liveCanonical(pconn(), t.id, prev.canonicalDomain), dataRefreshedAt: new Date().toISOString(),
          }, data.portalOpen), data.redirects); // Phase 4: today's portal state (the header link), never the older snapshot's; SEO-B: today's redirects
        });
      });
      if (out.published) await this.pingHome(t, await loadSettings(tdb()));
      return { versionNo: out.version, publishedAt: out.publishedAt, siteVersion: out.version, payloadBytes: out.payloadBytes };
    }
    return runInTx(async (tx) => {
      const settings = await loadSettings(tx, true);
      const ctx = await loadLinkContext(tx, t.id, await catalogSlugs(tx, settings));
      const issues = centerSettingsIssues(settings, ctx);
      if (settings.enabled) {
        const [home] = await tx.select({ id: sitePages.id }).from(sitePages)
          .where(and(eq(sitePages.kind, 'home'), ne(sitePages.status, 'archived'), sql`${sitePages.publishedVersionId} is not null`)).limit(1);
        if (!home) issues.push({ sectionId: null, path: 'pages.home', lang: null, code: 'required' });
      }
      if (issues.length) throw siteError('site_publish_invalid', { issues });
      await siteAudit(tx, 'site-publication', null, 'update', { published: [null, settings.enabled] });
      const w = await this.rebuild(tx, t, settings); // last: the platform write commits before this transaction
      if (w.published) await this.pingHome(t, settings);
      // item 20: what the publish went ahead with (the learn catalog's trims) — the key only when there is one
      return { versionNo: w.version, publishedAt: w.publishedAt, siteVersion: w.version, payloadBytes: w.payloadBytes, ...(w.warnings.length ? { warnings: w.warnings } : {}) };
    });
  }

  /** SEO-B: «نشر الموقع» / a rollback changed every page: the home page(s) go to IndexNow (the rest follow the sitemap). */
  private async pingHome(t: TenantRecord, settings: SettingsRow): Promise<void> {
    const origin = siteUrl(t, await liveCanonical(pconn(), t.id, settings.canonicalDomain));
    pingCenterAfterCommit(t.id, origin, (settings.langs as Lang[]).includes('en') ? ['/', '/en'] : ['/']);
  }

  /**
   * A rollback's pages, on the tenant side: each page of the snapshot put back points at the version it shows (matched
   * by its publish time; its title too), a page published since — absent from it — is a draft again. Drafts are kept
   * as they are: what a re-pointed page's draft said about its own fields stays pending in `_meta`.
   */
  private async followSnapshot(tx: TenantConn, live: readonly CenterSitePayload['pages'][number][]): Promise<void> {
    const wanted = new Map(live.map((p) => [p.id, p]));
    const list = await tx.select().from(sitePages).where(ne(sitePages.status, 'archived')).for('update');
    for (const page of list) {
      const want = wanted.get(page.id);
      if (!want) {
        if (!isLive(page)) continue;
        // published after the snapshot put back: not live any more (its draft, and its own fields, stay)
        const meta = draftMeta(page);
        const { _meta: _pending, ...draft } = page.draft as StoredDraft;
        await tx.update(sitePages).set({ ...meta, draft, publishedVersionId: null, status: 'draft', updatedAt: sql`now()` }).where(eq(sitePages.id, page.id));
        await siteAudit(tx, 'site-page', page.id, 'update', { publishedVersionId: [page.publishedVersionId, null] });
        continue;
      }
      const [v] = await rows<{ id: number; title: L | null }>(tx, sql`
        select id, doc -> 'title' as title from site_page_versions
        where page_id = ${page.id} and abs(extract(epoch from published_at) - extract(epoch from ${want.publishedAt}::timestamptz)) < 0.001
        order by id desc limit 1`);
      if (!v || Number(v.id) === page.publishedVersionId) continue;
      const meta = draftMeta(page);
      const title = v.title && typeof v.title === 'object' ? v.title : page.title;
      const cols = { ...columnsMeta(page), title };
      const pending: Partial<PageMeta> = {};
      for (const k of META_KEYS) if (!same(meta[k], cols[k])) (pending as Record<string, unknown>)[k] = meta[k];
      const { _meta: _old, ...draft } = page.draft as StoredDraft;
      const nextDraft: StoredDraft = Object.keys(pending).length ? { ...draft, _meta: pending } : draft;
      await tx.update(sitePages).set({ title, draft: nextDraft, publishedVersionId: Number(v.id), status: 'published', updatedAt: sql`now()` })
        .where(eq(sitePages.id, page.id));
      await siteAudit(tx, 'site-page', page.id, 'update', { publishedVersionId: [page.publishedVersionId, Number(v.id)] });
    }
  }

  /**
   * Rebuild and write the snapshot inside the caller's tenant transaction (the platform write commits first; a failure
   * there rolls the tenant changes back). `published` = «تفعيل الموقع» and a published home page. `warnings` (item 20):
   * the learn catalog's trims as `learn_trimmed` issues — [] while «التعلّم» is closed or nothing was left out.
   */
  async rebuild(tx: TenantConn, t: TenantRecord, settings: SettingsRow): Promise<SnapshotWrite & { warnings: CenterPublishIssue[] }> {
    const trims: CenterLearnTrim[] = [];
    const payload = await buildSitePayload(tx, pconn(), t, settings, new Date(), trims);
    const published = settings.enabled && payload.pages.some((p) => p.kind === 'home');
    const w = await writeSnapshot(t.id, payload, published);
    await tx.execute(sql`update site_settings set published_at = now() where id = 1`);
    return { ...w, warnings: learnTrimIssues(trims) };
  }
}

/** Create a page in `tx` (the API's create and the starter site): its id. */
export async function createPage(tx: TenantConn, input: CreatePageInput & { draft?: CenterPageDoc; nav?: CmsPageNav; langs?: Lang[] }): Promise<number> {
  const kind = input.kind;
  let slug = '';
  if (kind === 'custom') {
    const wanted = (input.slug ?? '').trim();
    if (!isCenterSlug(wanted)) throw cmsError('cms_slug_invalid', { slug: (input.slug ?? '').slice(0, 60) });
    slug = wanted;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('site_pages:custom'))`);
    const [{ n }] = (await tx.execute(sql`select count(*)::int as n from site_pages where kind = 'custom' and status <> 'archived'`)).rows as [{ n: number }];
    if (Number(n) >= CENTER_SITE_LIMITS.maxCustomPages) throw siteError('site_custom_pages_limit', { max: CENTER_SITE_LIMITS.maxCustomPages });
    // archived custom pages are kept for a while, not for ever: beyond the newest ARCHIVED_KEPT the oldest go (versions with them)
    await tx.execute(sql`
      delete from site_pages where id in (
        select id from site_pages where kind = 'custom' and status = 'archived' order by updated_at desc, id desc offset ${ARCHIVED_KEPT})`);
    const [clash] = await tx.select({ id: sitePages.id }).from(sitePages)
      .where(and(eq(sitePages.kind, 'custom'), ne(sitePages.status, 'archived'), sql`(${sitePages.slug} = ${slug} or ${sitePages.draft} -> '_meta' ->> 'slug' = ${slug})`)).limit(1);
    if (clash) throw cmsError('cms_slug_taken', { slug });
  }
  const title: L = {
    ar: input.title.ar.trim() || CENTER_PAGE_TITLES[kind].ar,
    en: input.title.en.trim() || (input.title.ar.trim() ? '' : CENTER_PAGE_TITLES[kind].en),
  };
  const [row] = await tx.insert(sitePages)
    .values({ kind, slug, title, draft: input.draft ?? emptyCenterPageDoc(), draftUpdatedBy: uid(), ...(input.nav ? { nav: input.nav } : {}), ...(input.langs ? { langs: input.langs } : {}) })
    .returning({ id: sitePages.id })
    .catch(mapWriteError);
  await siteAudit(tx, 'site-page', row!.id, 'create', { kind: [null, kind], ...(slug ? { slug: [null, slug] } : {}) });
  return row!.id;
}
