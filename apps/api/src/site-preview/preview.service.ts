/**
 * What the draft preview renders (docs/SAAS-DESIGN.md §1.4 item 7): a page's CURRENT draft (each autosave reloads the
 * frame with the same token), the drafts of the globals (falling back to their published values), the public plans with
 * their active prices, the site settings (brand, signup mode, lifecycle, analytics switch: never a secret) and every
 * media item the page and the globals reference — handed to the site-kit seam `renderPreviewDocument()`, the same
 * renderer ecms-site uses for live pages. The page's public path (never /__preview/…) is what canonical, hreflang and
 * the active menu item derive from. The LIVE posts and categories (the rows ecms-site loads: site/db.ts POSTS_SQL /
 * CATEGORIES_SQL, site/store.ts sitePostsView) go in as `posts`, so `blog-latest` and `help-search` show real posts.
 * No `tracking`: the editor's frame URL never carries campaign keys (a lead form's hidden utm fields are live-only).
 *
 * A blog / help post (§5.3: «preview in the same iframe») is previewed through the same entry point: the seam's view
 * entry point (renderPlatformView) is live-only (`preview: false`), so the preview is a page of the post's title, its
 * cover and its Markdown DRAFT in `rich-text` sections (the renderer's own Markdown rules — links, `/files/` images,
 * callouts — exactly as live), at the post's public path. The blog layout around it (date, author, table of contents)
 * is the live view's; switching to a preview post entry point, once the seam has one, changes only postInput().
 */
import { Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  DEFAULT_PLATFORM_SETTINGS, SAAS_CURRENCY, SAAS_VAT_RATE, emptySeo, newSection, parsePageDoc, parsePlatformSetting, previewPath, readPlanEntitlements, siteSeoSchema,
  type CmsGlobalKey, type CmsPostKind, type L, type Lang, type PlatformSettingKey, type PlatformSettings, type SaasPlansResponse, type SaasPublicAddon, type SaasPublicPlan,
  type SitePageDoc, type SiteSection,
} from '@ecms/shared';
import { draftMeta } from '../cms/pages.service.js';
import { storedPageDoc } from '../cms/schemas.js';
import { CMS_GLOBAL_SCHEMAS } from '../cms/globals-schema.js';
import { cmsPagePath, cmsPostPath, localizedPath } from '../cms/paths.js';
import { consoleOrigin, siteOrigin } from '../core/tenancy/console-host.js';
import type { PlatformConn } from '../db/types.js';
import { cmsCategories, cmsGlobals, cmsMedia, cmsPages, cmsPosts, platformSettings, saasAddonPrices, saasAddons, saasPlanPrices, saasPlans } from '../db/platform.schema.js';
import type { PreviewRenderInput, SiteGlobalsView, SiteMediaView, SitePageView, SitePostsView, SiteSettingsView } from '../site-kit/api.js';
import { CATEGORIES_SQL, POSTS_SQL } from '../site/db.js';
import { sitePostsView, type RawCategory, type RawPost } from '../site/store.js';

/**
 * Phase 7 (docs/PHASE7-PLAN.md §A.2): where a 24-hour share link («معاينة على الهاتف») of a platform draft points — the
 * console's origin once it has a host of its own (`https://admin.ecms.tadreb.live/__preview/<token>`): a link made during
 * the move's transition keeps working after the marketing host stops serving the preview. Without CONSOLE_HOST the
 * same-origin path, as before. The rendered draft's canonical `origin` stays the marketing origin (assemble below).
 */
export function previewShareUrl(token: string, origin: string | null = consoleOrigin()): string {
  return origin ? `${origin}${previewPath(token)}` : previewPath(token);
}

const GLOBAL_VIEW_KEYS: Record<keyof SiteGlobalsView, CmsGlobalKey> = {
  nav: 'nav', footer: 'footer', seoDefaults: 'seo_defaults', announcement: 'announcement', consentTexts: 'consent_texts', contact: 'contact', social: 'social',
};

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

/**
 * The public plans with their active prices (GET API.saas.plans), in plan order; Phase 10: with each plan's entitlements
 * and included learning storage, and the public add-ons with their active prices (the storage pack's line on /pricing),
 * as ecms-site's snapshot reads them (site/store.ts plansOf).
 */
export async function loadPublicPlans(conn: PlatformConn): Promise<SaasPlansResponse> {
  const plans = await conn.select().from(saasPlans).where(and(eq(saasPlans.isPublic, true), eq(saasPlans.active, true))).orderBy(asc(saasPlans.sort), asc(saasPlans.id));
  const prices = plans.length
    ? await conn.select().from(saasPlanPrices).where(and(inArray(saasPlanPrices.planId, plans.map((p) => p.id)), eq(saasPlanPrices.active, true)))
    : [];
  const out: SaasPublicPlan[] = plans.map((p) => {
    const entitlements = readPlanEntitlements(p.entitlements);
    const bytes = Number(p.limits['learningStorageBytes']);
    return {
      code: p.code, name: p.name, tagline: p.tagline, features: p.features, highlight: p.highlight, trialDays: p.trialDays,
      prices: prices.filter((x) => x.planId === p.id).sort((a, b) => a.period.localeCompare(b.period))
        .map((x) => ({ period: x.period, amountGross: x.amountGross, currency: x.currency })),
      entitlements, includedStorageBytes: entitlements.learning && Number.isSafeInteger(bytes) && bytes > 0 ? bytes : null,
    };
  });
  const addons = await conn.select().from(saasAddons).where(and(eq(saasAddons.isPublic, true), eq(saasAddons.active, true))).orderBy(asc(saasAddons.sort), asc(saasAddons.id));
  const addonPrices = addons.length
    ? await conn.select().from(saasAddonPrices).where(and(inArray(saasAddonPrices.addonId, addons.map((a) => a.id)), eq(saasAddonPrices.active, true)))
    : [];
  const publicAddons: SaasPublicAddon[] = addons.map((a) => ({
    code: a.code, name: a.name, description: a.description, limitKey: a.limitKey, unitValue: a.unitValue, requires: a.requiresEntitlement ?? null,
    maxQuantity: a.maxQuantity,
    prices: addonPrices.filter((x) => x.addonId === a.id).sort((x, y) => x.period.localeCompare(y.period))
      .map((x) => ({ period: x.period, amountGross: x.amountGross, currency: x.currency })),
  })).filter((a) => a.prices.length > 0);
  return { plans: out, vatRate: SAAS_VAT_RATE, currency: SAAS_CURRENCY, ...(publicAddons.length ? { addons: publicAddons } : {}) };
}

/** The settings a site page reads (defaults for rows not written yet). */
export async function loadSiteSettings(conn: PlatformConn): Promise<SiteSettingsView> {
  const keys: PlatformSettingKey[] = ['brand', 'signup', 'lifecycle', 'analytics'];
  const rows = await conn.select().from(platformSettings).where(inArray(platformSettings.key, keys));
  const get = <K extends 'brand' | 'signup' | 'lifecycle' | 'analytics'>(k: K): PlatformSettings[K] =>
    (parsePlatformSetting(k, rows.find((r) => r.key === k)?.value) ?? DEFAULT_PLATFORM_SETTINGS[k]) as PlatformSettings[K];
  const analytics = get('analytics');
  return {
    brand: get('brand'),
    signupMode: get('signup').mode,
    lifecycle: get('lifecycle'),
    collect: (analytics.ga4Enabled && !!analytics.ga4Id) || (analytics.metaEnabled && !!analytics.pixelId),
  };
}

/** The live posts and categories exactly as ecms-site loads them (its SQL and its row checks). */
export async function loadLivePosts(conn: PlatformConn): Promise<SitePostsView> {
  const posts = (await conn.execute(sql.raw(POSTS_SQL))).rows as unknown as RawPost[];
  const categories = (await conn.execute(sql.raw(CATEGORIES_SQL))).rows as unknown as RawCategory[];
  return sitePostsView(posts, categories);
}

/** The `rich-text` block's limit per language (site/blocks.ts richTextSchema): a longer post body spans several sections. */
const RICH_TEXT_MAX = 20_000;

/** Markdown cut into pieces of at most `max` characters, between paragraphs where it can be. */
export function markdownChunks(md: string, max = RICH_TEXT_MAX): string[] {
  const out: string[] = [];
  let cur = '';
  for (const para of md.split(/\n{2,}/)) {
    const joined = cur ? `${cur}\n\n${para}` : para;
    if (joined.length <= max) {
      cur = joined;
      continue;
    }
    if (cur) out.push(cur);
    let rest = para;
    for (; rest.length > max; rest = rest.slice(max)) out.push(rest.slice(0, max));
    cur = rest;
  }
  if (cur) out.push(cur);
  return out;
}

/** A post's draft as a page document: its cover, then its Markdown body (both languages side by side) in rich-text sections. */
export function postPreviewDoc(post: { bodyMd: L; coverMediaId: number | null; seo: unknown }): SitePageDoc {
  const sections: SiteSection[] = [];
  if (post.coverMediaId) {
    const cover = newSection('image', 'cover01');
    Object.assign(cover.data, { media: { mediaId: post.coverMediaId }, width: 'wide' });
    sections.push(cover);
  }
  const ar = markdownChunks(post.bodyMd.ar ?? '');
  const en = markdownChunks(post.bodyMd.en ?? '');
  for (let i = 0; i < Math.max(ar.length, en.length) && sections.length < 40; i++) {
    const body = newSection('rich-text', `body${String(i).padStart(2, '0')}`);
    (body.data as { body: L }).body = { ar: ar[i] ?? '', en: en[i] ?? '' };
    sections.push(body);
  }
  const seo = siteSeoSchema.safeParse(post.seo);
  const doc: SitePageDoc = { sections, seo: seo.success ? seo.data : emptySeo() };
  // the renderer re-checks each section; the 256 KB page limit is not a post's (100 000 characters per language)
  const parsed = parsePageDoc(doc);
  return parsed.success ? parsed.data : doc;
}

@Injectable()
export class PreviewService {
  /** The seam's input for page `pageId` in `lang` (null when the page does not exist). */
  async input(conn: PlatformConn, pageId: number, langWanted: Lang | null): Promise<PreviewRenderInput | null> {
    const [page] = await conn.select().from(cmsPages).where(eq(cmsPages.id, pageId));
    if (!page) return null;
    const meta = draftMeta(page);
    const lang: Lang = langWanted === 'en' && meta.langs.includes('en') ? 'en' : 'ar';
    const view: SitePageView = {
      id: page.id, slug: meta.slug, kind: page.kind, title: meta.title, langs: meta.langs, doc: storedPageDoc(page.draft).doc, legalVersion: meta.legalVersion,
      publishedAt: null,
    };
    return this.assemble(conn, view, lang, cmsPagePath(page.kind, meta.slug) ?? '/');
  }

  /** The seam's input for blog / help post `postId` in `lang` (null when the post does not exist): see the module comment. */
  async postInput(conn: PlatformConn, postId: number, langWanted: Lang | null): Promise<PreviewRenderInput | null> {
    const [post] = await conn.select().from(cmsPosts).where(eq(cmsPosts.id, postId));
    if (!post) return null;
    const langs = post.langs as Lang[];
    const lang: Lang = langWanted === 'en' && langs.includes('en') ? 'en' : 'ar';
    const [category] = post.categoryId
      ? await conn.select({ slug: cmsCategories.slug }).from(cmsCategories).where(eq(cmsCategories.id, post.categoryId))
      : [];
    const kind = post.kind as CmsPostKind;
    const view: SitePageView = {
      id: post.id, slug: post.slug, kind: 'standard', title: post.title, langs, doc: postPreviewDoc(post), legalVersion: null, publishedAt: null,
    };
    return this.assemble(conn, view, lang, cmsPostPath(kind, post.slug, category?.slug ?? null) ?? `/${kind}`);
  }

  /** The rest of the input: the draft globals, the media they and the page reference, plans and settings. */
  private async assemble(conn: PlatformConn, page: SitePageView, lang: Lang, path: string): Promise<PreviewRenderInput> {
    const globalRows = await conn.select().from(cmsGlobals);
    const globals = {} as Record<keyof SiteGlobalsView, unknown>;
    for (const [view, key] of Object.entries(GLOBAL_VIEW_KEYS) as [keyof SiteGlobalsView, CmsGlobalKey][]) {
      const row = globalRows.find((r) => r.key === key);
      const draft = row ? CMS_GLOBAL_SCHEMAS[key].safeParse(row.draft) : null;
      const published = row?.published ? CMS_GLOBAL_SCHEMAS[key].safeParse(row.published) : null;
      globals[view] = draft?.success ? draft.data : published?.success ? published.data : null;
    }

    const posts = await loadLivePosts(conn);
    const ids = referencedMediaIds(globals, referencedMediaIds(page.doc));
    // the post cards' covers (blog-latest)
    for (const p of posts.blog) if (p.coverMediaId) ids.add(p.coverMediaId);
    const mediaRows = ids.size
      ? await conn.select().from(cmsMedia).where(and(inArray(cmsMedia.id, [...ids]), isNull(cmsMedia.deletedAt)))
      : [];
    // Phase 7 (P7-C): a video's own poster, which the document does not name
    const posterIds = mediaRows.map((m) => m.posterMediaId).filter((id): id is number => !!id && !ids.has(id));
    if (posterIds.length) mediaRows.push(...await conn.select().from(cmsMedia).where(and(inArray(cmsMedia.id, posterIds), isNull(cmsMedia.deletedAt))));
    const media = new Map<number, SiteMediaView>(mediaRows.map((m) => [m.id, {
      id: m.id, mime: m.mime, width: m.width, height: m.height, variants: m.variants, ogVariant: m.ogVariant ?? null, alt: m.alt, focal: m.focal ?? null,
      kind: m.kind, durationMs: m.durationMs ?? null, posterMediaId: m.posterMediaId ?? null,
    }]));

    return {
      preview: true, csp: 'preview', lang, path: localizedPath(path, lang),
      // the marketing origin (canonical, hreflang), whichever host serves the preview (Phase 7: the console's)
      origin: siteOrigin(),
      page,
      globals: globals as unknown as SiteGlobalsView,
      plans: await loadPublicPlans(conn),
      settings: await loadSiteSettings(conn),
      media,
      posts,
    };
  }
}
