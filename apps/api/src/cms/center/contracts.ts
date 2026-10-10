/**
 * The seams of A5's center-site API (Phase 3 step 0 `p3-0`; the LEAD's file — read-only for A5, S2, W5, I2, Q3).
 *
 * CENTER_PREVIEW_RENDERER — the draft preview of a center page on the center's own host. The preview controller
 * (site-preview/preview.controller.ts, `GET /__preview/:token`, @AnyHost @Public) answers a token whose scope is
 * `t:<tenantId>` (siteScopeForTenant) only on a host of THAT center (tenant context, `ctx().tenant.id` equal), and asks
 * this provider for the page; A5 implements it in cms/center/** (load the draft from the tenant DB, build a
 * CenterSitePayload from the drafts + the public catalog, render with site-kit/center-api.ts
 * renderCenterPreviewDocument()). The controller resolves it lazily with ModuleRef.get(…, { strict: false }): until A5
 * provides it, a center token answers the preview's 404 page. A5 mints the tokens with site-preview/preview-token.ts
 * mintPreviewToken({ scope: siteScopeForTenant(tenantId), target: 'page', id: site_pages.id, kind }) — the editor's 5
 * minutes, the 24-hour share link — behind API.website.pagePreviewToken / pageShareLink (site:edit).
 */
import type { Lang } from '@ecms/shared';
import type { RenderResult } from '../../site-kit/center-api.js';

export const CENTER_PREVIEW_RENDERER = Symbol('CENTER_PREVIEW_RENDERER');

export interface CenterPreviewRenderer {
  /**
   * The draft of page `pageId` of the CURRENT center (tenant context) as a whole response; `lang` null = the page's
   * first language. null = no such page (the controller answers its 404 page). Must never throw for a missing page.
   */
  render(pageId: number, lang: Lang | null): Promise<RenderResult | null>;
}
