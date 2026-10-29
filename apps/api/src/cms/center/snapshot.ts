/**
 * The published snapshot of a center's website (platform `site_publications.payload`, @ecms/shared CenterSitePayload v1;
 * docs/SAAS-DESIGN.md §1.4 item 5, §2.3, §6). ecms-site renders a center from this row only — never a tenant database —
 * so everything public is in it and nothing else:
 *
 *   v, tenantId, slug, version, publishedAt, dataRefreshedAt
 *   center      {name (center_settings), logoUrl (the logo copied to /files/t<id>/…-logo.<ext>: no API call per visit)}
 *   canonicalDomain (still verified, else null), langs (site_settings.langs), theme {key, tokens: resolveCenterTheme()}
 *   settings    header (the menu without unpublished pages), footer, contact, social, seoDefaults, notFoundText,
 *               unavailableText, showFees, showSeats, poweredBy
 *   pages       the PUBLISHED version of every page that is not archived (columns + version doc; never a draft)
 *   catalog     the public catalog (public-catalog.ts: the whitelist)
 *   media       the site_media items the pages, the SEO defaults and the catalog reference
 *   portalOpen  Phase 4 (W7): `true` only while the portal is open (available + switched on) — the header's «بوابة أولياء
 *               الأمور» link; ABSENT otherwise, so a center without the portal keeps the very same payload
 *   learn       Phase 9 (L-S1, public-learn.ts): the public course catalog of `/learn` — only while «التعلّم» is OPEN
 *               for the center and it has a public course, within its share of the payload (learnBudget: the pages
 *               always win); ABSENT otherwise (the payload of before, byte for byte); refreshed with the data
 *   SEO-B       `center.governorate` (center_settings, JSON-LD addressRegion) and `center.logoIcons` (the logo's PNG
 *               icons, when the builder stored them for the current logo), `redirects` (site_redirects: refreshed with
 *               the data, a course / teacher rename goes live with it) — each ABSENT when there is none
 *
 * Writes (one runInPlatformTx each; the row locked, so publishes of one center never interleave; the `t:<id>` epoch
 * bumped in the same transaction and ecms-site purged after the commit through cms/site-purge.ts):
 *  - writeSnapshot: version + 1, the previous payload kept for the one-step rollback (prev_version / prev_payload);
 *  - rollbackSnapshot: the previous payload's PAGES and layout republished as a NEW version (versions only grow), the
 *    current one kept as the previous (so a second rollback undoes the first); pages archived since stay out, and the
 *    data (catalog, media, visibility) and the canonical domain are today's — a hidden group or a withdrawn photo
 *    consent never comes back with it;
 *  - refreshSnapshotData: the data refresher — catalog, media, the catalog's visibility settings, `portalOpen` (switching
 *    the portal on / off queues the center's refresh), `learn` and (SEO-B) `redirects` only, SAME version,
 *    `dataRefreshedAt`; skipped when a publish wrote the row after the refresher read it; a refresh that changes
 *    nothing writes nothing (the stamp stays: ecms-site's caches stay warm).
 * Every payload is ≤ CENTER_SITE_LIMITS.payloadMaxBytes (422 site_payload_too_large; the DB CHECK is the backstop) and
 * is walked with forbiddenPublicKeys() before it is written: any hit fails the write (500) — a leak never reaches the
 * renderer (the cta-band's own link is `whatsappLink`, never a forbidden key).
 */
import { createHash } from 'node:crypto';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  CENTER_LOGO_ICON_SIZES, CENTER_PAGE_KINDS, CENTER_PAYLOAD_VERSION, CENTER_SITE_LIMITS, GOVERNORATES, forbiddenPublicKeys, portalAvailableFor, resolveCenterTheme, siteScopeForTenant,
  type CenterPageKind, type CenterSiteHeader, type CenterSiteMediaView, type CenterSitePageView, type CenterSitePayload, type CmsMediaMime, type CmsPageNav,
  type CenterLearnTrim, type CenterLogoIcons, type CenterSiteRedirect, type L, type Lang, type PublicCatalog, type PublicLearnCatalog,
} from '@ecms/shared';
import { accessModeOf } from '../../auth/subscription-access.js';
import { getSetting, platformConn } from '../../commerce/settings/platform-settings.js';
import { checkMediaImage } from '../../core/media/image.js';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { sitePublications, tenants } from '../../db/platform.schema.js';
import { centerLogo, siteMedia } from '../../db/tenant.schema.js';
import type { PlatformConn, TenantConn, TenantRecord } from '../../db/types.js';
import { loadCenter, rows } from '../../modules/billing/sql.js';
import { loadPortalSettings } from '../../portal/portal-state.js';
import { pgError } from '../../registry/write/pg-errors.js';
import { bumpSiteEpoch } from '../site-purge.js';
import { liveCanonical } from './canonical.js';
import { canonicalJson } from './common.js';
import { siteError } from './errors.js';
import { buildPublicCatalog, catalogMediaIds } from './public-catalog.js';
import { buildPublicLearn, learnBudget, siteLearnOpen } from './public-learn.js';
import { siteRedirects, withRedirects } from './redirects.js';
import { centerEmbedHosts } from '../../learning/authoring/embeds.js';
import { storedCenterDoc } from './schemas.js';
import type { SettingsRow } from './settings.service.js';
import { centerMediaFileExists, centerMediaPublicPath, centerMediaRelPath, writeCenterMediaFile } from './storage.js';

export type PublicationRow = typeof sitePublications.$inferSelect;

const KIND_ORDER = new Map<string, number>(CENTER_PAGE_KINDS.map((k, i) => [k, i]));

/** Every `mediaId` / `ogImageMediaId` in a JSON value. */
export function referencedMediaIds(value: unknown, out = new Set<number>()): Set<number> {
  if (Array.isArray(value)) for (const v of value) referencedMediaIds(v, out);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if ((k === 'mediaId' || k === 'ogImageMediaId') && typeof v === 'number' && Number.isInteger(v) && v > 0) out.add(v);
      else referencedMediaIds(v, out);
    }
  }
  return out;
}

/** UTF-8 bytes of a payload's JSON text (what the cap is measured on; the DB CHECK measures the stored jsonb). */
export const payloadBytesOf = (p: unknown): number => Buffer.byteLength(JSON.stringify(p), 'utf8');

/**
 * The center's logo as a file of its website (`/files/t<id>/<aa>/<sha>-logo.<ext>`), written once; null without a
 * (clean) logo. The exists check is the public store's: a file on disk (local), a HEAD whose positive answer the
 * Spaces store caches (spaces); a failed check writes it again (idempotent: content-addressed).
 */
export async function logoFileUrl(conn: TenantConn, tenantId: number): Promise<string | null> {
  return (await logoFile(conn, tenantId))?.url ?? null;
}

/** The center's current logo as the media check accepts it (metadata stripped) and its address (sha256), or null. */
export async function currentLogo(conn: TenantConn): Promise<{ bytes: Buffer; mime: CmsMediaMime; sha: string } | null> {
  const [logo] = await conn.select({ data: centerLogo.data, mime: centerLogo.mime }).from(centerLogo).where(eq(centerLogo.id, 1));
  if (!logo) return null;
  // only a logo the media check accepts (metadata stripped): never the stored bytes as they came
  const checked = checkMediaImage(logo.data);
  if (!checked.ok) return null;
  return { bytes: checked.bytes, mime: checked.image.mime as CmsMediaMime, sha: createHash('sha256').update(checked.bytes).digest('hex') };
}

/** logoFileUrl, with the logo's address (its icons are named after it). */
export async function logoFile(conn: TenantConn, tenantId: number): Promise<{ url: string; sha: string } | null> {
  const logo = await currentLogo(conn);
  if (!logo) return null;
  const rel = centerMediaRelPath(tenantId, logo.sha, 'logo', logo.mime);
  const exists = await centerMediaFileExists(tenantId, rel).catch(() => false);
  if (!exists) await writeCenterMediaFile(tenantId, rel, logo.bytes);
  return { url: centerMediaPublicPath(rel), sha: logo.sha };
}

/** SEO-B: the rel path of one of the logo's PNG icons (`t<id>/<aa>/<logo sha>-<size>.png`: a variant of the logo item). */
export const logoIconRel = (tenantId: number, logoSha: string, size: number): string => centerMediaRelPath(tenantId, logoSha, size, 'image/png');

/**
 * SEO-B: the public paths of the logo's three icons when all are stored (PUT API.website.logoIcons writes them for the
 * logo of that moment, named after its sha256: a new logo has none until the builder makes them), else null.
 */
export async function logoIcons(tenantId: number, logoSha: string | null | undefined): Promise<CenterLogoIcons | null> {
  if (!logoSha) return null;
  const out: Record<string, string> = {};
  for (const size of CENTER_LOGO_ICON_SIZES) {
    const rel = logoIconRel(tenantId, logoSha, size);
    if (!(await centerMediaFileExists(tenantId, rel).catch(() => false))) return null;
    out[String(size)] = centerMediaPublicPath(rel);
  }
  return out as CenterLogoIcons;
}

/** The live media rows of `ids` as the renderer needs them. */
export async function mediaViews(conn: TenantConn, ids: Iterable<number>): Promise<CenterSiteMediaView[]> {
  const list = [...new Set(ids)];
  if (!list.length) return [];
  const found = await conn.select().from(siteMedia).where(and(inArray(siteMedia.id, list), isNull(siteMedia.deletedAt))).orderBy(siteMedia.id);
  return found.map((m) => ({ id: m.id, mime: m.mime, width: m.width, height: m.height, variants: m.variants, ogVariant: m.ogVariant ?? null, alt: m.alt, focal: m.focal ?? null }));
}

interface PublishedPageRow {
  id: number;
  kind: CenterPageKind;
  slug: string;
  title: L;
  nav: CmsPageNav;
  langs: Lang[];
  doc: unknown;
  publishedAt: Date | string;
}

/** The published version of every page that is not archived, in kind order (home first), then slug. */
export async function publishedPages(conn: TenantConn, siteLangs: readonly Lang[]): Promise<CenterSitePageView[]> {
  const list = await rows<PublishedPageRow>(conn, sql`
    select p.id, p.kind, p.slug, p.title, p.nav, p.langs, v.doc, v.published_at as "publishedAt"
    from site_pages p join site_page_versions v on v.id = p.published_version_id
    where p.status <> 'archived'`);
  return list
    .map((p) => ({
      id: Number(p.id), kind: p.kind, slug: p.slug, title: p.title, nav: p.nav,
      langs: (p.langs ?? ['ar']).filter((l) => siteLangs.includes(l)) as Lang[],
      doc: storedCenterDoc(p.doc).doc,
      publishedAt: new Date(p.publishedAt).toISOString(),
    }))
    .sort((a, b) => (KIND_ORDER.get(a.kind) ?? 99) - (KIND_ORDER.get(b.kind) ?? 99) || a.slug.localeCompare(b.slug));
}

/** The header without menu items of pages that are not published. */
export function liveHeader(header: CenterSiteHeader, pages: readonly CenterSitePageView[]): CenterSiteHeader {
  const kinds = new Set(pages.filter((p) => p.kind !== 'custom').map((p) => p.kind));
  const ids = new Set(pages.map((p) => p.id));
  return { ...header, nav: header.nav.filter((n) => ('kind' in n ? kinds.has(n.kind) : 'pageId' in n ? ids.has(n.pageId) : true)) };
}

/**
 * Phase 4 (W7): is the portal open for the site header's «بوابة أولياء الأمور» link? = the platform made it available
 * to the center (platform setting `portal`) AND the center switched it on (`portal_settings.enabled`) AND the center is
 * not locked (`billing_only`: its portal is closed like its app — portal-state.ts) — the contract of
 * CenterSitePayload.portalOpen. The platform is read first: a center it has not listed costs no tenant query at all.
 * The tenant row is read only then (its database is at 0014 once a center can be listed), without a catch — inside a
 * publish transaction a failed read has already aborted it, so the real error is the one to raise. A change of the
 * center's access is followed by the refresher's availability watch (refresher.ts), a change of the platform's list by
 * the settings write (platform-settings.service.ts).
 */
export async function sitePortalOpen(conn: TenantConn, tenantId: number, pconn: PlatformConn = platformConn()): Promise<boolean> {
  if (!portalAvailableFor(await getSetting('portal', pconn), tenantId)) return false;
  const [t] = await pconn.select({ access: tenants.access }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (accessModeOf(t) === 'billing_only') return false;
  return (await loadPortalSettings(conn))?.enabled === true;
}

/** `portalOpen` as the payload carries it: the key only when open (absent = closed, as in every pre-Phase 4 snapshot). */
export const withPortalOpen = <P extends CenterSitePayload>(p: P, open: boolean | undefined): P => {
  const { portalOpen: _was, ...rest } = p;
  return (open ? { ...rest, portalOpen: true } : rest) as P;
};

/** `learn` as the payload carries it: the key only with a catalog (absent = none, as in every pre-Phase 9 snapshot). */
export const withLearn = <P extends CenterSitePayload>(p: P, learn: PublicLearnCatalog | null | undefined): P => {
  const { learn: _was, ...rest } = p;
  return (learn ? { ...rest, learn } : rest) as P;
};

/**
 * The learn catalog of a center for `payload` (its share of the cap measured without any `learn`), or null: «التعلّم»
 * not open, no public course, or no room left. `trims` (item 20): what the catalog left out (public-learn.ts).
 */
async function learnFor(conn: TenantConn, pconn: PlatformConn, payload: CenterSitePayload, trims?: CenterLearnTrim[]): Promise<PublicLearnCatalog | null> {
  if (!(await siteLearnOpen(conn, payload.tenantId, pconn))) return null;
  // security review #13: no preview frames the platform's hosts or the center's own domains (read now: a failed read
  // fails the publish, never a catalog that skipped the check)
  return buildPublicLearn(conn, learnBudget(withLearn(payload, null), CENTER_SITE_LIMITS.payloadMaxBytes), trims, await centerEmbedHosts(pconn, payload.tenantId));
}

/**
 * The whole payload from the tenant database as it is now (inside the caller's transaction: a consistent view) and the
 * platform's domain rows. `version` is set by the write (writeSnapshot).
 */
export async function buildSitePayload(
  conn: TenantConn, pconn: PlatformConn, t: Pick<TenantRecord, 'id' | 'slug' | 'nameAr' | 'nameEn'>, settings: SettingsRow, now: Date = new Date(),
  /** item 20 (the publish's check): the learn catalog's trims are pushed here — the payload is the same without it */
  learnTrims?: CenterLearnTrim[],
): Promise<CenterSitePayload> {
  const langs = (settings.langs as Lang[]).includes('ar') ? (settings.langs as Lang[]) : ['ar' as Lang];
  const center = await loadCenter(conn);
  const pages = await publishedPages(conn, langs);
  const catalog = await buildPublicCatalog(conn, settings);
  const ids = referencedMediaIds(pages.map((p) => p.doc));
  if (settings.seoDefaults.ogImageMediaId) ids.add(settings.seoDefaults.ogImageMediaId);
  for (const id of catalogMediaIds(catalog)) ids.add(id);
  const media = await mediaViews(conn, ids);
  const live = new Set(media.map((m) => m.id));
  const at = now.toISOString();
  const portalOpen = await sitePortalOpen(conn, t.id, pconn);
  const logo = await logoFile(conn, t.id);
  const icons = await logoIcons(t.id, logo?.sha);
  const governorate = GOVERNORATES.some((g) => g.value === center.governorate) ? center.governorate! : null;
  const base = withPortalOpen({
    v: CENTER_PAYLOAD_VERSION,
    tenantId: t.id,
    slug: t.slug,
    version: 0,
    publishedAt: at,
    dataRefreshedAt: at,
    center: {
      name: { ar: center.nameAr || t.nameAr, en: center.nameEn?.trim() || t.nameEn?.trim() || center.nameAr || t.nameAr },
      logoUrl: logo?.url ?? null,
      // SEO-B: the keys only when known (every earlier payload keeps its bytes)
      ...(governorate ? { governorate } : {}),
      ...(icons ? { logoIcons: icons } : {}),
    },
    canonicalDomain: await liveCanonical(pconn, t.id, settings.canonicalDomain),
    langs,
    theme: { key: settings.themeKey, tokens: resolveCenterTheme(settings.themeKey, settings.tokens) },
    settings: {
      header: liveHeader(settings.header, pages),
      footer: settings.footer,
      contact: settings.contact,
      social: settings.social,
      seoDefaults: { ...settings.seoDefaults, ogImageMediaId: settings.seoDefaults.ogImageMediaId && live.has(settings.seoDefaults.ogImageMediaId) ? settings.seoDefaults.ogImageMediaId : null },
      notFoundText: settings.notFoundText,
      unavailableText: settings.unavailableText,
      showFees: settings.showFees,
      showSeats: settings.showSeats,
      poweredBy: settings.poweredBy,
    },
    pages,
    catalog,
    media,
  }, portalOpen);
  const withRedirectsBase = withRedirects(base, await siteRedirects(conn));
  return withLearn(withRedirectsBase, await learnFor(conn, pconn, withRedirectsBase, learnTrims));
}

/** Refuse a payload over the cap (422) or holding a forbidden key (500: a bug, never published). */
export function assertPublishable(p: CenterSitePayload): number {
  const leaks = forbiddenPublicKeys(p);
  if (leaks.length) throw new Error(`center site payload holds forbidden keys: ${leaks.slice(0, 5).join(', ')}`);
  const bytes = payloadBytesOf(p);
  if (bytes > CENTER_SITE_LIMITS.payloadMaxBytes) throw siteError('site_payload_too_large', { payloadBytes: bytes, maxBytes: CENTER_SITE_LIMITS.payloadMaxBytes });
  return bytes;
}

const mapCheck = (e: unknown): never => {
  const pg = pgError(e) as { code?: string; constraint?: string } | undefined;
  if (pg?.code === '23514' && pg.constraint?.includes('size')) throw siteError('site_payload_too_large', { maxBytes: CENTER_SITE_LIMITS.payloadMaxBytes });
  throw e;
};

/** The row of a center, locked (created empty first so there is something to lock). */
async function lockPublication(tx: PlatformConn, tenantId: number): Promise<PublicationRow> {
  await tx.execute(sql`insert into site_publications (tenant_id) values (${tenantId}) on conflict (tenant_id) do nothing`);
  const [row] = await tx.select().from(sitePublications).where(eq(sitePublications.tenantId, tenantId)).for('update');
  return row!;
}

export interface SnapshotWrite {
  version: number;
  payloadBytes: number;
  publishedAt: string;
  published: boolean;
}

/** Publish `payload` as the next version (the current one becomes the previous); epoch + purge after the commit. */
export function writeSnapshot(tenantId: number, payload: CenterSitePayload, published: boolean): Promise<SnapshotWrite> {
  return runInPlatformTx(async (tx) => {
    const row = await lockPublication(tx, tenantId);
    const version = row.version + 1;
    const out: CenterSitePayload = { ...payload, version };
    const payloadBytes = assertPublishable(out);
    await tx.update(sitePublications).set({
      version, published, payload: out, payloadBytes,
      prevVersion: row.payload ? row.version : row.prevVersion, prevPayload: row.payload ?? row.prevPayload,
      publishedAt: new Date(out.publishedAt), dataRefreshedAt: new Date(out.dataRefreshedAt), updatedAt: sql`now()`,
    }).where(eq(sitePublications.tenantId, tenantId)).catch(mapCheck);
    await bumpSiteEpoch(tx, siteScopeForTenant(tenantId));
    return { version, payloadBytes, publishedAt: out.publishedAt, published };
  });
}

/**
 * One step back: the previous payload as a new version (422 site_publish_invalid when there is none), passed through
 * `adjust` first (the caller brings what is not content up to date: archived pages out, today's catalog, the domain).
 */
export function rollbackSnapshot(tenantId: number, adjust: (prev: CenterSitePayload) => Promise<CenterSitePayload>, now: Date = new Date()): Promise<SnapshotWrite> {
  return runInPlatformTx(async (tx) => {
    const row = await lockPublication(tx, tenantId);
    if (!row.prevPayload || !row.payload) {
      throw siteError('site_publish_invalid', { issues: [{ sectionId: null, path: 'rollback', lang: null, code: 'required' }] });
    }
    const version = row.version + 1;
    const out: CenterSitePayload = { ...(await adjust(row.prevPayload)), version, publishedAt: now.toISOString() };
    const payloadBytes = assertPublishable(out);
    await tx.update(sitePublications).set({
      version, payload: out, payloadBytes, prevVersion: row.version, prevPayload: row.payload, publishedAt: now, updatedAt: sql`now()`,
    }).where(eq(sitePublications.tenantId, tenantId)).catch(mapCheck);
    await bumpSiteEpoch(tx, siteScopeForTenant(tenantId));
    return { version, payloadBytes, publishedAt: out.publishedAt, published: row.published };
  });
}

/** What the data refresher rebuilt. */
export interface SnapshotData {
  catalog: PublicCatalog;
  media: CenterSiteMediaView[];
  showFees: boolean;
  showSeats: boolean;
  /** Phase 4: the portal is open (CenterSitePayload.portalOpen); undefined = closed */
  portalOpen?: boolean;
  /** Phase 9: the learn catalog (CenterSitePayload.learn); undefined = none */
  learn?: PublicLearnCatalog;
  /** SEO-B: the slug-change redirects (CenterSitePayload.redirects); undefined = none */
  redirects?: CenterSiteRedirect[];
}

export type RefreshOutcome = 'refreshed' | 'unchanged' | 'unpublished' | 'stale';

/** The data part of a payload (what a refresh compares). */
const dataOf = (p: CenterSitePayload): string => canonicalJson([p.catalog, p.media, p.settings.showFees, p.settings.showSeats, p.portalOpen === true, p.learn ?? null, p.redirects ?? null]);

/**
 * The data refresher's write: `data` into the published payload of `tenantId` when the row is still the one read at
 * `readAt` (its updated_at) — same version, new `dataRefreshedAt`; epoch + purge after the commit when it changed.
 */
export function refreshSnapshotData(tenantId: number, data: SnapshotData, readUpdatedAt: Date, now: Date = new Date()): Promise<RefreshOutcome> {
  return runInPlatformTx(async (tx) => {
    const [row] = await tx.select().from(sitePublications).where(eq(sitePublications.tenantId, tenantId)).for('update');
    if (!row || !row.published || !row.payload) return 'unpublished';
    if (row.updatedAt.getTime() !== readUpdatedAt.getTime()) return 'stale';
    const next: CenterSitePayload = withRedirects(withLearn(withPortalOpen({
      ...row.payload, catalog: data.catalog, media: data.media,
      settings: { ...row.payload.settings, showFees: data.showFees, showSeats: data.showSeats }, dataRefreshedAt: now.toISOString(),
    }, data.portalOpen), data.learn), data.redirects);
    // a refresh that changes nothing (the redirects included) writes nothing: the stamp ecms-site revalidates with
    // (version, published, publishedAt, dataRefreshedAt) stays, so its payload and HTML caches stay warm (SEO-A's rule)
    if (dataOf(next) === dataOf(row.payload)) return 'unchanged';
    const payloadBytes = assertPublishable(next);
    await tx.update(sitePublications).set({ payload: next, payloadBytes, dataRefreshedAt: now, updatedAt: sql`now()` })
      .where(eq(sitePublications.tenantId, tenantId)).catch(mapCheck);
    await bumpSiteEpoch(tx, siteScopeForTenant(tenantId));
    return 'refreshed';
  });
}

/**
 * The data part rebuilt from the tenant database for a published payload (its pages and SEO image keep their media),
 * and whether the portal is open now (`pconn`: the platform connection to read its setting on; default the pool).
 */
export async function rebuildSnapshotData(
  conn: TenantConn, payload: CenterSitePayload, settings: Pick<SettingsRow, 'showFees' | 'showSeats' | 'autoPublishGroups'>, pconn?: PlatformConn,
): Promise<SnapshotData> {
  const catalog = await buildPublicCatalog(conn, settings);
  const ids = referencedMediaIds(payload.pages.map((p) => p.doc));
  if (payload.settings.seoDefaults.ogImageMediaId) ids.add(payload.settings.seoDefaults.ogImageMediaId);
  for (const id of catalogMediaIds(catalog)) ids.add(id);
  const portalOpen = await sitePortalOpen(conn, payload.tenantId, pconn);
  const media = await mediaViews(conn, ids);
  // the learn catalog's share is measured on the payload this data goes into
  const next = withPortalOpen({ ...payload, catalog, media, settings: { ...payload.settings, showFees: settings.showFees, showSeats: settings.showSeats } }, portalOpen);
  const redirects = await siteRedirects(conn);
  const learn = await learnFor(conn, pconn ?? platformConn(), withRedirects(next, redirects));
  return {
    catalog, media, showFees: settings.showFees, showSeats: settings.showSeats, ...(portalOpen ? { portalOpen } : {}), ...(learn ? { learn } : {}),
    ...(redirects.length ? { redirects } : {}),
  };
}
