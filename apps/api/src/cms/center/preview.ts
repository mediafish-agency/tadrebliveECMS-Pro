/**
 * The draft preview of a center page (contracts.ts CENTER_PREVIEW_RENDERER; docs/SAAS-DESIGN.md §1.4 item 7): the
 * builder's iframe (`/__preview/<token>` on the center's own host — the preview controller checks the token's
 * `t:<tenantId>` scope against the host's center before asking this provider) and the 24-hour «معاينة على الهاتف» link.
 *
 * It renders the page's CURRENT draft (each autosave reloads the frame with the same token) inside a snapshot built
 * exactly like the published one (snapshot.ts buildSitePayload: the current settings and theme, the published pages for
 * the menu, the live public catalog — the same whitelist — and the media they use), with this page's draft in place of
 * its published version, through site-kit/center-api.ts renderCenterPreviewDocument() only (the same renderer ecms-site
 * uses for live pages; the controller forces the preview's protections on whatever it returns). Read-only; null for a
 * page that does not exist or is archived (the controller's 404 page); never throws for a missing page.
 */
import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { centerPagePath, type CenterSitePageView, type Lang } from '@ecms/shared';
import { env, isProd } from '../../config/env.js';
import { publicUrl } from '../../core/tenancy/host.js';
import { currentTenant, pconn, tdb } from '../../core/tenancy/tenant-context.js';
import { sitePages } from '../../db/tenant.schema.js';
import { renderCenterPreviewDocument, type RenderResult } from '../../site-kit/center-api.js';
import { siteUrl } from './canonical.js';
import type { CenterPreviewRenderer } from './contracts.js';
import { draftMeta } from './pages.service.js';
import { storedCenterDoc } from './schemas.js';
import { loadSettings } from './settings.service.js';
import { buildSitePayload, mediaViews, referencedMediaIds } from './snapshot.js';

@Injectable()
export class CenterPreviewService implements CenterPreviewRenderer {
  async render(pageId: number, langWanted: Lang | null): Promise<RenderResult | null> {
    const t = currentTenant();
    const conn = tdb();
    const [page] = await conn.select().from(sitePages).where(eq(sitePages.id, pageId));
    if (!page || page.status === 'archived') return null;
    const settings = await loadSettings(conn);
    const payload = await buildSitePayload(conn, pconn(), t, settings);
    const meta = draftMeta(page);
    const siteLangs = payload.langs;
    const langs = meta.langs.filter((l) => siteLangs.includes(l));
    const lang: Lang = langWanted === 'en' && langs.includes('en') ? 'en' : 'ar';
    const view: CenterSitePageView = {
      id: page.id, kind: page.kind, slug: meta.slug, title: meta.title, nav: meta.nav, langs: langs.length ? langs : ['ar'],
      doc: storedCenterDoc(page.draft).doc, publishedAt: new Date().toISOString(),
    };
    const pages = payload.pages.filter((p) => p.id !== page.id);
    pages.push(view);
    const known = new Set(payload.media.map((m) => m.id));
    const extra = [...referencedMediaIds(view.doc)].filter((id) => !known.has(id));
    const media = extra.length ? [...payload.media, ...(await mediaViews(conn, extra))] : payload.media;
    const e = env();
    return renderCenterPreviewDocument({
      lang,
      path: centerPagePath(view, lang) ?? '/',
      origin: siteUrl(t, payload.canonicalDomain),
      site: { ...payload, pages, media },
      page: view,
      preview: true,
      csp: 'preview',
      platformOrigin: publicUrl(e.PLATFORM_HOST, isProd(), e.DEV_WEB_PORT),
    });
  }
}
