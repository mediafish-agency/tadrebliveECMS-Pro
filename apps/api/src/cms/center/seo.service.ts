/**
 * SEO-B — the builder's search-engine tools on the API side (API.website.seo, logoIcons, mediaThumb):
 *  - GET seo: the check card «جاهزية محركات البحث» (@ecms/shared CENTER_SEO_CHECKS) computed from what visitors and
 *    search engines see — the PUBLISHED snapshot when there is one (its pages, catalog and media), else the drafts and
 *    today's catalog — plus the settings, the logo and the domain;
 *  - PUT logoIcons: the logo's square PNG icons (128 / 180 / 256 — favicon, apple-touch-icon, the header's logo). The
 *    browser makes them from the stored logo (the avatars' pipeline: the browser resizes, the server trusts nothing:
 *    each file sniffed, sized and stripped by checkMediaImage) and names the logo they were made from (`logoSha`): a
 *    logo changed meanwhile is a 409 site_logo_changed. Stored as variants of the logo item (`<logo sha>-<size>.png`,
 *    storage.ts), first write wins (a name never changes content); the next snapshot carries them (snapshot.ts);
 *  - GET / POST media/:id/thumb: the 320 px WebP of a media item uploaded before MEDIA_LIMITS.variantWidths had it — the
 *    builder fetches the item's narrowest variant (same-origin: a canvas never reads the CDN), makes the thumbnail and
 *    posts it back (checked like an upload's variant); the data refresher then puts it in the snapshot's media. New
 *    uploads make it themselves (image-prepare.ts), so this is the lazy backfill of the existing library.
 */
import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import {
  CENTER_LOGO_ICON_SIZES, CENTER_PAGE_TITLES, CENTER_SEO_CHECKS, CENTER_THUMB_WIDTH, centerLogoIconField, realCoords,
  type CenterMediaDto, type CenterSeoCheck, type CenterSeoReadiness, type CenterSitePayload, type CmsMediaVariant, type L, type Lang, type PublicCatalog,
} from '@ecms/shared';
import { checkMediaImage } from '../../core/media/image.js';
import { MEDIA_UPLOAD_FIELDS, toMediaDto, type UploadedParts } from '../../core/media/media.service.js';
import { publicMedia } from '../../core/storage/object-store.js';
import { currentTenant, pconn, runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { sitePublications } from '../../db/platform.schema.js';
import { siteMedia, sitePages } from '../../db/tenant.schema.js';
import type { TenantConn } from '../../db/types.js';
import { loadCenter } from '../../modules/billing/sql.js';
import { cmsError } from '../errors.js';
import { courseOffered, teacherOffered } from '../../site-kit/blocks/center/routes.js';
import { siteAudit } from './common.js';
import { markSiteDirtyAfterCommit } from './dirty.js';
import { siteError } from './errors.js';
import { buildPublicCatalog } from './public-catalog.js';
import { storedCenterDoc } from './schemas.js';
import { centerSubjects, isStarterDescription } from './seo-facts.js';
import { loadSettings } from './settings.service.js';
import { currentLogo, logoIconRel, logoIcons } from './snapshot.js';
import { centerMediaRelPath, centerRelFromPublicPath, centerMediaPublicPath, writeCenterMediaFile } from './storage.js';

/** The pages the card reads (a published page from the snapshot, else a page's draft). */
interface PageFacts { id: number; kind: string; title: L; langs: Lang[]; description: L; noindex: boolean }

/** The English rule of the renderer (an item's English page exists only with English text), for a site offering both. */
const BOTH = { langs: ['ar', 'en'] as Lang[] };

@Injectable()
export class CenterSeoService {
  /** GET API.website.seo */
  async readiness(conn: TenantConn = tdb()): Promise<CenterSeoReadiness> {
    const t = currentTenant();
    const settings = await loadSettings(conn);
    const center = await loadCenter(conn);
    const [pub] = await pconn().select({ published: sitePublications.published, payload: sitePublications.payload })
      .from(sitePublications).where(eq(sitePublications.tenantId, t.id));
    const live = pub?.published && pub.payload ? (pub.payload as CenterSitePayload) : null;
    const english = (settings.langs as Lang[]).includes('en');
    const name: L = { ar: center.nameAr?.trim() || t.nameAr, en: center.nameEn?.trim() || t.nameEn?.trim() || '' };

    const pages: PageFacts[] = live
      ? live.pages.map((p) => ({ id: p.id, kind: p.kind, title: p.title, langs: p.langs, description: p.doc.seo?.description ?? { ar: '', en: '' }, noindex: !!p.doc.seo?.noindex }))
      : (await conn.select({ id: sitePages.id, kind: sitePages.kind, title: sitePages.title, langs: sitePages.langs, draft: sitePages.draft }).from(sitePages).where(ne(sitePages.status, 'archived')))
        .map((p) => {
          const seo = storedCenterDoc(p.draft).doc.seo;
          return { id: p.id, kind: p.kind, title: p.title, langs: p.langs as Lang[], description: seo.description, noindex: seo.noindex };
        });
    const catalog: Pick<PublicCatalog, 'courses' | 'teachers'> = live ? live.catalog : await buildPublicCatalog(conn, settings);
    const media = live ? live.media : [];

    const c = settings.contact;
    const desc = settings.seoDefaults.description;
    const starter = isStarterDescription(desc, name, center.governorate, await centerSubjects(conn));
    const logo = await currentLogo(conn);
    const missingDesc = pages.filter((p) => p.kind !== 'home' && !p.noindex && !p.description.ar.trim());
    const noAlt = media.filter((m) => !m.alt.ar.trim());
    const notEnglish = english
      ? catalog.courses.filter((x) => !x.seo?.noindex && !courseOffered(BOTH, x, 'en')).length + catalog.teachers.filter((x) => !x.seo?.noindex && !teacherOffered(BOTH, x, 'en')).length
        + pages.filter((p) => !p.noindex && !p.langs.includes('en')).length
      : 0;
    const title = (p: PageFacts) => p.title.ar.trim() || (p.kind === 'custom' ? '' : (CENTER_PAGE_TITLES as Record<string, L | undefined>)[p.kind]?.ar ?? '');

    const result: Record<(typeof CENTER_SEO_CHECKS)[number], CenterSeoCheck> = {
      published: { key: 'published', ok: !!live },
      description: { key: 'description', ok: !!desc.ar.trim() && (!english || !!desc.en.trim()) },
      starterDescription: { key: 'starterDescription', ok: !!desc.ar.trim() && !starter },
      shareImage: { key: 'shareImage', ok: settings.seoDefaults.ogImageMediaId !== null },
      logo: { key: 'logo', ok: !!logo },
      address: { key: 'address', ok: !!c.address.ar.trim() && !!center.governorate },
      map: { key: 'map', ok: !!c.map && (!!c.map.url || realCoords(c.map.lat, c.map.lng)) },
      hours: { key: 'hours', ok: (c.openingHours?.length ?? 0) > 0 },
      phone: { key: 'phone', ok: c.phones.length > 0 },
      pageDescriptions: {
        key: 'pageDescriptions', ok: missingDesc.length === 0, count: missingDesc.length,
        ...(missingDesc.length ? { names: missingDesc.slice(0, 5).map(title).filter(Boolean), pageId: missingDesc[0]!.id } : {}),
      },
      imageAlt: { key: 'imageAlt', ok: noAlt.length === 0, count: noAlt.length },
      english: { key: 'english', ok: notEnglish === 0, count: notEnglish, ...(english ? {} : { advice: true }) },
      domain: { key: 'domain', ok: !!settings.canonicalDomain, advice: true },
    };
    const checks = CENTER_SEO_CHECKS.map((k) => result[k]);
    const counted = checks.filter((x) => !x.advice);
    return { checks, score: counted.length ? Math.round((100 * counted.filter((x) => x.ok).length) / counted.length) : 100 };
  }

  /** PUT API.website.logoIcons: the three icons of the logo named by `logoSha` (each a square PNG of its size). */
  async saveLogoIcons(parts: UploadedParts, logoSha: unknown): Promise<void> {
    const t = currentTenant();
    const logo = await currentLogo(tdb());
    if (!logo) throw cmsError('cms_not_found', { what: 'logo' });
    if (typeof logoSha !== 'string' || logoSha !== logo.sha) throw siteError('site_logo_changed', { logoSha: logo.sha });
    const files: { rel: string; bytes: Buffer }[] = [];
    for (const size of CENTER_LOGO_ICON_SIZES) {
      const field = centerLogoIconField(size);
      const list = parts[field];
      if (!list || list.length !== 1) throw cmsError('cms_media_invalid', { field, reason: 'required' });
      const checked = checkMediaImage(list[0]!.buffer);
      if (!checked.ok) throw cmsError('cms_media_invalid', { field, reason: checked.reason });
      if (checked.image.mime !== 'image/png' || checked.image.width !== size || checked.image.height !== size) throw cmsError('cms_media_invalid', { field, reason: 'dimensions' });
      files.push({ rel: logoIconRel(t.id, logo.sha, size), bytes: checked.bytes });
    }
    // first write wins: icons already stored for this logo stay as they are (a public name never changes content)
    if (await logoIcons(t.id, logo.sha)) return;
    for (const f of files) await writeCenterMediaFile(t.id, f.rel, f.bytes);
    await siteAudit(tdb(), 'site-settings', 1, 'update', { logoIcons: [null, logo.sha.slice(0, 12)] });
  }

  /** `logoIcons` (+ `logoSha` while missing) of GET API.website.status: stored for the current logo, missing, or no logo at all. */
  async logoIconsState(conn: TenantConn = tdb()): Promise<{ logoIcons: 'ok' | 'missing' | 'none'; logoSha?: string }> {
    const logo = await currentLogo(conn);
    if (!logo) return { logoIcons: 'none' };
    return (await logoIcons(currentTenant().id, logo.sha)) ? { logoIcons: 'ok' } : { logoIcons: 'missing', logoSha: logo.sha };
  }

  /** GET API.website.mediaThumb(id): the bytes of the item's narrowest variant at least CENTER_THUMB_WIDTH wide. */
  async thumbSource(id: number): Promise<{ bytes: Buffer; mime: string }> {
    const t = currentTenant();
    const [row] = await tdb().select().from(siteMedia).where(and(eq(siteMedia.id, id), isNull(siteMedia.deletedAt)));
    if (!row) throw cmsError('cms_not_found');
    const v = [...row.variants].filter((x) => x.w >= CENTER_THUMB_WIDTH && (x.mime ?? row.mime) !== 'video/mp4').sort((a, b) => a.w - b.w)[0];
    const rel = v ? centerRelFromPublicPath(t.id, v.path) : null;
    const bytes = rel ? await publicMedia().get(rel) : null;
    if (!bytes || !v) throw cmsError('cms_not_found');
    return { bytes, mime: v.mime ?? row.mime };
  }

  /** POST API.website.mediaThumb(id): the 320 px WebP variant of an item that lacks it (idempotent). */
  async addThumb(id: number, parts: UploadedParts): Promise<CenterMediaDto> {
    const t = currentTenant();
    const field = MEDIA_UPLOAD_FIELDS.variant(CENTER_THUMB_WIDTH);
    const list = parts[field];
    if (!list || list.length !== 1) throw cmsError('cms_media_invalid', { field, reason: 'required' });
    const checked = checkMediaImage(list[0]!.buffer);
    if (!checked.ok) throw cmsError('cms_media_invalid', { field, reason: checked.reason });
    return runInTx(async (tx) => {
      const [row] = await tx.select().from(siteMedia).where(and(eq(siteMedia.id, id), isNull(siteMedia.deletedAt))).for('update');
      if (!row) throw cmsError('cms_not_found');
      if (row.variants.some((v) => v.w <= CENTER_THUMB_WIDTH)) return toMediaDto(row as never);
      const expectedH = Math.round((CENTER_THUMB_WIDTH * row.height) / row.width);
      if (checked.image.mime !== 'image/webp' || checked.image.width !== CENTER_THUMB_WIDTH || row.width <= CENTER_THUMB_WIDTH || Math.abs(checked.image.height - expectedH) > 2) {
        throw cmsError('cms_media_invalid', { field, reason: 'dimensions' });
      }
      const rel = centerMediaRelPath(t.id, row.sha256, CENTER_THUMB_WIDTH, 'image/webp');
      await writeCenterMediaFile(t.id, rel, checked.bytes);
      const variant: CmsMediaVariant = {
        w: CENTER_THUMB_WIDTH, h: checked.image.height, sha256: createHash('sha256').update(checked.bytes).digest('hex'), bytes: checked.bytes.length,
        path: centerMediaPublicPath(rel), mime: 'image/webp',
      };
      const variants = [...row.variants, variant].sort((a, b) => a.w - b.w);
      const [next] = await tx.update(siteMedia).set({ variants, totalBytes: sql`${siteMedia.totalBytes} + ${checked.bytes.length}` }).where(eq(siteMedia.id, id)).returning();
      await siteAudit(tx, 'site-media', id, 'update', { thumb: [null, CENTER_THUMB_WIDTH] });
      // the live site's srcset gains the small file with the next data refresh
      markSiteDirtyAfterCommit(t.id, 'media-thumb');
      return toMediaDto(next as never);
    });
  }
}
